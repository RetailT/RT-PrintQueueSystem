import { useCallback, useEffect, useState } from 'react';

const code = (prefix, no) => (no ? `${prefix}-${String(no).padStart(3, '0')}` : '—');

async function api(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Cannot reach the server');
  return data;
}

function useQueue() {
  const [sections, setSections] = useState([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setSections(await api('/api/queue')); setError(''); }
    catch (e) { setError(e.message); }
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load]);
  return { sections, error, load };
}

const Alert = ({ text }) => text &&
  <p role="alert" className="mb-4 rounded-xl bg-orange-500 p-3 font-semibold text-black">{text}</p>;

function Kiosk() {
  const { sections, error, load } = useQueue();
  const [token, setToken] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  async function take(sectionId) {
    setBusy(true); setFailed('');
    try {
      setToken(await api('/api/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sectionId }),
      }));
      load();
    } catch (e) { setFailed(e.message); }
    setBusy(false);
  }

  if (token) return (
    <div className="mx-auto max-w-sm text-center">
      <div id="ticket" className="rounded-3xl bg-white p-6 text-black">
        <p className="font-semibold">{token.section}</p>
        <p className="my-4 text-7xl font-black text-orange-500">{code(token.prefix, token.no)}</p>
        <dl className="tear grid grid-cols-2 pt-4">
          <div><dt className="text-sm">Date</dt><dd className="font-semibold">{token.date}</dd></div>
          <div><dt className="text-sm">Time</dt><dd className="font-semibold">{token.time}</dd></div>
        </dl>
      </div>
      <div className="mt-5 flex gap-3">
        <button onClick={() => window.print()} className="flex-1 rounded-xl bg-orange-500 p-4 font-semibold text-black">Print token</button>
        <button onClick={() => setToken(null)} className="glass flex-1 rounded-xl p-4 font-semibold">Done</button>
      </div>
    </div>
  );

  return (
    <>
      <h1 className="mb-6 text-4xl font-black sm:text-6xl">What do you need printed?</h1>
      <Alert text={failed || error} />
      <div className="grid gap-4 sm:grid-cols-2">
        {sections.map((s) => (
          <button key={s.id} disabled={busy} onClick={() => take(s.id)}
            className="glass flex items-center gap-4 rounded-2xl p-6 text-left transition hover:border-orange-500 hover:bg-orange-500/20 disabled:opacity-50">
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

function Board({ staff }) {
  const { sections, error, load } = useQueue();
  const [pin, setPin] = useState('');
  const [failed, setFailed] = useState('');

  async function next(id) {
    setFailed('');
    try { await api(`/api/next/${id}`, { method: 'POST', headers: { 'x-pin': pin } }); load(); }
    catch (e) { setFailed(e.message); }
  }

  return (
    <>
      <h1 className="mb-6 text-4xl font-black">{staff ? 'Staff counter' : 'Now serving'}</h1>
      <Alert text={failed || error} />
      {staff && <input type="password" value={pin} onChange={(e) => setPin(e.target.value)}
        placeholder="Staff PIN" aria-label="Staff PIN" className="glass mb-4 w-full rounded-xl p-3 sm:w-64" />}
      <div className="grid gap-4 sm:grid-cols-2">
        {sections.map((s) => (
          <div key={s.id} className="glass rounded-2xl p-6 text-center">
            <h2 className="text-xl font-semibold">{s.name}</h2>
            <p className="my-3 text-7xl font-black text-orange-500">{code(s.prefix, s.serving)}</p>
            <p className="text-white/70">{s.waiting} waiting</p>
            {staff && <button onClick={() => next(s.id)}
              className="mt-4 w-full rounded-xl bg-orange-500 p-3 font-semibold text-black">
              {s.waiting ? 'Call next' : 'Finish current'}</button>}
          </div>
        ))}
      </div>
    </>
  );
}

export default function App() {
  const path = window.location.pathname;
  return (
    <div className="mx-auto max-w-4xl p-5">
      <nav className="mb-10 flex gap-2 text-sm font-semibold">
        {[['/', 'Get token'], ['/display', 'Display'], ['/staff', 'Staff']].map(([href, label]) => (
          <a key={href} href={href}
            className={`rounded-full px-4 py-2 ${path === href ? 'bg-white text-black' : 'glass'}`}>{label}</a>
        ))}
      </nav>
      {path === '/staff' ? <Board staff /> : path === '/display' ? <Board /> : <Kiosk />}
    </div>
  );
}
