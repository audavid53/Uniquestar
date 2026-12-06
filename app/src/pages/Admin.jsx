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

  const load = useCallback(async () => {
    const [l, p] = await Promise.all([
      supabase.from('teacher_assignments').select('id, teacher_id, class_id, subject_id, approved, requested_at').order('requested_at'),
      supabase.from('profiles').select('*').order('full_name'),
    ]);
    if (l.error || p.error) return notify((l.error || p.error).message);
    // staff who left stay under Families & staff, not here
    setLinks(l.data); setPeople(p.data.filter((x) => !x.left_on));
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
          <p className="hello">Tap a teacher to set every class and subject they teach. Changes apply straight away.</p>
          <div className="card">
            {people.map((p) => {
              const rows = links.filter((l) => l.teacher_id === p.id && l.approved);
              return (
                <div key={p.id} className="row" onClick={() => setTeacher(p)}>
                  <div className="main">
                    <div className="name">{p.full_name || '(no name)'}</div>
                    <div className="sub">{summary(rows, classes, subjects) || (p.role === 'admin' ? 'Administrator' : 'Not teaching anything yet')}</div>
                  </div>
                  <span className="chev">›</span>
                </div>
              );
            })}
          </div>
        </>
      )}
      {teacher && <TeacherSheet person={teacher} rows={links.filter((l) => l.teacher_id === teacher.id)} classes={classes} subjects={subjects} notify={notify}
        onClose={() => setTeacher(null)} onSaved={() => { setTeacher(null); load(); }} />}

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

/** Everything one teacher teaches, set by the admin in one go (approved straight away). */
function TeacherSheet({ person, rows, classes, subjects, notify, onClose, onSaved }) {
  const [picked, setPicked] = useState(() => new Set(rows.map(keyOf)));
  const [busy, setBusy] = useState(false);
  const pending = rows.filter((r) => !r.approved).length;
  async function save() {
    setBusy(true);
    const items = [...normalise(picked, classes)].map(parseKey);
    const { error } = await supabase.rpc('admin_set_assignments', { p_teacher: person.id, p_items: items });
    setBusy(false);
    if (error) return notify(error.message);
    notify('Saved ✓');
    onSaved();
  }
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head sticky"><h3>{person.full_name || 'Teacher'}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="hello">Tick what {person.full_name?.split(' ')[0] || 'they'} teach{person.full_name ? 'es' : ''}. Untick to take a class or subject away.{pending ? ` Saving also approves the ${pending} waiting.` : ''}</p>
        <TeachPicker classes={classes} subjects={subjects} value={picked} onChange={setPicked} />
        <button className="btn btn-primary fab-in-sheet" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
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
