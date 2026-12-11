import React, { useCallback, useEffect, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { functionError } from '../lib/functionError.js';
import TeachPicker from '../components/TeachPicker.jsx';
import { groupByClass, holders, isSecondary, keyOf, leadTitle, normalise, parseKey, summary } from '../lib/teaching.js';

export const DUTIES = {
  finance: 'Financial administrator',
  digital: 'Digital administrator',
  head_nursery: 'Head of Nursery',
  head_primary: 'Head of Grade',
  head_secondary: 'Head of Secondary',
};
const DUTY_HELP = {
  finance: 'Finance and parent messages (reminders, WhatsApp, replies)',
  digital: "Children's photos in every class",
  head_nursery: 'Subject lists for Crèche to Transition',
  head_primary: 'Subject lists for Grade 1 to 5',
  head_secondary: 'Subject lists for JSS and SS',
};

export default function Admin({ ctx }) {
  const { notify, session, terms, subjects, classes, reload } = ctx;
  const [links, setLinks] = useState(null);
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState('');
  const [section, setSection] = useState('requests');
  const [staff, setStaff] = useState(null);
  const [teacher, setTeacher] = useState(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const [l, p] = await Promise.all([
      supabase.from('teacher_assignments').select('id, teacher_id, class_id, subject_id, approved, requested_at').order('requested_at'),
      supabase.from('profiles').select('*').order('full_name'),
    ]);
    if (l.error || p.error) return notify((l.error || p.error).message);
    // staff who left stay under Families & staff, not here
    const current = p.data.filter((x) => !x.left_on);
    setLinks(l.data); setPeople(current);
    return current;
  }, [notify]);
  useEffect(() => { load(); }, [load]);

  const nameOf = (id) => people.find((p) => p.id === id)?.full_name || 'Teacher';

  async function approveAll(teacherId) {
    const { error } = await supabase.from('teacher_assignments').update({ approved: true, approved_by: session.user.id })
      .eq('teacher_id', teacherId).eq('approved', false);
    if (error) return notify(error.message);
    notify('Approved ✓');
    load();
  }
  async function decline(line) {
    const { error } = await supabase.from('teacher_assignments').delete().eq('id', line.id);
    if (error) return notify(error.message);
    load();
  }
  async function saveTerm(t, patch) {
    if (patch.is_current) {
      const r = await supabase.from('terms').update({ is_current: false }).neq('id', t.id);
      if (r.error) return notify(r.error.message);
    }
    const { error } = await supabase.from('terms').update(patch).eq('id', t.id);
    if (error) return notify(error.message);
    notify('Saved ✓');
    reload();
  }
  async function importAll() {
    const { data, error } = await supabase.from('students').select('id, surname, first_name, other_names').not('drive_file_id', 'is', null).is('photo_path', null);
    if (error) return notify(error.message);
    let ok = 0; let first = '';
    for (const [i, s] of data.entries()) {
      setBusy(`Getting photo ${i + 1} of ${data.length}…`);
      const r = await supabase.functions.invoke('import-drive-photo', { body: { student_id: s.id } });
      const err = await functionError(r);
      if (err) first ||= `${fullName(s)}: ${err}`; else ok += 1;
    }
    setBusy('');
    notify(data.length ? `${ok} of ${data.length} photos brought in.${first ? ' ' + first : ''}` : 'All Drive photos are already in.');
  }

  if (!links) return <div className="loading">Loading…</div>;
  const waiting = links.filter((l) => !l.approved);
  const waitingBy = [...waiting.reduce((m, l) => m.set(l.teacher_id, [...(m.get(l.teacher_id) || []), l]), new Map())];

  return (
    <>
      <div className="pills">
        {[['requests', `Requests (${waitingBy.length})`], ['teachers', 'Teachers'], ['byclass', 'By class'], ['staff', 'Duties'], ['terms', 'Terms'], ['photos', 'Photos']].map(([k, l]) => (
          <button key={k} className={`pill ${section === k ? 'on' : ''}`} onClick={() => setSection(k)}>{l}</button>
        ))}
      </div>

      {section === 'requests' && (
        <>
          {waitingBy.length === 0 && <div className="card"><div className="empty">No one is waiting. Teachers appear here after they create an account and send what they teach.</div></div>}
          {waitingBy.map(([tid, rows]) => {
            const person = people.find((p) => p.id === tid);
            return (
              <div key={tid} className="card pad">
                <div className="score-top">
                  <span className="name">{person?.full_name || 'Teacher'}</span>
                  {person?.phone && <span className="sub">{person.phone}</span>}
                </div>
                {groupByClass(rows, classes, subjects).map((g) => (
                  <div key={g.cls.id}>
                    <div className="section-title" style={{ margin: '10px 0 4px' }}>{g.cls.name}</div>
                    {g.lines.map((l) => (
                      <div key={l.id} className="line">
                        <span>{l.label}</span>
                        <button className="link danger" onClick={() => decline(l)}>Decline</button>
                      </div>
                    ))}
                  </div>
                ))}
                <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => approveAll(tid)}>Approve all ({rows.length})</button>
              </div>
            );
          })}
        </>
      )}

      {section === 'teachers' && (
        <>
          <p className="hello">Tap a teacher to change their name (as it prints on result sheets) and every class and subject they teach. Changes apply straight away.</p>
          {ctx.isSuper && <button className="btn btn-soft" style={{ marginBottom: 10 }} onClick={() => setAdding(true)}>＋ Add a teacher</button>}
          <div className="card">
            {people.map((p) => {
              const rows = links.filter((l) => l.teacher_id === p.id && l.approved);
              return (
                <div key={p.id} className="row" onClick={() => setTeacher(p)}>
                  <div className="main">
                    <div className="name">{p.full_name || '(no name)'}</div>
                    <div className="sub">{summary(rows, classes, subjects) || (p.role === 'admin' ? 'Administrator' : 'Not teaching anything yet')}{p.can_sign_in === false ? ' · no login yet' : ''}</div>
                  </div>
                  <span className="chev">›</span>
                </div>
              );
            })}
          </div>
        </>
      )}
      {teacher && <TeacherSheet person={teacher} rows={links.filter((l) => l.teacher_id === teacher.id)} classes={classes} subjects={subjects} notify={notify}
        canEdit={ctx.isSuper} onClose={() => setTeacher(null)} onSaved={() => { setTeacher(null); load(); }} />}
      {adding && <AddTeacherSheet notify={notify} onClose={() => setAdding(false)}
        onAdded={async (id) => { setAdding(false); const fresh = await load(); const p = fresh?.find((x) => x.id === id); if (p) setTeacher(p); }} />}

      {section === 'byclass' && <ByClass classes={classes} subjects={subjects} links={links} people={people} nameOf={nameOf} notify={notify} onChanged={load} />}

      {section === 'staff' && (
        <>
          <p className="hello">Tap a person to give them extra duties.</p>
          <div className="card">
            {people.map((p) => (
              <div key={p.id} className="row" onClick={() => p.id !== session.user.id && setStaff(p)}>
                <div className="main">
                  <div className="name">{p.full_name || '(no name)'}</div>
                  <div className="sub">{p.super_admin ? 'Super administrator' : p.role === 'admin' ? ['General administrator', ...(p.roles || []).filter((r) => r === 'finance').map((r) => DUTIES[r])].join(' · ') : [...(p.roles || []).map((r) => DUTIES[r]), 'Teacher'].join(' · ')}</div>
                </div>
                {p.id !== session.user.id && <span className="chev">›</span>}
              </div>
            ))}
          </div>
        </>
      )}
      {staff && <StaffSheet person={staff} notify={notify} onClose={() => setStaff(null)} onSaved={() => { setStaff(null); load(); }} />}

      {section === 'terms' && terms.map((t) => <TermCard key={t.id} t={t} onSave={(patch) => saveTerm(t, patch)} />)}

      {section === 'photos' && (
        <div className="card pad">
          <h3>Bring in every Drive photo</h3>
          <p className="hello" style={{ margin: '8px 0 14px' }}>For all classes at once. First share the photo folders in Google Drive as “Anyone with the link – Viewer”, run this, then stop sharing.</p>
          <button className="btn btn-primary" disabled={!!busy} onClick={importAll}>{busy || 'Bring in photos'}</button>
        </div>
      )}
    </>
  );
}

