import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase.js';
import AuthFlow from './pages/Auth.jsx';
import MyClasses from './pages/MyClasses.jsx';
import Profile from './pages/Profile.jsx';
import ClassHome from './pages/ClassHome.jsx';
import Children from './pages/Children.jsx';
import Scores from './pages/Scores.jsx';
import Results from './pages/Results.jsx';
import Finance from './pages/Finance.jsx';
import Messages from './pages/Messages.jsx';
import Documents from './pages/Documents.jsx';
import ConfirmPayment from './components/ConfirmPayment.jsx';
import Photos from './pages/Photos.jsx';
import Subjects from './pages/Subjects.jsx';
import Admin from './pages/Admin.jsx';
import People from './pages/People.jsx';
import { HEADS } from './roles.js';
import { flush, pendingCount, startScoreSync } from './lib/scoreQueue.js';
import { assignmentsFrom, leadTitle } from './lib/teaching.js';
import { classProgress, fetchAll, pageForClass } from './lib/classProgress.js';
import { KID_FIELDS, SCORE_FIELDS } from './components/ClassStatus.jsx';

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
  fees: { icon: '💰', label: 'Finance', role: 'finance' },
  messages: { icon: '💬', label: 'Parent messages', role: 'finance' },
  people: { icon: '👪', label: 'Families & staff', role: 'super' },
  documents: { icon: '📝', label: 'Letters & documents', role: 'admin' },
  photos: { icon: '📷', label: 'Photos', role: 'digital' },
  subjects: { icon: '📚', label: 'Subject lists', role: 'head' },
  admin: { icon: '⚙️', label: 'Admin', role: 'super' },
};

