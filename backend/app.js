import express from 'express';
import sql from 'mssql';

const app = express();
app.use(express.json());

let poolPromise;
const getPool = () => (poolPromise ??= new sql.ConnectionPool({
  server: process.env.DB_SERVER,
  port: Number(process.env.DB_PORT || 1433),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  options: { encrypt: process.env.DB_ENCRYPT === 'true', trustServerCertificate: process.env.DB_TRUST_CERT === 'true' },
}).connect().catch((e) => { poolPromise = undefined; throw e; }));

// SQL Server 2008 R2: AT TIME ZONE na, e nisa UTC + 5:30
const NOW = `CAST(DATEADD(MINUTE, 330, SYSUTCDATETIME()) AS DATETIME2(0))`;
const handle = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(500).json({ error: 'Server error. Try again.' });
});
const staffOnly = (req, res, next) =>
  process.env.STAFF_PIN && req.get('x-pin') === process.env.STAFF_PIN
    ? next() : res.status(401).json({ error: 'Wrong PIN' });

// Sections + now serving + waiting count (ada dawasata)
app.get('/api/queue', handle(async (req, res) => {
  const r = await (await getPool()).request().query(`
    DECLARE @today DATE = CAST(${NOW} AS DATE);
    SELECT s.Id AS id, s.Name AS name, s.Detail AS detail, s.Prefix AS prefix,
      MAX(CASE WHEN t.Status='serving' THEN t.TokenNo END) AS serving,
      COUNT(CASE WHEN t.Status='waiting' THEN 1 END) AS waiting
    FROM Sections s
    LEFT JOIN Tokens t ON t.SectionId=s.Id AND t.TokenDate=@today
    GROUP BY s.Id, s.Name, s.Detail, s.Prefix ORDER BY s.Id;`);
  res.json(r.recordset);
}));

app.post('/api/tokens', handle(async (req, res) => {
  const sectionId = Number(req.body?.sectionId);
  if (![1, 2, 3, 4].includes(sectionId)) return res.status(400).json({ error: 'Select a section' });
  // UPDLOCK + HOLDLOCK: dennek ekapara click kalath same number enne na
  const r = await (await getPool()).request().input('sid', sql.Int, sectionId).query(`
    SET NOCOUNT ON; SET XACT_ABORT ON;
    BEGIN TRAN;
    DECLARE @now DATETIME2(0) = ${NOW};
    DECLARE @no INT = (SELECT ISNULL(MAX(TokenNo),0)+1 FROM Tokens WITH (UPDLOCK, HOLDLOCK)
      WHERE SectionId=@sid AND TokenDate=CAST(@now AS DATE));
    INSERT INTO Tokens (SectionId, TokenNo, TokenDate, CreatedAt)
      VALUES (@sid, @no, CAST(@now AS DATE), @now);
    COMMIT;
    SELECT s.Prefix AS prefix, @no AS no, s.Name AS section,
      CONVERT(VARCHAR(10), @now, 23) AS date, CONVERT(VARCHAR(5), @now, 108) AS time
    FROM Sections s WHERE s.Id=@sid;`);
  res.status(201).json(r.recordset[0]);
}));

// Staff: current eka done karala ilanga token eka call karanawa
app.post('/api/next/:sectionId', staffOnly, handle(async (req, res) => {
  await (await getPool()).request().input('sid', sql.Int, Number(req.params.sectionId)).query(`
    SET XACT_ABORT ON;
    BEGIN TRAN;
    DECLARE @today DATE = CAST(${NOW} AS DATE);
    UPDATE Tokens SET Status='done'
      WHERE SectionId=@sid AND TokenDate=@today AND Status='serving';
    WITH n AS (SELECT TOP 1 * FROM Tokens WITH (UPDLOCK)
      WHERE SectionId=@sid AND TokenDate=@today AND Status='waiting' ORDER BY TokenNo)
    UPDATE n SET Status='serving';
    COMMIT;`);
  res.json({ ok: true });
}));

export default app;