function TermCard({ t, onSave }) {
  const [days, setDays] = useState(t.school_days ?? '');
  const [dates, setDates] = useState({ starts_on: t.starts_on ?? '', test_on: t.test_on ?? '', exam_on: t.exam_on ?? '', ends_on: t.ends_on ?? '' });
  const date = (k, label) => <label className="field"><span>{label}</span><input type="date" value={dates[k]} onChange={(e) => setDates({ ...dates, [k]: e.target.value })} /></label>;
  return (
    <div className="card pad">
      <div className="score-top"><span className="name">{t.name} {t.session}</span>
        {t.is_current ? <span className="tag ok">Current term</span> : <button className="link" onClick={() => onSave({ is_current: true })}>Make current</button>}</div>
      <div className="two">
        {date('starts_on', 'Resumption')}
        {date('test_on', 'First test')}
        {date('exam_on', 'Exams begin')}
        {date('ends_on', 'Last day')}
        <label className="field"><span>School days</span><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} /></label>
      </div>
      <p className="note" style={{ textAlign: 'left', marginTop: -8, marginBottom: 12 }}>The credit score rewards families who pay in full before resumption, then before the first test, before the exams.</p>
      <button className="btn btn-soft" onClick={() => onSave({ school_days: days === '' ? null : Number(days), ...Object.fromEntries(Object.entries(dates).map(([k, v]) => [k, v || null])) })}>Save</button>
    </div>
  );
}

