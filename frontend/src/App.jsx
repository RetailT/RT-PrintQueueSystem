import { useCallback, useEffect, useState } from 'react';

const code = (prefix, no) => (no ? `${prefix}-${String(no).padStart(3, '0')}` : '—');
const primary = 'rounded-xl bg-orange-500 p-3 font-semibold text-black disabled:opacity-50';
const field = 'glass w-full rounded-xl p-3';

// The login lasts in this browser tab until 10 minutes pass without activity
const SESSION_KEY = 'counterUser';
const ACTIVE_KEY = 'counterActive';
const IDLE_LIMIT = 10 * 60 * 1000;
const isIdle = () => Date.now() - Number(sessionStorage.getItem(ACTIVE_KEY)) > IDLE_LIMIT;
const markActive = () => sessionStorage.setItem(ACTIVE_KEY, String(Date.now()));

// Activity on any page of the site keeps a valid login alive
['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'].forEach((name) =>
  window.addEventListener(name, () => { if (!isIdle()) markActive(); }));

async function api(url, { body, token, method = 'GET' } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Cannot reach the server'), { status: res.status });
  return data;
}

function usePoll(url, token, onExpired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await api(url, { token })); setError(''); }
    catch (e) { if (e.status === 401) onExpired?.(); else setError(e.message); }
  }, [url, token, onExpired]);
  useEffect(() => {
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load]);
  return { data, error, load };
}

const Alert = ({ text }) => text &&
  <p role="alert" className="mb-4 rounded-xl bg-orange-500 p-3 font-semibold text-black">{text}</p>;

