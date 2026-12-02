import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase.js';
import AuthFlow from './pages/Auth.jsx';
import MyClasses from './pages/MyClasses.jsx';
import ClassHome from './pages/ClassHome.jsx';
import Children from './pages/Children.jsx';
import Scores from './pages/Scores.jsx';
import Results from './pages/Results.jsx';
import Fees from './pages/Fees.jsx';
import Photos from './pages/Photos.jsx';
import Subjects from './pages/Subjects.jsx';
import Admin from './pages/Admin.jsx';
import { HEADS } from './roles.js';
import { flush, pendingCount, startScoreSync } from './lib/scoreQueue.js';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// pages for the class the teacher is working on
const CLASS_PAGES = {
  home: { icon: '🏠', label: 'My class', full: false },
  children: { icon: '👧🏾', label: '1. Check children', full: true },
  scores: { icon: '✏️', label: '2. Enter scores', full: false },
  results: { icon: '📄', label: '3. Results & comments', full: true },
};
// school-wide duties
const SCHOOL_PAGES = {
  fees: { icon: '💳', label: 'School fees', role: 'finance' },
  photos: { icon: '📷', label: 'Photos', role: 'digital' },
  subjects: { icon: '📚', label: 'Subject lists', role: 'head' },
  admin: { icon: '⚙️', label: 'Admin', role: 'admin' },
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
  const [page, setPage] = useState(store.get('page') || 'home');
  const [classId, setClassId] = useState(store.get('classId'));
  const [toast, setToast] = useState('');
  const [saved, setSaved] = useState(false);
  const timers = useRef({});
  // Marks typed on this phone keep being sent from any page until the school has them.
  useEffect(() => startScoreSync(session.user.id), [session.user.id]);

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
  const duties = state?.profile?.roles || [];
  const has = (r) => isAdmin || (r === 'head' ? duties.some((d) => HEADS[d]) : duties.includes(r));

  const assignments = useMemo(() => {
    if (!state) return [];
    if (isAdmin) return state.classes.map((cls) => ({ cls, full: true, subjectIds: null }));
    return state.links.filter((l) => l.approved)
      .map((l) => ({ cls: state.classes.find((c) => c.id === l.class_id), full: !l.subject_ids, subjectIds: l.subject_ids }))
      .filter((a) => a.cls)
      .sort((a, b) => a.cls.sort_order - b.cls.sort_order);
  }, [state, isAdmin]);

  const current = assignments.find((a) => a.cls.id === classId) || assignments[0];
  const classPages = current ? Object.keys(CLASS_PAGES).filter((k) => current.full || !CLASS_PAGES[k].full) : [];
  const schoolPages = state ? Object.keys(SCHOOL_PAGES).filter((k) => has(SCHOOL_PAGES[k].role)) : [];
  const allowed = [...classPages, ...schoolPages, 'myclasses'];
  const shownPage = allowed.includes(page) ? page : classPages[0] || schoolPages[0] || 'myclasses';

  useEffect(() => { if (current) store.set('classId', current.cls.id); }, [current]);
  useEffect(() => { store.set('page', page); }, [page]);

  if (!state) return <div className="loading">Loading…</div>;
  const term = state.terms.find((t) => t.is_current) || state.terms[0];
  const go = (p, cid) => { if (cid) setClassId(cid); setPage(p); setMenu(false); window.scrollTo(0, 0); };

  const baseCtx = { session, profile: state.profile, isAdmin, duties, has, classes: state.classes, subjects: state.subjects, links: state.links, terms: state.terms, currentTerm: term, notify, flashSaved, reload: load, go };

  if (!current && !schoolPages.length) {
    return (
      <div className="app">
        <TopBar title="Welcome" sub="Unique Star International School" />
        <div className="page">
          <MyClasses ctx={baseCtx} waiting />
          <button className="btn btn-soft" style={{ marginTop: 16 }} onClick={signOut}>Sign out</button>
        </div>
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    );
  }

  const ctx = { ...baseCtx, cls: current?.cls, full: current?.full, subjectIds: current?.subjectIds };
  const isClassPage = !!CLASS_PAGES[shownPage];
  const title = CLASS_PAGES[shownPage]?.label.replace(/^\d\. /, '') || SCHOOL_PAGES[shownPage]?.label || 'My classes';
  const sub = isClassPage ? `${current.cls.name} · ${term?.name || ''}` : `${term?.name || ''} ${term?.session || ''}`;

  return (
    <div className="app">
      <TopBar title={title} sub={sub} onMenu={() => setMenu(true)} />
      <main className="page">
        {shownPage === 'home' && <ClassHome key={current.cls.id} ctx={ctx} />}
        {shownPage === 'children' && <Children key={current.cls.id} ctx={ctx} />}
        {shownPage === 'scores' && <Scores key={current.cls.id} ctx={ctx} />}
        {shownPage === 'results' && <Results key={current.cls.id} ctx={ctx} />}
        {shownPage === 'fees' && <Fees ctx={ctx} />}
        {shownPage === 'photos' && <Photos ctx={ctx} />}
        {shownPage === 'subjects' && <Subjects ctx={ctx} />}
        {shownPage === 'admin' && <Admin ctx={ctx} />}
        {shownPage === 'myclasses' && <MyClasses ctx={ctx} />}
      </main>

      <div className={`drawer-bg ${menu ? 'open' : ''}`} onClick={() => setMenu(false)} />
      <nav className={`drawer ${menu ? 'open' : ''}`} aria-hidden={!menu}>
        <div className="drawer-head">
          <img src="./logo.png" alt="" />
          <b>{state.profile?.full_name || session.user.email}</b>
          <small>{isAdmin ? 'Administrator' : 'Staff'}</small>
        </div>
        {current && (
          <div className="drawer-sec">
            <span>{current.cls.name}</span>
            {classPages.map((k) => (
              <button key={k} className={`drawer-item ${shownPage === k ? 'on' : ''}`} onClick={() => go(k)}>
                <span className="i">{CLASS_PAGES[k].icon}</span>{CLASS_PAGES[k].label}
              </button>
            ))}
          </div>
        )}
        {assignments.length > 1 && (
          <div className="drawer-sec">
            <span>Switch class</span>
            {assignments.map((a) => (
              <button key={a.cls.id} className={`drawer-item ${a.cls.id === current?.cls.id ? 'on' : ''}`} onClick={() => go('home', a.cls.id)}>
                <span className="i">🏫</span>{a.cls.name}
                {!isAdmin && <small>{a.full ? 'Class teacher' : `${a.subjectIds.length} subject${a.subjectIds.length === 1 ? '' : 's'}`}</small>}
              </button>
            ))}
          </div>
        )}
        {schoolPages.length > 0 && (
          <div className="drawer-sec">
            <span>School</span>
            {schoolPages.map((k) => (
              <button key={k} className={`drawer-item ${shownPage === k ? 'on' : ''}`} onClick={() => go(k)}>
                <span className="i">{SCHOOL_PAGES[k].icon}</span>{SCHOOL_PAGES[k].label}
              </button>
            ))}
          </div>
        )}
        <div className="drawer-sec">
          <span>Account</span>
          <button className={`drawer-item ${shownPage === 'myclasses' ? 'on' : ''}`} onClick={() => go('myclasses')}><span className="i">🗂️</span>My classes</button>
          <button className="drawer-item" onClick={signOut}><span className="i">🚪</span>Sign out</button>
        </div>
      </nav>

      {saved && <div className="saved">Saved ✓</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

async function signOut() {
  if (pendingCount()) {
    await flush();
    const left = pendingCount();
    if (left && !window.confirm(`${left} ${left === 1 ? "child's" : "children's"} marks have not reached the school yet (no connection). They stay on this phone and are sent next time you sign in here. Sign out anyway?`)) return;
  }
  supabase.auth.signOut();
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
