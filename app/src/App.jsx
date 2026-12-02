import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase.js';
import AuthFlow from './pages/Auth.jsx';
import Pending from './pages/Pending.jsx';
import Fees from './pages/Fees.jsx';
import ManageClass from './pages/ManageClass.jsx';
import Results from './pages/Results.jsx';
import Admin from './pages/Admin.jsx';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export default function App() {
  const [session, setSession] = useState(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <div className="loading">Loading…</div>;
  if (!session) return <AuthFlow />;
  return <Shell session={session} />;
}

function Shell({ session }) {
  const [state, setState] = useState(null);
  const [tab, setTab] = useState(store.get('tab') || 'class');
  const [classId, setClassId] = useState(store.get('classId'));
  const [toast, setToast] = useState('');

  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(notify.t);
    notify.t = setTimeout(() => setToast(''), 3500);
  }, []);

  const load = useCallback(async () => {
    const uid = session.user.id;
    const [profile, links, classes, terms] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
      supabase.from('teacher_classes').select('class_id, approved').eq('teacher_id', uid),
      supabase.from('classes').select('*').order('sort_order'),
      supabase.from('terms').select('*').order('session').order('name'),
    ]);
    setState({
      profile: profile.data,
      links: links.data || [],
      classes: classes.data || [],
      terms: terms.data || [],
    });
  }, [session.user.id]);
  useEffect(() => { load(); }, [load]);

  const isAdmin = state?.profile?.role === 'admin';
  const myClasses = useMemo(() => {
    if (!state) return [];
    if (isAdmin) return state.classes;
    const ok = new Set(state.links.filter((l) => l.approved).map((l) => l.class_id));
    return state.classes.filter((c) => ok.has(c.id));
  }, [state, isAdmin]);

  useEffect(() => {
    if (myClasses.length && !myClasses.some((c) => c.id === classId)) setClassId(myClasses[0].id);
  }, [myClasses, classId]);
  useEffect(() => { if (classId) store.set('classId', classId); }, [classId]);
  useEffect(() => { store.set('tab', tab); }, [tab]);

  if (!state) return <div className="loading">Loading…</div>;
  if (!isAdmin && !myClasses.length) {
    return <Pending profile={state.profile} links={state.links} classes={state.classes} onRefresh={load} />;
  }

  const cls = myClasses.find((c) => c.id === classId) || myClasses[0];
  const currentTerm = state.terms.find((t) => t.is_current) || state.terms[0];
  const ctx = { session, profile: state.profile, isAdmin, cls, classes: state.classes, terms: state.terms, currentTerm, notify, reload: load };
  const tabs = [
    ['class', '👥', 'Manage class'],
    ['results', '📝', 'Prepare result'],
    ['fees', '₦', 'Fees'],
    ...(isAdmin ? [['admin', '⚙️', 'Admin']] : []),
  ];

  return (
    <div className="app">
      <header className="topbar">
        <div className="row">
          <h1>Unique Star</h1>
          <select value={cls?.id || ''} onChange={(e) => setClassId(e.target.value)} aria-label="Class">
            {myClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button className="icon-btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
        <div className="sub">
          {state.profile?.full_name || session.user.email} · {isAdmin ? 'Admin' : 'Teacher'} · {currentTerm?.name} {currentTerm?.session}
        </div>
      </header>
      <main className="content">
        {tab === 'class' && <ManageClass key={cls.id} ctx={ctx} />}
        {tab === 'results' && <Results key={cls.id} ctx={ctx} />}
        {tab === 'fees' && <Fees key={cls.id} ctx={ctx} />}
        {tab === 'admin' && isAdmin && <Admin ctx={ctx} />}
      </main>
      <nav className="tabs">
        {tabs.map(([k, ico, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            <span className="ico">{ico}</span>{label}
          </button>
        ))}
      </nav>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
