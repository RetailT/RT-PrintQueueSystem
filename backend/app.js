import express from 'express';
import sql from 'mssql';
import crypto from 'node:crypto';

const app = express();
app.use(express.json());

let poolPromise;
const getPool = () => (poolPromise ??= new sql.ConnectionPool({
  server: process.env.DB_SERVER,
  port: Number(process.env.DB_PORT || 1433),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  options: {
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: process.env.DB_TRUST_CERT === 'true',
  },
}).connect().catch((e) => { poolPromise = undefined; throw e; }));

// Sri Lanka time (UTC+5:30), compatible with SQL Server 2008 R2
const NOW = `CAST(DATEADD(MINUTE, 330, SYSUTCDATETIME()) AS DATETIME2(0))`;
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  console.error(e);
  res.status(500).json({ error: 'Server error. Try again.' });
});

// ---- Auth helpers ----
const sign = (body) => {
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET missing');
  return crypto.createHmac('sha256', process.env.AUTH_SECRET).update(body).digest('base64url');
};
const hash = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const auth = handle((req, res, next) => {
  const [body, sig = ''] = (req.get('authorization') || '').replace('Bearer ', '').split('.');
  if (body && same(sig, sign(body))) {
    const user = JSON.parse(Buffer.from(body, 'base64url'));
    if (user.exp > Date.now()) { req.user = user; return next(); }
  }
  res.status(401).json({ error: 'Please log in again' });
});

app.post('/api/register', handle(async (req, res) => {
  const { username = '', password = '', sectionId, code } = req.body || {};
  if (!process.env.REGISTER_CODE || code !== process.env.REGISTER_CODE)
    return res.status(403).json({ error: 'Wrong register code' });
  const name = String(username).trim();
  if (name.length < 3 || name.length > 30 || String(password).length < 8 || ![1, 2, 3, 4].includes(Number(sectionId)))
    return res.status(400).json({ error: 'Username 3-30, password 8+ characters, and select a section' });
  const salt = crypto.randomBytes(16).toString('hex');
  try {
    await (await getPool()).request()
      .input('u', sql.NVarChar(30), name)
      .input('p', sql.VarChar(200), `${salt}:${hash(String(password), salt)}`)
      .input('s', sql.Int, Number(sectionId))
      .query('INSERT INTO dbo.tb_QUEUE_USERS (Username, PasswordHash, SectionId) VALUES (@u, @p, @s)');
  } catch (e) {
    if (e.number === 2627 || e.number === 2601) return res.status(409).json({ error: 'Username already taken' });
    throw e;
  }
  res.status(201).json({ ok: true });
}));

app.post('/api/login', handle(async (req, res) => {
  const { username = '', password = '' } = req.body || {};
  const r = await (await getPool()).request()
    .input('u', sql.NVarChar(30), String(username).trim())
    .query('SELECT Username, PasswordHash, SectionId FROM dbo.tb_QUEUE_USERS WHERE Username=@u');
  const user = r.recordset[0];
  const [salt, stored] = user ? user.PasswordHash.split(':') : [];
  if (!user || !same(hash(String(password), salt), stored))
    return res.status(401).json({ error: 'Wrong username or password' });
  const body = Buffer.from(JSON.stringify({
    name: user.Username, sectionId: user.SectionId, exp: Date.now() + 12 * 3600 * 1000,
  })).toString('base64url');
  res.json({ token: `${body}.${sign(body)}`, name: user.Username });
}));

// ---- Queue ----
app.get('/api/queue', handle(async (req, res) => {
  const r = await (await getPool()).request().query(`
    DECLARE @today DATE = CAST(${NOW} AS DATE);
    SELECT s.IDX AS id, s.Name AS name, s.Detail AS detail, s.Prefix AS prefix,
      MAX(CASE WHEN t.Status='serving' THEN t.TokenNo END) AS serving,
      COUNT(CASE WHEN t.Status='waiting' THEN 1 END) AS waiting
    FROM dbo.tb_QUEUE_SECTIONS s
    LEFT JOIN dbo.tb_QUEUE_TOKENS t ON t.SectionId=s.IDX AND t.TokenDate=@today
    GROUP BY s.IDX, s.Name, s.Detail, s.Prefix ORDER BY s.IDX;`);
  res.json(r.recordset);
}));

app.post('/api/tokens', handle(async (req, res) => {
  const sectionId = Number(req.body?.sectionId);
  if (![1, 2, 3, 4].includes(sectionId)) return res.status(400).json({ error: 'Select a section' });
  const r = await (await getPool()).request().input('sid', sql.Int, sectionId).query(`
    SET NOCOUNT ON; SET XACT_ABORT ON;
    BEGIN TRAN;
    DECLARE @now DATETIME2(0) = ${NOW};
    DECLARE @no INT = (SELECT ISNULL(MAX(TokenNo),0)+1 FROM dbo.tb_QUEUE_TOKENS WITH (UPDLOCK, HOLDLOCK)
      WHERE SectionId=@sid AND TokenDate=CAST(@now AS DATE));
    INSERT INTO dbo.tb_QUEUE_TOKENS (SectionId, TokenNo, TokenDate, CreatedAt)
      VALUES (@sid, @no, CAST(@now AS DATE), @now);
    COMMIT;
    SELECT Prefix AS prefix, @no AS no, Name AS section,
      CONVERT(VARCHAR(10), @now, 23) AS date, CONVERT(VARCHAR(5), @now, 108) AS time
    FROM dbo.tb_QUEUE_SECTIONS WHERE IDX=@sid;`);
  res.status(201).json(r.recordset[0]);
}));

// Returns only the logged-in user's section
app.get('/api/counter', auth, handle(async (req, res) => {
  const r = await (await getPool()).request().input('sid', sql.Int, req.user.sectionId).query(`
    DECLARE @today DATE = CAST(${NOW} AS DATE);
    SELECT Name AS name, Prefix AS prefix FROM dbo.tb_QUEUE_SECTIONS WHERE IDX=@sid;
    SELECT TokenNo AS no, Status AS status FROM dbo.tb_QUEUE_TOKENS
      WHERE SectionId=@sid AND TokenDate=@today AND Status<>'done' ORDER BY TokenNo;`);
  const [[section], tokens] = r.recordsets;
  res.json({
    ...section,
    serving: tokens.find((t) => t.status === 'serving')?.no,
    waiting: tokens.filter((t) => t.status === 'waiting').map((t) => t.no),
  });
}));

app.post('/api/next', auth, handle(async (req, res) => {
  await (await getPool()).request()
    .input('sid', sql.Int, req.user.sectionId)
    .input('res', sql.NVarChar(50), `queue-next-${req.user.sectionId}`)
    .query(`
    SET NOCOUNT ON; SET XACT_ABORT ON;
    BEGIN TRAN;
    EXEC sp_getapplock @Resource=@res, @LockMode='Exclusive';
    DECLARE @today DATE = CAST(${NOW} AS DATE);
    UPDATE dbo.tb_QUEUE_TOKENS SET Status='done'
      WHERE SectionId=@sid AND TokenDate=@today AND Status='serving';
    WITH n AS (SELECT TOP 1 * FROM dbo.tb_QUEUE_TOKENS
      WHERE SectionId=@sid AND TokenDate=@today AND Status='waiting' ORDER BY TokenNo)
    UPDATE n SET Status='serving';
    COMMIT;`);
  res.json({ ok: true });
}));

export default app;