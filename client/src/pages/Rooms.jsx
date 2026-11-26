import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';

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

  return (
    <div className="rooms">
      <header className="rooms-top">
        <span className="brand">Sketchboard</span>
        <div className="who">
          <span>{user?.name}</span>
          <button className="btn ghost" onClick={signOut}>Sign out</button>
        </div>
      </header>

      <main className="rooms-main">
        <section>
          <h1>Start a board</h1>
          <p className="lead">Name it, then share the invite link with your team.</p>
          <form onSubmit={create}>
            <label className="field">Board name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create board'}</button>
          </form>
        </section>

        <section>
          <h1>Join a board</h1>
          <p className="lead">Got a code from a teammate? Enter it here.</p>
          <form onSubmit={join}>
            <label className="field">Board code
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="a1b2c3" maxLength={12} required />
            </label>
            <button className="btn">Join board</button>
          </form>
        </section>

        <section className="mine">
          <h2>Your boards</h2>
          {mine === null ? <p className="lead">Loading…</p>
            : mine.length === 0 ? <p className="lead">No boards yet. Create your first one above.</p>
            : (
              <ul className="board-list">
                {mine.map((r) => (
                  <li key={r.id}>
                    <Link to={`/room/${r.code}`}><span>{r.name}</span><span className="code">{r.code}</span></Link>
                  </li>
                ))}
              </ul>
            )}
        </section>
      </main>
    </div>
  );
}
