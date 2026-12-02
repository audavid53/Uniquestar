import React, { useRef, useState } from 'react';
import { supabase } from '../supabase.js';

export default function AuthFlow() {
  const [view, setView] = useState('welcome');
  const [email, setEmail] = useState('');
  if (view === 'signin') return <SignIn go={setView} />;
  if (view === 'signup') return <SignUp go={setView} onSent={(e) => { setEmail(e); setView('verify'); }} />;
  if (view === 'verify') return <Verify go={setView} email={email} />;
  return (
    <div className="screen welcome">
      <div>
        <div className="crest"><img src="./logo.png" alt="Unique Star International School crest" /></div>
        <h1>Unique Star</h1>
        <p>CREATIVITY THROUGH KNOWLEDGE</p>
      </div>
      <div className="stack">
        <button className="btn btn-gold" onClick={() => setView('signin')}>Sign in</button>
        <button className="btn btn-light" onClick={() => setView('signup')}>I'm new — create account</button>
      </div>
    </div>
  );
}

function Header({ title }) {
  return (<><img className="form-logo" src="./logo.png" alt="" /><h2 className="form-title">{title}</h2></>);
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
    if (error) setMsg({ error: error.message === 'Invalid login credentials' ? 'Email or password is not correct.' : error.message });
  }
  async function reset() {
    if (!email) return setMsg({ error: 'Type your email above first.' });
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
    setMsg(error ? { error: error.message } : { ok: 'Check your email for a link to set a new password.' });
  }

  return (
    <form className="screen" onSubmit={submit}>
      <Header title="Sign in" />
      <label className="field"><span>Email</span>
        <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="field"><span>Password</span>
        <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {msg.error && <p className="error">{msg.error}</p>}
      {msg.ok && <p className="success">{msg.ok}</p>}
      <div className="grow" />
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <p className="note"><button type="button" className="link" onClick={reset}>Forgot password?</button></p>
      <p className="note">New here? <button type="button" className="link" onClick={() => go('signup')}>Create account</button></p>
    </form>
  );
}

function SignUp({ go, onSent }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (f.password.length < 8) return setError('Password needs at least 8 characters.');
    setBusy(true); setError('');
    const { data, error } = await supabase.auth.signUp({
      email: f.email.trim(), password: f.password,
      options: { data: { full_name: f.name.trim(), phone: f.phone.trim() }, emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) return setError(error.message);
    if (!data.session) onSent(f.email.trim());
  }

  return (
    <form className="screen" onSubmit={submit}>
      <Header title="Create account" />
      <label className="field"><span>Your full name</span><input required value={f.name} onChange={set('name')} autoComplete="name" placeholder="e.g. Mrs. Grace Okafor" /></label>
      <label className="field"><span>Phone (WhatsApp)</span><input required type="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" placeholder="080…" /></label>
      <label className="field"><span>Email</span><input required type="email" value={f.email} onChange={set('email')} autoComplete="email" /></label>
      <label className="field"><span>Choose a password</span><input required type="password" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="At least 8 characters" /></label>
      {error && <p className="error">{error}</p>}
      <div className="grow" />
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Please wait…' : 'Create account'}</button>
      <p className="note">Already have an account? <button type="button" className="link" onClick={() => go('signin')}>Sign in</button></p>
    </form>
  );
}

function Verify({ go, email }) {
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [msg, setMsg] = useState({});
  const refs = useRef([]);

  function change(i, v) {
    const clean = v.replace(/\D/g, '');
    if (clean.length > 1) {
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
    if (token.length !== 6) return setMsg({ error: 'Enter the 6 numbers from the email.' });
    const { error } = await supabase.auth.verifyOtp({ email, token, type: 'signup' });
    if (error) setMsg({ error: error.message });
  }
  async function resend() {
    const { error } = await supabase.auth.resend({ type: 'signup', email });
    setMsg(error ? { error: error.message } : { ok: 'Sent again. Check your inbox and spam folder.' });
  }

  return (
    <form className="screen" onSubmit={verify}>
      <Header title="Check your email" />
      <p className="note">We sent a message to <b>{email}</b>.<br />Tap the link in it, or type the code here.</p>
      <div className="otp">
        {digits.map((d, i) => (
          <input key={i} ref={(el) => (refs.current[i] = el)} inputMode="numeric" maxLength={6} value={d}
            onChange={(e) => change(i, e.target.value)}
            onKeyDown={(e) => e.key === 'Backspace' && !d && i > 0 && refs.current[i - 1]?.focus()} aria-label={`Number ${i + 1}`} />
        ))}
      </div>
      {msg.error && <p className="error">{msg.error}</p>}
      {msg.ok && <p className="success">{msg.ok}</p>}
      <div className="grow" />
      <button className="btn btn-primary">Continue</button>
      <p className="note">No email? <button type="button" className="link" onClick={resend}>Send again</button></p>
      <p className="note"><button type="button" className="link" onClick={() => go('signin')}>Back to sign in</button></p>
    </form>
  );
}
