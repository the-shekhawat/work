import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';


// Each board gets its own small sketch, drawn from its code, so boards are easy to tell apart.
function seeded(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function Sketch({ code }) {
  const r = seeded(code);
  const zones = [20, 78, 136];
  const shapes = zones.map((x0, i) => {
    const kind = Math.floor(r() * 4);
    const x = x0 + r() * 14;
    const y = 14 + r() * 26;
    const w = 34 + r() * 14;
    const h = 22 + r() * 18;
    if (kind === 0) return <rect key={i} x={x} y={y} width={w} height={h} rx="3" />;
    if (kind === 1) return <ellipse key={i} cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} />;
    if (kind === 2) return <path key={i} d={`M${x} ${y + h} C${x + w * 0.3} ${y - 8}, ${x + w * 0.7} ${y + h + 8}, ${x + w} ${y}`} />;
    return <path key={i} d={`M${x} ${y + h / 2} L${x + w} ${y + h / 2} M${x + w - 9} ${y + h / 2 - 7} L${x + w} ${y + h / 2} L${x + w - 9} ${y + h / 2 + 7}`} />;
  });
  const y1 = 84 + r() * 10;
  const y2 = 84 + r() * 10;
  return (
    <svg viewBox="0 0 200 120" className="sketch" aria-hidden="true">
      <path className="mark" d={`M14 ${y1} C60 ${y1 - 18}, 100 ${y2 + 18}, 186 ${y2}`} />
      {shapes}
    </svg>
  );
}

function CopyLink({ code, name }) {
  const [done, setDone] = useState(false);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    const url = `${window.location.origin}/room/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 1600);
    } catch {
      window.prompt('Copy this invite link:', url);
    }
  }

  return (
    <button type="button" className="copy" onClick={copy} aria-label={`Copy invite link for ${name}`}>
      {done ? 'Link copied' : 'Copy link'}
    </button>
  );
}

export default function Rooms() {
  const { token, user, signOut } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [mine, setMine] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/rooms', { token })
      .then((d) => setMine(d.rooms))
      .catch((err) => {
        if (/session|sign in/i.test(err.message)) signOut();
        else setMine([]);
      });
  }, [token, signOut]);

  async function create(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { room } = await api('/rooms', { method: 'POST', token, body: { name } });
      navigate(`/room/${room.code}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function join(e) {
    e.preventDefault();
    const clean = code.trim().toLowerCase();
    if (clean) navigate(`/room/${clean}`);
  }

  const first = user?.name?.trim().split(/\s+/)[0] || 'there';
  const initial = first[0]?.toUpperCase() || '?';

  return (
    <div className="home">
      <header className="home-top">
        <span className="brand">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
            <rect x="1.5" y="1.5" width="23" height="23" rx="6" fill="#17202b" />
            <path d="M6 17 C9 8, 13 20, 20 9" fill="none" stroke="#ffd84d" strokeWidth="2.6" strokeLinecap="round" />
          </svg>
          Sketchboard
        </span>
        <div className="home-who">
          <span className="avatar" aria-hidden="true">{initial}</span>
          <span className="home-name">{user?.name}</span>
          <button className="btn ghost" onClick={signOut}>Sign out</button>
        </div>
      </header>

      <main className="home-main">
        <div className="home-intro">
          <h1>Welcome back, {first}</h1>
          <p>Open one of your boards, or start a new one and send the link.</p>
        </div>

        <div className="home-actions">
          <section className="panel start" aria-labelledby="start-h">
            <h2 id="start-h">Start a board</h2>
            <p>Give it a name. You can share the invite link once it opens.</p>
            <form onSubmit={create}>
              <label className="sr-only" htmlFor="board-name">Board name</label>
              <div className="row">
                <input
                  id="board-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  placeholder="Sprint planning"
                  required
                />
                <button className="btn go" disabled={busy}>{busy ? 'Creating…' : 'Create board'}</button>
              </div>
              {error && <p className="error on-dark" role="alert">{error}</p>}
            </form>
          </section>

          <section className="panel join" aria-labelledby="join-h">
            <h2 id="join-h">Join with a code</h2>
            <p>Got a code from a teammate? Enter it here.</p>
            <form onSubmit={join}>
              <label className="sr-only" htmlFor="board-code">Board code</label>
              <div className="row">
                <input
                  id="board-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="a1b2c3"
                  maxLength={12}
                  autoCapitalize="off"
                  autoComplete="off"
                  required
                />
                <button className="btn">Join board</button>
              </div>
            </form>
          </section>
        </div>

        <section className="mine" aria-labelledby="mine-h">
          <div className="mine-head">
            <h2 id="mine-h">Your boards</h2>
            {mine && mine.length > 0 && <span className="count">{mine.length}</span>}
          </div>

          {mine === null ? (
            <ul className="grid" aria-busy="true" aria-label="Loading your boards">
              {[0, 1, 2].map((i) => (
                <li key={i} className="card skeleton"><div className="thumb" /><div className="meta"><span /><span /></div></li>
              ))}
            </ul>
          ) : mine.length === 0 ? (
            <div className="empty">
              <svg viewBox="0 0 120 70" aria-hidden="true">
                <rect x="8" y="10" width="46" height="30" rx="3" />
                <circle cx="88" cy="26" r="16" />
                <path className="mark" d="M10 56 C34 40, 56 68, 110 50" />
              </svg>
              <div>
                <strong>No boards yet</strong>
                <p>Name your first board above and it will show up here.</p>
              </div>
            </div>
          ) : (
            <ul className="grid">
              {mine.map((r) => (
                <li key={r.id} className="card">
                  <Link to={`/room/${r.code}`} className="open">
                    <div className="thumb"><Sketch code={r.code} /></div>
                    <div className="meta">
                      <span className="title">{r.name}</span>
                      <span className="code-chip">{r.code}</span>
                    </div>
                  </Link>
                  <CopyLink code={r.code} name={r.name} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}