export default function App() {
  // The proprietress's confirmation link (#/confirm/<token>) works without signing in.
  const confirm = window.location.hash.match(/^#\/confirm\/([\w-]+)/);
  if (confirm) return <ConfirmScreen token={confirm[1]} />;
  return <SignedIn />;
}

function ConfirmScreen({ token }) {
  return (
    <div className="app">
      <TopBar title="Confirm payment" sub="Unique Star International School" />
      <main className="page"><ConfirmPayment token={token} /></main>
    </div>
  );
}

function SignedIn() {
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
      supabase.from('teacher_assignments').select('id, class_id, subject_id, approved').eq('teacher_id', uid),
      supabase.from('classes').select('*').order('sort_order'),
      supabase.from('terms').select('*').order('session').order('name'),
      supabase.from('subjects').select('id, class_id, name, sort_order').order('sort_order'),
    ]);
    setState({ profile: profile.data, links: links.data || [], classes: classes.data || [], terms: terms.data || [], subjects: subjects.data || [] });
  }, [session.user.id]);
  useEffect(() => { load(); }, [load]);

  // super admins (the school's owners) are admins who alone can change confirmed payments and delete records
  const isSuper = !!state?.profile?.super_admin;
  const isAdmin = isSuper || state?.profile?.role === 'admin';
  const duties = state?.profile?.roles || [];
  // super admins: everything. Administrators: every class, photos, subject lists, letters & documents,
  // but not finance or parent messages. Finance staff: finance and parent messages.
  const has = (r) => {
    if (isSuper) return true;
    if (r === 'super') return false;
    if (r === 'admin') return isAdmin;
    if (r === 'finance') return duties.includes('finance');
    return isAdmin || (r === 'head' ? duties.some((d) => HEADS[d]) : duties.includes(r));
  };

  const assignments = useMemo(() => {
    if (!state) return [];
    if (isAdmin) return state.classes.map((cls) => ({ cls, full: true, subjectIds: null }));
    return assignmentsFrom(state.links, state.classes);
  }, [state, isAdmin]);

  const current = assignments.find((a) => a.cls.id === classId) || assignments[0];
  const classPages = current ? Object.keys(CLASS_PAGES).filter((k) => current.full || !CLASS_PAGES[k].full) : [];
  const schoolPages = state ? Object.keys(SCHOOL_PAGES).filter((k) => has(SCHOOL_PAGES[k].role)) : [];
  const allowed = [...classPages, ...schoolPages, 'myclasses', 'profile'];
  const shownPage = allowed.includes(page) ? page
    : CLASS_PAGES[page] && classPages.includes('scores') ? 'scores'
    : classPages[0] || schoolPages[0] || 'myclasses';
  const progress = useClassProgress(state, assignments, page, classId);

  useEffect(() => { if (current) store.set('classId', current.cls.id); }, [current]);
  useEffect(() => { store.set('page', page); }, [page]);

  if (!state) return <div className="loading">Loading…</div>;
  const term = state.terms.find((t) => t.is_current) || state.terms[0];
  const go = (p, cid) => { if (cid) setClassId(cid); setPage(p); setMenu(false); window.scrollTo(0, 0); };
  // Another class: stay on the same step (scores, results…) so the teacher carries on where they were.
  const switchClass = (a) => {
    const fullOnly = Object.keys(CLASS_PAGES).filter((k) => CLASS_PAGES[k].full);
    go(pageForClass(CLASS_PAGES[shownPage] ? shownPage : page, a.full, fullOnly), a.cls.id);
  };

  const baseCtx = { session, profile: state.profile, isAdmin, isSuper, duties, has, classes: state.classes, subjects: state.subjects, links: state.links, terms: state.terms, currentTerm: term, notify, flashSaved, reload: load, go };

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
  const title = CLASS_PAGES[shownPage]?.label.replace(/^\d\. /, '') || SCHOOL_PAGES[shownPage]?.label || (shownPage === 'profile' ? 'My profile' : 'My classes');
  const sub = isClassPage ? `${current.cls.name} · ${term?.name || ''}` : `${term?.name || ''} ${term?.session || ''}`;

  return (
    <div className="app">
      <div className="head">
        <TopBar title={title} sub={sub} onMenu={() => setMenu(true)} />
        {isClassPage && assignments.length > 1 && <ClassDock assignments={assignments} current={current} progress={progress} onPick={switchClass} />}
      </div>
      <main className="page">
        {shownPage === 'home' && <ClassHome key={current.cls.id} ctx={ctx} />}
        {shownPage === 'children' && <Children key={current.cls.id} ctx={ctx} />}
        {shownPage === 'scores' && <Scores key={current.cls.id} ctx={ctx} />}
        {shownPage === 'results' && <Results key={current.cls.id} ctx={ctx} />}
        {shownPage === 'fees' && <Finance ctx={ctx} />}
        {shownPage === 'messages' && <Messages ctx={ctx} />}
        {shownPage === 'documents' && <Documents ctx={ctx} />}
        {shownPage === 'photos' && <Photos ctx={ctx} />}
        {shownPage === 'subjects' && <Subjects ctx={ctx} />}
        {shownPage === 'admin' && <Admin ctx={ctx} />}
        {shownPage === 'people' && <People ctx={ctx} />}
        {shownPage === 'myclasses' && <MyClasses ctx={ctx} />}
        {shownPage === 'profile' && <Profile ctx={ctx} />}
      </main>

      <div className={`drawer-bg ${menu ? 'open' : ''}`} onClick={() => setMenu(false)} />
      <nav className={`drawer ${menu ? 'open' : ''}`} aria-hidden={!menu}>
        <div className="drawer-head">
          <img src="./logo.png" alt="" />
          <b>{state.profile?.full_name || session.user.email}</b>
          <small>{isSuper ? 'Super administrator' : isAdmin ? 'Administrator' : duties.includes('finance') ? 'Financial administrator' : 'Staff'}</small>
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
          <button className={`drawer-item ${shownPage === 'profile' ? 'on' : ''}`} onClick={() => go('profile')}><span className="i">👤</span>My profile</button>
          <button className={`drawer-item ${shownPage === 'myclasses' ? 'on' : ''}`} onClick={() => go('myclasses')}><span className="i">🗂️</span>My classes</button>
          <button className="drawer-item" onClick={signOut}><span className="i">🚪</span>Sign out</button>
        </div>
      </nav>

      {saved && <div className="saved">Saved ✓</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

/** Class picker docked under the top bar: a dropdown of the teacher's classes, each with what's done. */
function ClassDock({ assignments, current, progress, onPick }) {
  const [open, setOpen] = useState(false);
  const p = progress[current?.cls.id];
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!e.target.closest?.('.dock')) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="dock">
      <button className="dock-btn" onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open}>
        <span className="k">Class</span>
        <b>{current?.cls.name}</b>
        {p && <span className={`tag ${p.done ? 'ok' : 'warn'}`}>{p.done ? '✓ ' : ''}{p.label}</span>}
        <span className="caret">▾</span>
      </button>
      {open && (
        <ul className="dock-menu" role="listbox" aria-label="Choose a class">
          {assignments.map((a) => {
            const q = progress[a.cls.id];
            const on = a.cls.id === current?.cls.id;
            return (
              <li key={a.cls.id} role="option" aria-selected={on}>
                <button className={on ? 'on' : ''} onClick={() => { setOpen(false); if (!on) onPick(a); }}>
                  <b>{a.cls.name}</b>
                  <small>{a.full ? leadTitle(a.cls) : 'Subject teacher'}
                    {q?.steps && <span className="mini-steps" aria-label="Steps 1 to 3">{q.steps.map((ok, i) => <i key={i} className={ok ? 'ok' : ''}>{ok ? '✓' : i + 1}</i>)}</span>}
                  </small>
                  <span className={`tag ${q?.done ? 'ok' : q ? 'warn' : ''}`}>{q ? `${q.done ? '✓ ' : ''}${q.label}` : '…'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Done / not done for every class in the dock, for the current term. Refreshed on each page or class change. */
function useClassProgress(state, assignments, page, classId) {
  const [progress, setProgress] = useState({});
  const term = state && (state.terms.find((t) => t.is_current) || state.terms[0]);
  useEffect(() => {
    if (!state || !term || assignments.length < 2) return undefined;
    let live = true;
    (async () => {
      const ids = assignments.map((a) => a.cls.id);
      // the whole school's marks run to thousands of rows: read them page by page (one answer stops at 1,000)
      const [st, sc, sh] = await Promise.all([
        fetchAll(() => supabase.from('students').select(`class_id, ${KID_FIELDS}`).eq('active', true).in('class_id', ids).order('id')),
        fetchAll(() => supabase.from('scores').select(SCORE_FIELDS).eq('term_id', term.id).order('id')),
        fetchAll(() => supabase.from('result_sheets').select('id, student_id, comment, traits').eq('term_id', term.id).order('id')),
      ]);
      if (!live || st.error || sc.error || sh.error) return;
      const sheets = Object.fromEntries(sh.data.map((r) => [r.student_id, r]));
      const next = {};
      for (const a of assignments) {
        const kids = st.data.filter((k) => k.class_id === a.cls.id);
        next[a.cls.id] = classProgress(a, kids, state.subjects, sc.data, sheets);
      }
      setProgress(next);
    })();
    return () => { live = false; };
  }, [state, term, assignments, page, classId]);
  return progress;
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
