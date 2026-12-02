import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase.js';
import AuthFlow from './pages/Auth.jsx';
import MyClasses from './pages/MyClasses.jsx';
import Children from './pages/Children.jsx';
import Scores from './pages/Scores.jsx';
import Results from './pages/Results.jsx';
import Fees from './pages/Fees.jsx';
import Photos from './pages/Photos.jsx';
import Admin from './pages/Admin.jsx';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const PAGES = {
  children: { icon: '👧🏾', label: 'Children', full: true },
  scores: { icon: '✏️', label: 'Enter scores' },
  results: { icon: '📄', label: 'Results', full: true },
  fees: { icon: '💳', label: 'School fees', full: true },
  photos: { icon: '📷', label: 'Photos', full: true },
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
  const [menu, setMenu] = useState(false);
  const [page, setPage] = useState(store.get('page') || 'children');
  const [classId, setClassId] = useState(store.get('classId'));
  const [toast, setToast] = useState('');
  const [saved, setSaved] = useState(false);
  const timers = useRef({});

  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(timers.current.toast);
    timers.current.toast = setTimeout(() => setToast(''), 3500);
  }, []);
  const flashSaved = useCallback(() => {
    setSaved(true);
    clearTimeout(timers.current.saved);
    timers.current.saved = setTimeout(() => setSaved(false), 1500);
  }, []);

  const load = useCallback(async () => {
    const uid = session.user.id;
    const [profile, links, classes, terms, subjects] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
      supabase.from('teacher_classes').select('class_id, approved, subject_ids').eq('teacher_id', uid),
      supabase.from('classes').select('*').order('sort_order'),
      supabase.from('terms').select('*').order('session').order('name'),
      supabase.from('subjects').select('id, class_id, name, sort_order').order('sort_order'),
    ]);
    setState({ profile: profile.data, links: links.data || [], classes: classes.data || [], terms: terms.data || [], subjects: subjects.data || [] });
  }, [session.user.id]);
  useEffect(() => { load(); }, [load]);

  const isAdmin = state?.profile?.role === 'admin';
  // what this person teaches: [{ cls, full, subjectIds }]
  const assignments = useMemo(() => {
    if (!state) return [];
    if (isAdmin) return state.classes.map((cls) => ({ cls, full: true, subjectIds: null }));
    return state.links.filter((l) => l.approved)
      .map((l) => ({ cls: state.classes.find((c) => c.id === l.class_id), full: !l.subject_ids, subjectIds: l.subject_ids }))
      .filter((a) => a.cls)
      .sort((a, b) => a.cls.sort_order - b.cls.sort_order);
  }, [state, isAdmin]);

  const current = assignments.find((a) => a.cls.id === classId) || assignments[0];
  const allowed = current ? Object.keys(PAGES).filter((k) => current.full || !PAGES[k].full) : [];
  const shownPage = page === 'admin' && isAdmin ? 'admin' : page === 'myclasses' ? 'myclasses' : allowed.includes(page) ? page : allowed[0];

  useEffect(() => { if (current) store.set('classId', current.cls.id); }, [current]);
  useEffect(() => { store.set('page', page); }, [page]);

  if (!state) return <div className="loading">Loading…</div>;

  const term = state.terms.find((t) => t.is_current) || state.terms[0];
  const go = (p, cid) => { if (cid) setClassId(cid); setPage(p); setMenu(false); window.scrollTo(0, 0); };

  if (!current && !isAdmin) {
    return (
      <div className="app">
        <TopBar title="Welcome" sub="Unique Star International School" onMenu={null} />
        <div className="page">
          <MyClasses ctx={{ session, profile: state.profile, classes: state.classes, subjects: state.subjects, links: state.links, notify, reload: load }} waiting />
          <button className="btn btn-soft" style={{ marginTop: 16 }} onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    );
  }

  const ctx = {
    session, profile: state.profile, isAdmin, cls: current.cls, full: current.full, subjectIds: current.subjectIds,
    classes: state.classes, subjects: state.subjects, links: state.links, terms: state.terms, currentTerm: term,
    notify, flashSaved, reload: load, go,
  };
  const titles = { ...Object.fromEntries(Object.entries(PAGES).map(([k, v]) => [k, v.label])), admin: 'Admin', myclasses: 'My classes' };
  const subText = shownPage === 'admin' || shownPage === 'myclasses' ? `${term?.name || ''} ${term?.session || ''}` : `${current.cls.name} · ${term?.name || ''}`;

  return (
    <div className="app">
      <TopBar title={titles[shownPage]} sub={subText} onMenu={() => setMenu(true)} />
      <main className="page">
        {shownPage === 'children' && <Children key={current.cls.id} ctx={ctx} />}
        {shownPage === 'scores' && <Scores key={current.cls.id} ctx={ctx} />}
        {shownPage === 'results' && <Results key={current.cls.id} ctx={ctx} />}
        {shownPage === 'fees' && <Fees key={current.cls.id} ctx={ctx} />}
        {shownPage === 'photos' && <Photos key={current.cls.id} ctx={ctx} />}
        {shownPage === 'admin' && <Admin ctx={ctx} />}
        {shownPage === 'myclasses' && <MyClasses ctx={ctx} />}
      </main>

      <div className={`drawer-bg ${menu ? 'open' : ''}`} onClick={() => setMenu(false)} />
      <nav className={`drawer ${menu ? 'open' : ''}`} aria-hidden={!menu}>
        <div className="drawer-head">
          <img src="./logo.png" alt="" />
          <b>{state.profile?.full_name || session.user.email}</b>
          <small>{isAdmin ? 'Administrator' : 'Teacher'}</small>
        </div>
        <div className="drawer-sec">
          <span>{current.cls.name}</span>
          {allowed.map((k) => (
            <button key={k} className={`drawer-item ${shownPage === k ? 'on' : ''}`} onClick={() => go(k)}>
              <span className="i">{PAGES[k].icon}</span>{PAGES[k].label}
            </button>
          ))}
        </div>
        {assignments.length > 1 && (
          <div className="drawer-sec">
            <span>Switch class</span>
            {assignments.map((a) => (
              <button key={a.cls.id} className={`drawer-item ${a.cls.id === current.cls.id ? 'on' : ''}`} onClick={() => go(a.full ? page : 'scores', a.cls.id)}>
                <span className="i">🏫</span>{a.cls.name}
                {!isAdmin && <small>{a.full ? 'Class teacher' : `${a.subjectIds.length} subject${a.subjectIds.length === 1 ? '' : 's'}`}</small>}
              </button>
            ))}
          </div>
        )}
        <div className="drawer-sec">
          <span>Account</span>
          {isAdmin && <button className={`drawer-item ${shownPage === 'admin' ? 'on' : ''}`} onClick={() => go('admin')}><span className="i">⚙️</span>Admin</button>}
          <button className={`drawer-item ${shownPage === 'myclasses' ? 'on' : ''}`} onClick={() => go('myclasses')}><span className="i">🗂️</span>My classes</button>
          <button className="drawer-item" onClick={() => supabase.auth.signOut()}><span className="i">🚪</span>Sign out</button>
        </div>
      </nav>

      {saved && <div className="saved">Saved ✓</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function TopBar({ title, sub, onMenu }) {
  return (
    <header className="topbar">
      {onMenu ? <button className="menu-btn" onClick={onMenu} aria-label="Open menu">☰</button> : <span style={{ width: 8 }} />}
      <div className="t"><b>{title}</b><small>{sub}</small></div>
      <img src="./logo.png" alt="Unique Star" />
    </header>
  );
}
