import { useId, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Mail, Lock, MousePointer2, PenLine, Square, Type, User, Users, Video } from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';

const FEATURES = [
  { icon: PenLine, text: 'Real-time drawing' },
  { icon: Video, text: 'Video calls & screen sharing' },
  { icon: Users, text: 'One link to invite' },
];

export default function Auth({ mode }) {
  const isSignup = mode === 'signup';
  const { token, signIn } = useAuth();
  const location = useLocation();
  const from = location.state?.from ?? '/rooms';
  const uid = useId();

  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (token) return <Navigate to={from} replace />;

  const set = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value });
    if (error) setError('');
  };

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const body = isSignup
        ? { ...form, name: form.name.trim(), email: form.email.trim() }
        : { email: form.email.trim(), password: form.password };
      signIn(await api(`/auth/${isSignup ? 'signup' : 'signin'}`, { method: 'POST', body }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <aside className="auth-art" onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
        e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
      }}>
        <Link to="/" className="brand auth-brand" aria-label="Sketchboard home">
          <span className="logo-mark" aria-hidden="true"><PenLine size={18} strokeWidth={2.5} /></span>
          Sketchboard
        </Link>

        <div className="auth-pitch">
          <div className="preview" aria-hidden="true">
            <div className="pv-bar">
              <i /><i /><i />
              <span className="pv-tools"><PenLine size={13} /><Square size={13} /><Type size={13} /></span>
              <span className="pv-live"><b />Live</span>
            </div>
            <svg viewBox="0 0 400 220" className="pv-canvas">
              <rect x="28" y="34" width="116" height="68" rx="8" className="s w" pathLength="1" />
              <path d="M144 68 C176 68, 180 118, 214 118" className="s w" pathLength="1" />
              <path d="M206 111 L216 118 L205 124" className="s w" pathLength="1" />
              <rect x="216" y="90" width="124" height="60" rx="8" className="s fillhi" />
              <path d="M232 110 H322 M232 126 H296" className="s dk" pathLength="1" />
              <circle cx="92" cy="158" r="26" className="s w" pathLength="1" />
              <path d="M40 196 C100 170, 150 214, 220 190 S320 176, 372 196" className="s hi" pathLength="1" />
            </svg>
            <span className="cursor c1"><MousePointer2 size={16} /><em>Ava</em></span>
            <span className="cursor c2"><MousePointer2 size={16} /><em>Sam</em></span>
          </div>

          <span className="eyebrow">Collaborative whiteboard</span>
          <h1>Sketch together, on <em>one board.</em></h1>
          <p>Create a board, send the link, and draw at the same time.</p>
          <ul className="auth-features">
            {FEATURES.map(({ icon: Icon, text }) => (
              <li key={text}><Icon size={16} aria-hidden="true" />{text}</li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="auth-form">
        <form onSubmit={submit} noValidate={false}>
          <nav className="seg" aria-label="Account">
            <Link to="/signin" state={location.state} className={!isSignup ? 'on' : ''} aria-current={!isSignup ? 'page' : undefined}>Sign in</Link>
            <Link to="/signup" state={location.state} className={isSignup ? 'on' : ''} aria-current={isSignup ? 'page' : undefined}>Create account</Link>
          </nav>

          <header className="auth-head">
            <h2>{isSignup ? <>Create your <em>account</em></> : <>Welcome <em>back</em></>}</h2>
            <p>{isSignup ? 'Your first board takes seconds.' : 'Sign in to open your boards.'}</p>
          </header>

          {isSignup && (
            <div className="field">
              <label htmlFor={`${uid}-name`}>Name</label>
              <div className="input-wrap">
                <User size={18} aria-hidden="true" />
                <input id={`${uid}-name`} value={form.name} onChange={set('name')} autoComplete="name"
                  placeholder="Your name" required minLength={2} maxLength={40} autoFocus />
              </div>
            </div>
          )}

          <div className="field">
            <label htmlFor={`${uid}-email`}>Email</label>
            <div className="input-wrap">
              <Mail size={18} aria-hidden="true" />
              <input id={`${uid}-email`} type="email" value={form.email} onChange={set('email')}
                autoComplete="email" placeholder="you@example.com" required autoFocus={!isSignup} />
            </div>
          </div>

          <div className="field">
            <label htmlFor={`${uid}-pw`}>Password</label>
            <div className="input-wrap">
              <Lock size={18} aria-hidden="true" />
              <input id={`${uid}-pw`} type={showPw ? 'text' : 'password'} value={form.password} onChange={set('password')}
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                placeholder={isSignup ? 'At least 6 characters' : 'Your password'}
                required minLength={isSignup ? 6 : 1} />
              <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw}>
                {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {error && (
            <p className="error-banner" role="alert">
              <AlertCircle size={18} aria-hidden="true" />{error}
            </p>
          )}

          <button className="btn primary auth-submit" disabled={busy}>
            {busy && <Loader2 size={18} className="spin" aria-hidden="true" />}
            {busy ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}
            {!busy && <ArrowRight size={18} className="arr" aria-hidden="true" />}
          </button>

          <p className="alt">
            {isSignup ? 'By creating an account you can create and join boards.' : 'Boards you create or join will be waiting for you.'}
          </p>
        </form>
        <footer className="auth-foot">© {new Date().getFullYear()} Sketchboard</footer>
      </main>
    </div>
  );
}