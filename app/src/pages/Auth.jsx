import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabase.js';

const Logo = () => (
  <div className="logo" aria-hidden="true">
    <svg viewBox="0 0 24 24"><path fill="#4a8fe7" d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17.1l-5.9 3.2 1.3-6.5L2.5 9.3l6.6-.8z" /></svg>
  </div>
);

export default function AuthFlow() {
  const [view, setView] = useState('welcome');
  const [email, setEmail] = useState('');
  if (view === 'welcome') return <Welcome go={setView} />;
  if (view === 'signin') return <SignIn go={setView} />;
  if (view === 'signup') return <SignUp go={setView} onSent={(e) => { setEmail(e); setView('verify'); }} />;
  if (view === 'verify') return <Verify go={setView} email={email} />;
  return null;
}

function Welcome({ go }) {
  return (
    <div className="screen splash">
      <div className="brand">
        <Logo />
        <h1>Unique Star</h1>
        <p>International School<br />Creativity through knowledge</p>
      </div>
      <div>
        <button className="btn btn-white" onClick={() => go('signup')}>Sign Up</button>
        <button className="btn btn-outline" onClick={() => go('signin')}>Sign In</button>
      </div>
    </div>
  );
}

function SignIn({ go }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({});

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setMsg({});
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setMsg({ error: error.message });
  }
  async function reset() {
    if (!email) return setMsg({ error: 'Enter your email first.' });
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.href });
    setMsg(error ? { error: error.message } : { ok: 'Password reset link sent to your email.' });
  }

  return (
    <form className="screen" onSubmit={submit}>
      <div className="auth">
        <h2>Sign In</h2>
        <label className="field"><span>Email</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span>Password</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <div className="hint right">Forgot password? <button type="button" onClick={reset}>Reset Password</button></div>
        {msg.error && <p className="error">{msg.error}</p>}
        {msg.ok && <p className="success">{msg.ok}</p>}
        <div className="spacer" />
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign In'}</button>
        <div className="hint">Don't have an account? <button type="button" onClick={() => go('signup')}>Sign Up</button></div>
        <div className="footer-band" />
      </div>
    </form>
  );
}

function SignUp({ go, onSent }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', password: '', password2: '', class_id: '' });
  const [classes, setClasses] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    supabase.from('classes').select('id, name').order('sort_order').then(({ data }) => setClasses(data || []));
  }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (f.password.length < 8) return setError('Use at least 8 characters for the password.');
    if (f.password !== f.password2) return setError('Passwords do not match.');
    setBusy(true); setError('');
    const { data, error } = await supabase.auth.signUp({
      email: f.email.trim(),
      password: f.password,
      options: { data: { full_name: f.name.trim(), phone: f.phone.trim(), class_id: f.class_id || undefined } },
    });
    setBusy(false);
    if (error) return setError(error.message);
    if (!data.session) onSent(f.email.trim());
  }

  return (
    <form className="screen" onSubmit={submit}>
      <div className="auth">
        <h2 style={{ marginTop: '6vh' }}>Sign Up</h2>
        <label className="field"><span>Name</span><input required value={f.name} onChange={set('name')} autoComplete="name" /></label>
        <label className="field"><span>Mobile Number</span><input required type="tel" value={f.phone} onChange={set('phone')} placeholder="+234…" autoComplete="tel" /></label>
        <label className="field"><span>Email</span><input required type="email" value={f.email} onChange={set('email')} autoComplete="email" /></label>
        <label className="field"><span>Class you teach</span>
          <select required value={f.class_id} onChange={set('class_id')}>
            <option value="">Choose class…</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        <label className="field"><span>Password</span><input required type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></label>
        <label className="field"><span>Re-enter Password</span><input required type="password" value={f.password2} onChange={set('password2')} autoComplete="new-password" /></label>
        {error && <p className="error">{error}</p>}
        <div className="spacer" />
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating account…' : 'Continue'}</button>
        <div className="hint">Already have an account? <button type="button" onClick={() => go('signin')}>Sign In</button></div>
        <div className="footer-band" />
      </div>
    </form>
  );
}

function Verify({ go, email }) {
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [msg, setMsg] = useState({});
  const refs = useRef([]);

  function change(i, v) {
    const clean = v.replace(/\D/g, '');
    if (clean.length > 1) { // pasted code
      const next = clean.slice(0, 6).split('');
      setDigits([...next, ...Array(6 - next.length).fill('')]);
      refs.current[Math.min(next.length, 5)]?.focus();
      return;
    }
    const next = [...digits];
    next[i] = clean;
    setDigits(next);
    if (clean && i < 5) refs.current[i + 1]?.focus();
  }
  async function verify(e) {
    e.preventDefault();
    const token = digits.join('');
    if (token.length !== 6) return setMsg({ error: 'Enter the 6-digit code from your email.' });
    const { error } = await supabase.auth.verifyOtp({ email, token, type: 'signup' });
    if (error) setMsg({ error: error.message });
  }
  async function resend() {
    const { error } = await supabase.auth.resend({ type: 'signup', email });
    setMsg(error ? { error: error.message } : { ok: 'A new code is on its way.' });
  }

  return (
    <form className="screen" onSubmit={verify}>
      <div className="auth">
        <button type="button" className="back" onClick={() => go('signup')} aria-label="Back">‹</button>
        <div className="illustration">✉️</div>
        <h2 style={{ margin: '16px 0 6px' }}>Verify your email</h2>
        <p className="hint">We have sent a verification code (and link) to<br /><b>{email}</b></p>
        <div className="otp">
          {digits.map((d, i) => (
            <input key={i} ref={(el) => (refs.current[i] = el)} inputMode="numeric" maxLength={6} value={d}
              onChange={(e) => change(i, e.target.value)}
              onKeyDown={(e) => e.key === 'Backspace' && !d && i > 0 && refs.current[i - 1]?.focus()} aria-label={`Digit ${i + 1}`} />
          ))}
        </div>
        {msg.error && <p className="error">{msg.error}</p>}
        {msg.ok && <p className="success">{msg.ok}</p>}
        <button className="btn btn-primary">Verify</button>
        <div className="hint">Didn't receive code? <button type="button" onClick={resend}>Resend code</button></div>
        <div className="hint">Clicked the link in the email instead? <button type="button" onClick={() => go('signin')}>Sign In</button></div>
      </div>
    </form>
  );
}