function StaffSheet({ person, notify, onClose, onSaved }) {
  const [roles, setRoles] = useState(new Set(person.roles || []));
  const [admin, setAdmin] = useState(person.role === 'admin');
  const toggle = (r) => { const n = new Set(roles); n.has(r) ? n.delete(r) : n.add(r); setRoles(n); };
  async function save() {
    if (admin !== (person.role === 'admin') && !window.confirm(admin ? `Make ${person.full_name} a general administrator? They will see every class, photos, subject lists and letters (not finance or parent messages).` : `Remove administrator rights from ${person.full_name}?`)) return;
    const { error } = await supabase.from('profiles').update({ roles: [...roles], role: admin ? 'admin' : 'teacher' }).eq('id', person.id);
    if (error) return notify(error.message);
    notify('Saved ✓');
    onSaved();
  }
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head"><h3>{person.full_name || 'Staff member'}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="hello">Classes and subjects are set under Teachers. Extra duties:</p>
        {Object.entries(DUTIES).map(([k, label]) => (
          <label key={k} className="check">
            <input type="checkbox" checked={(admin && k !== 'finance') || roles.has(k)} disabled={admin && k !== 'finance'} onChange={() => toggle(k)} />
            <span><b>{label}</b><br /><small style={{ color: 'var(--muted)' }}>{DUTY_HELP[k]}</small></span>
          </label>
        ))}
        <label className="check">
          <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
          <span><b>General administrator</b><br /><small style={{ color: 'var(--muted)' }}>Every class page, photos, subject lists, letters &amp; documents. Not finance or parent messages (tick Financial administrator for those)</small></span>
        </label>
        <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={save}>Save</button>
      </div>
    </div>
  );
}

/**
 * One teacher: their name and phone (a super admin can change them; the name prints on result
 * sheets as written, in capitals), a login for an account made without one, and everything they
 * teach, set in one go (approved straight away).
 */