function Kiosk() {
  const { data, error, load } = usePoll('/api/queue');
  const [ticket, setTicket] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  async function take(sectionId) {
    setBusy(true); setFailed('');
    try {
      setTicket(await api('/api/tokens', { method: 'POST', body: { sectionId } }));
      load();
    } catch (e) { setFailed(e.message); }
    setBusy(false);
  }

  if (ticket) return (
    <div className="mx-auto max-w-sm text-center">
      <div id="ticket" className="rounded-3xl bg-white p-6 text-black">
        <p className="font-semibold">{ticket.section}</p>
        <p className="my-4 text-7xl font-black text-orange-500">{code(ticket.prefix, ticket.no)}</p>
        <dl className="tear grid grid-cols-2 pt-4">
          <div><dt className="text-sm">Date</dt><dd className="font-semibold">{ticket.date}</dd></div>
          <div><dt className="text-sm">Time</dt><dd className="font-semibold">{ticket.time}</dd></div>
        </dl>
      </div>
      <div className="mt-5 flex gap-3">
        <button onClick={() => window.print()} className={`flex-1 ${primary}`}>Print token</button>
        <button onClick={() => setTicket(null)} className="glass flex-1 rounded-xl p-3 font-semibold">Done</button>
      </div>
    </div>
  );

  return (
    <>
      <h1 className="mb-6 text-4xl font-black sm:text-6xl">What do you need printed?</h1>
      <Alert text={failed || error} />
      <div className="grid gap-4 sm:grid-cols-2">
        {data?.map((s) => (
          <button key={s.id} disabled={busy} onClick={() => take(s.id)}
            className="glass flex items-center gap-4 rounded-2xl p-6 text-left transition hover:bg-orange-500/20 disabled:opacity-50">
            <span className="text-6xl font-black text-orange-500">{s.prefix}</span>
            <span>
              <span className="block text-2xl font-semibold">{s.name}</span>
              <span className="block text-white/70">{s.detail}</span>
              <span className="block text-orange-300">{s.waiting} waiting</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

function Display() {
  const { data, error } = usePoll('/api/queue');
  return (
    <>
      <h1 className="mb-6 text-4xl font-black">Now serving</h1>
      <Alert text={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        {data?.map((s) => (
          <div key={s.id} className="glass rounded-2xl p-6 text-center">
            <h2 className="text-xl font-semibold">{s.name}</h2>
            <p className="my-3 text-7xl font-black text-orange-500">{code(s.prefix, s.serving)}</p>
            <p className="text-white/70">{s.waiting} waiting</p>
          </div>
        ))}
      </div>
    </>
  );
}

function EyeIcon({ off }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}

function PasswordInput({ label, ...props }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={show ? 'text' : 'password'} placeholder={label}
        aria-label={label} className={`${field} pr-12`} />
      <button type="button" onClick={() => setShow(!show)}
        aria-label={show ? `Hide ${label}` : `Show ${label}`}
        className="absolute inset-y-0 right-0 flex items-center px-4 text-white/60 transition hover:text-orange-500">
        <EyeIcon off={show} />
      </button>
    </div>
  );
}

function Auth({ onLogin }) {
  const [register, setRegister] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', sectionId: '', code: '' });
  const [message, setMessage] = useState('');
  const { data: sections } = usePoll('/api/queue');
  const bind = (key) => ({
    value: form[key], required: true, className: field,
    onChange: (e) => setForm({ ...form, [key]: e.target.value }),
  });

  async function submit(e) {
    e.preventDefault();
    setMessage('');
    try {
      const data = await api(register ? '/api/register' : '/api/login', { method: 'POST', body: form });
      if (!register) return onLogin(data);
      setRegister(false);
      setMessage('Account created. Log in now.');
    } catch (err) { setMessage(err.message); }
  }

  return (
    <form onSubmit={submit} autoComplete="off" className="glass mx-auto max-w-sm space-y-3 rounded-3xl p-6">
      <h1 className="text-3xl font-black">{register ? 'Create account' : 'Section login'}</h1>
      <Alert text={message} />
      <input {...bind('username')} placeholder="Username" aria-label="Username" />
      <PasswordInput key={`pw-${register}`} {...bind('password')} label="Password" autoComplete="new-password" />
      {register && <>
        <select {...bind('sectionId')} aria-label="Section">
          <option value="" className="text-black">Select your section</option>
          {sections?.map((s) => <option key={s.id} value={s.id} className="text-black">{s.name}</option>)}
        </select>
        <PasswordInput {...bind('code')} label="Register code" autoComplete="new-password" />
      </>}
      <button className={`w-full ${primary}`}>{register ? 'Register' : 'Log in'}</button>
      <button type="button" onClick={() => { setRegister(!register); setMessage(''); }}
        className="w-full text-orange-300">
        {register ? 'I already have an account' : 'Create a new account'}
      </button>
    </form>
  );
}

function Counter({ user, onLogout }) {
  const { data, error, load } = usePoll('/api/counter', user.token, onLogout);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  async function next() {
    if (isIdle()) return onLogout();
    setBusy(true); setFailed('');
    try { await api('/api/next', { method: 'POST', token: user.token }); await load(); }
    catch (e) { if (e.status === 401) onLogout(); else setFailed(e.message); }
    setBusy(false);
  }

  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <p className="font-semibold">{user.name}</p>
        <button onClick={onLogout} className="glass rounded-full px-4 py-2">Log out</button>
      </div>
      <Alert text={failed || error} />
      {data && (
        <div className="glass rounded-3xl p-6 text-center">
          <h1 className="text-2xl font-semibold">{data.name}</h1>
          <p className="my-4 text-8xl font-black text-orange-500">{code(data.prefix, data.serving)}</p>
          <button onClick={next} disabled={busy || (!data.waiting.length && !data.serving)}
            className={`w-full ${primary}`}>
            {data.waiting.length || !data.serving ? 'Call next' : 'Finish current'}
          </button>
          <p className="mt-5 text-white/70">{data.waiting.length} waiting</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {data.waiting.map((no) => <span key={no} className="glass rounded-lg px-3 py-1">{code(data.prefix, no)}</span>)}
          </div>
        </div>
      )}
    </>
  );
}

function SectionCounter() {
  const [user, setUser] = useState(() => {
    try { return isIdle() ? null : JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch { return null; }
  });
  const login = (u) => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(u));
    markActive();
    setUser(u);
  };
  const logout = useCallback(() => { sessionStorage.removeItem(SESSION_KEY); setUser(null); }, []);

  useEffect(() => {
    // Remove the login saved by the first version
    localStorage.removeItem(SESSION_KEY);
  }, []);

  useEffect(() => {
    if (!user) return;
    const check = () => { if (isIdle() || !sessionStorage.getItem(SESSION_KEY)) logout(); };
    check();
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    const id = setInterval(check, 5000);
    return () => {
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
      clearInterval(id);
    };
  }, [user, logout]);

  return user ? <Counter user={user} onLogout={logout} /> : <Auth onLogin={login} />;
}

export default function App() {
  const path = window.location.pathname;
  return (
    <div className="mx-auto max-w-4xl p-5">
      <nav className="mb-10 flex gap-2 text-sm font-semibold">
        {[['/', 'Get token'], ['/display', 'Display'], ['/counter', 'Section Counter']].map(([href, label]) => (
          <a key={href} href={href}
            className={`rounded-full px-4 py-2 ${path === href ? 'bg-white text-black' : 'glass'}`}>{label}</a>
        ))}
      </nav>
      {path === '/counter' ? <SectionCounter /> : path === '/display' ? <Display /> : <Kiosk />}
    </div>
  );
}