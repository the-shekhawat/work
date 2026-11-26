import { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';

export default function Auth({ mode }) {
  const isSignup = mode === 'signup';
  const { token, signIn } = useAuth();
  const location = useLocation();
  const from = location.state?.from ?? '/rooms';

  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (token) return <Navigate to={from} replace />;

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const body = isSignup ? form : { email: form.email, password: form.password };
      signIn(await api(`/auth/${isSignup ? 'signup' : 'signin'}`, { method: 'POST', body }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-art">
        <span className="brand">Sketchboard</span>
        <div>
          <svg viewBox="0 0 320 200" className="scribble" aria-hidden="true">
            <rect x="24" y="30" width="110" height="70" rx="4" />
            <path d="M134 65 C168 38, 192 92, 228 62" />
            <circle cx="262" cy="62" r="30" />
            <path className="hi" d="M30 150 C70 118, 105 182, 150 148 S230 128, 292 160" />
          </svg>
          <h1>Sketch together, on one board.</h1>
          <p>Create a board, send the link, and draw at the same time.</p>
        </div>
      </div>

      <div className="auth-form">
        <form onSubmit={submit}>
          <h2>{isSignup ? 'Create your account' : 'Sign in'}</h2>
          {isSignup && (
            <label className="field">Name
              <input value={form.name} onChange={set('name')} autoComplete="name" required minLength={2} maxLength={40} />
            </label>
          )}
          <label className="field">Email
            <input type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
          </label>
          <label className="field">Password
            <input type="password" value={form.password} onChange={set('password')}
              autoComplete={isSignup ? 'new-password' : 'current-password'} required minLength={isSignup ? 6 : 1} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy}>
            {busy ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}
          </button>
          <p className="alt">
            {isSignup ? <>Already have an account? <Link to="/signin">Sign in</Link></>
                      : <>New here? <Link to="/signup">Create an account</Link></>}
          </p>
        </form>
      </div>
    </div>
  );
}