function TeacherSheet({ person, rows, classes, subjects, notify, canEdit, onClose, onSaved }) {
  const [picked, setPicked] = useState(() => new Set(rows.map(keyOf)));
  const [name, setName] = useState(person.full_name || '');
  const [phone, setPhone] = useState(person.phone || '');
  const [login, setLogin] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const pending = rows.filter((r) => !r.approved).length;
  const first = (person.full_name || '').split(' ').find((w) => !/^(MR|MRS|MISS|MS|DR)\.?$/i.test(w)) || '';
  async function save() {
    if (canEdit && name.trim().length < 3) return notify("Type the teacher's name.");
    setBusy(true);
    if (canEdit && (name.trim() !== (person.full_name || '') || phone.trim() !== (person.phone || ''))) {
      const { error } = await supabase.from('profiles').update({ full_name: name.trim().replace(/\s+/g, ' '), phone: phone.trim() || null }).eq('id', person.id);
      if (error) { setBusy(false); return notify(error.message); }
    }
    const items = [...normalise(picked, classes)].map(parseKey);
    const { error } = await supabase.rpc('admin_set_assignments', { p_teacher: person.id, p_items: items });
    setBusy(false);
    if (error) return notify(error.message);
    notify('Saved ✓');
    onSaved();
  }
  async function giveLogin() {
    setBusy(true);
    const r = await supabase.functions.invoke('staff', { body: { action: 'set_login', person_id: person.id, email: login.email, password: login.password } });
    setBusy(false);
    const err = await functionError(r);
    if (err) return notify(err);
    notify(login.password ? 'Login added ✓ Give them the email and temporary password.' : 'Login added ✓ They set a password with “Forgot password” on the sign-in page.');
    onSaved();
  }
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head sticky"><h3>{person.full_name || 'Teacher'}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        {canEdit && (
          <>
            <label className="field"><span>Name, as it prints on result sheets (e.g. MRS. JOY OKAFOR)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} style={{ textTransform: 'uppercase' }} /></label>
            <label className="field"><span>Phone</span><input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
            <p className="note">A class teacher's name prints as TEACHER on the class's result sheets (two class teachers print as “A / B”).</p>
          </>
        )}
        {canEdit && person.can_sign_in === false && (
          <details className="chips-box">
            <summary>No login yet — give {first ? titleWord(first) : 'them'} a login</summary>
            <label className="field"><span>Their email</span><input type="email" value={login.email} onChange={(e) => setLogin({ ...login, email: e.target.value })} /></label>
            <label className="field"><span>Temporary password (optional, at least 8 characters)</span><input value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} autoComplete="off" /></label>
            <p className="note">Without a password, they use “Forgot password” on the sign-in page with this email.</p>
            <button className="btn btn-soft" disabled={busy || !login.email.trim()} onClick={giveLogin}>Give a login</button>
          </details>
        )}
        <p className="hello">Tick what {first ? titleWord(first) : 'they'} teach{first ? 'es' : ''}. Untick to take a class or subject away.{pending ? ` Saving also approves the ${pending} waiting.` : ''}</p>
        <TeachPicker classes={classes} subjects={subjects} value={picked} onChange={setPicked} />
        <button className="btn btn-primary fab-in-sheet" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}
const titleWord = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/** A new teacher, added by a super admin: with an email they can sign in; without one, their name is ready for classes and results. */
function AddTeacherSheet({ notify, onClose, onAdded }) {
  const [f, setF] = useState({ full_name: '', phone: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function add() {
    if (f.full_name.trim().length < 3) return notify("Type the teacher's name.");
    setBusy(true);
    const r = await supabase.functions.invoke('staff', { body: { action: 'create', ...f } });
    setBusy(false);
    const err = await functionError(r);
    if (err) return notify(err);
    notify(!f.email.trim() ? 'Teacher added ✓ (no login yet). Now tick what they teach.'
      : f.password ? 'Teacher added ✓ Give them the email and temporary password. Now tick what they teach.'
        : 'Teacher added ✓ They set a password with “Forgot password” on the sign-in page. Now tick what they teach.');
    onAdded(r.data.id);
  }
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head"><h3>Add a teacher</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <label className="field"><span>Name, as it prints on result sheets (e.g. MRS. JOY OKAFOR)</span>
          <input value={f.full_name} onChange={set('full_name')} style={{ textTransform: 'uppercase' }} autoFocus /></label>
        <label className="field"><span>Phone (optional)</span><input inputMode="tel" value={f.phone} onChange={set('phone')} /></label>
        <label className="field"><span>Email, so they can sign in (optional)</span><input type="email" value={f.email} onChange={set('email')} /></label>
        {f.email.trim() && (
          <label className="field"><span>Temporary password (optional, at least 8 characters)</span><input value={f.password} onChange={set('password')} autoComplete="off" /></label>
        )}
        <p className="note">{f.email.trim()
          ? (f.password ? 'They sign in with this email and password, then change the password under Profile.' : 'They sign in by tapping “Forgot password” on the sign-in page and setting their own password.')
          : 'Without an email they cannot sign in yet, but their name can be given classes and prints on result sheets. Give them a login later.'}</p>
        <button className="btn btn-primary" disabled={busy} onClick={add}>{busy ? 'Adding…' : 'Add teacher'}</button>
      </div>
    </div>
  );
}

/** One class at a time: who is class teacher and who teaches each subject. Changing a name moves it. */
function ByClass({ classes, subjects, links, people, nameOf, notify, onChanged }) {
  const [classId, setClassId] = useState(classes[0]?.id);
  const [busy, setBusy] = useState('');
  const cls = classes.find((c) => c.id === classId);
  const lead = leadTitle(cls);
  const lines = [{ id: null, name: lead }, ...subjects.filter((s) => s.class_id === classId)];

  async function assign(subjectId, teacherId) {
    const label = subjectId ? subjects.find((s) => s.id === subjectId)?.name : lead.toLowerCase();
    const current = holders(links, classId, subjectId);
    if (current.length && !window.confirm(teacherId
      ? `Give ${cls.name} ${label} to ${nameOf(teacherId)}? ${current.map(nameOf).join(', ')} will no longer have it.`
      : `Remove ${current.map(nameOf).join(', ')} from ${cls.name} ${label}?`)) return;
    setBusy(subjectId || 'class');
    const { error } = await supabase.rpc('admin_set_teacher', { p_class: classId, p_subject: subjectId, p_teacher: teacherId || null });
    setBusy('');
    if (error) return notify(error.message);
    notify('Saved ✓');
    onChanged();
  }

  return (
    <>
      <label className="field"><span>Class</span>
        <select value={classId} onChange={(e) => setClassId(e.target.value)}>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <div className="card pad">
        {lines.map((l) => {
          const who = holders(links, classId, l.id);
          const value = who.length === 1 ? who[0] : who.length ? 'several' : '';
          return (
            <label key={l.id || 'class'} className="field assign">
              <span>{l.id ? l.name : <b>{lead}</b>}</span>
              <select value={value} disabled={busy === (l.id || 'class')} onChange={(e) => assign(l.id, e.target.value)}>
                <option value="">{l.id ? '— nobody yet —' : `— no ${lead.toLowerCase()} —`}</option>
                {who.length > 1 && <option value="several" disabled>{who.map(nameOf).join(', ')}</option>}
                {people.map((p) => <option key={p.id} value={p.id}>{p.full_name || '(no name)'}</option>)}
              </select>
            </label>
          );
        })}
      </div>
      <p className="note">{isSecondary(cls)
        ? 'The form teacher cross-checks the class list, parents and scores and writes the comments. Give each subject to the teacher who teaches it (the form teacher can hold subjects too).'
        : 'The class teacher already covers every subject; a subject teacher is only needed when someone else teaches it.'}</p>
    </>
  );
}
