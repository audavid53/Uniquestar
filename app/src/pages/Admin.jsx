import React, { useCallback, useEffect, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { functionError } from '../lib/functionError.js';

export const DUTIES = {
  finance: 'Financial administrator',
  digital: 'Digital administrator',
  head_nursery: 'Head of Nursery',
  head_primary: 'Head of Primary',
  head_secondary: 'Head of Secondary',
};
const DUTY_HELP = {
  finance: 'School fees for every family',
  digital: "Children's photos in every class",
  head_nursery: 'Subject lists for Crèche to Transition',
  head_primary: 'Subject lists for Primary 1 to 6',
  head_secondary: 'Subject lists for JSS and SS',
};

export default function Admin({ ctx }) {
  const { notify, session, terms, subjects, reload } = ctx;
  const [links, setLinks] = useState(null);
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState('');
  const [section, setSection] = useState('requests');
  const [staff, setStaff] = useState(null);

  const load = useCallback(async () => {
    const [l, p] = await Promise.all([
      supabase.from('teacher_classes').select('teacher_id, class_id, approved, subject_ids, requested_at, teacher:profiles!teacher_id(full_name, phone), class:classes(name, sort_order)').order('requested_at', { ascending: false }),
      supabase.from('profiles').select('*').order('full_name'),
    ]);
    if (l.error || p.error) return notify((l.error || p.error).message);
    setLinks(l.data); setPeople(p.data);
  }, [notify]);
  useEffect(() => { load(); }, [load]);

  const what = (l) => (l.subject_ids
    ? l.subject_ids.map((id) => subjects.find((s) => s.id === id)?.name).filter(Boolean).join(', ')
    : 'Class teacher');

  async function decide(l, ok) {
    const q = supabase.from('teacher_classes');
    const { error } = ok
      ? await q.update({ approved: true, approved_by: session.user.id }).match({ teacher_id: l.teacher_id, class_id: l.class_id })
      : await q.delete().match({ teacher_id: l.teacher_id, class_id: l.class_id });
    if (error) return notify(error.message);
    notify(ok ? 'Approved ✓' : 'Removed');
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
  const approved = links.filter((l) => l.approved);

  return (
    <>
      <div className="pills">
        {[['requests', `Requests (${waiting.length})`], ['staff', 'Staff'], ['terms', 'Terms'], ['photos', 'Photos']].map(([k, l]) => (
          <button key={k} className={`pill ${section === k ? 'on' : ''}`} onClick={() => setSection(k)}>{l}</button>
        ))}
      </div>

      {section === 'requests' && (
        <>
          <div className="card">
            {waiting.length === 0 && <div className="empty">No one is waiting. New teachers appear here after they create an account and add their classes.</div>}
            {waiting.map((l) => (
              <div key={l.teacher_id + l.class_id} className="row" style={{ cursor: 'default', flexWrap: 'wrap' }}>
                <div className="main">
                  <div className="name">{l.teacher?.full_name || 'Teacher'} · {l.class?.name}</div>
                  <div className="sub">{what(l)}{l.teacher?.phone ? ` · ${l.teacher.phone}` : ''}</div>
                </div>
                <button className="btn btn-primary" style={{ width: 'auto', padding: '10px 18px' }} onClick={() => decide(l, true)}>Approve</button>
                <button className="link danger" onClick={() => decide(l, false)}>Decline</button>
              </div>
            ))}
          </div>
          {approved.length > 0 && <div className="section-title">Approved</div>}
          <div className="card">
            {approved.sort((a, b) => (a.class?.sort_order ?? 0) - (b.class?.sort_order ?? 0)).map((l) => (
              <div key={l.teacher_id + l.class_id} className="row" style={{ cursor: 'default' }}>
                <div className="main"><div className="name">{l.class?.name} · {l.teacher?.full_name}</div><div className="sub">{what(l)}</div></div>
                <button className="link danger" onClick={() => window.confirm('Remove this teacher from the class?') && decide(l, false)}>Remove</button>
              </div>
            ))}
          </div>
        </>
      )}

      {section === 'staff' && (
        <>
          <p className="hello">Tap a person to give them extra duties.</p>
          <div className="card">
            {people.map((p) => (
              <div key={p.id} className="row" onClick={() => p.id !== session.user.id && setStaff(p)}>
                <div className="main">
                  <div className="name">{p.full_name || '(no name)'}</div>
                  <div className="sub">{p.role === 'admin' ? 'Administrator (everything)' : [...(p.roles || []).map((r) => DUTIES[r]), 'Teacher'].join(' · ')}</div>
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
  const [ends, setEnds] = useState(t.ends_on ?? '');
  return (
    <div className="card pad">
      <div className="score-top"><span className="name">{t.name} {t.session}</span>
        {t.is_current ? <span className="tag ok">Current term</span> : <button className="link" onClick={() => onSave({ is_current: true })}>Make current</button>}</div>
      <div className="two">
        <label className="field"><span>School days</span><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} /></label>
        <label className="field"><span>Last day</span><input type="date" value={ends} onChange={(e) => setEnds(e.target.value)} /></label>
      </div>
      <button className="btn btn-soft" onClick={() => onSave({ school_days: days === '' ? null : Number(days), ends_on: ends || null })}>Save</button>
    </div>
  );
}

function StaffSheet({ person, notify, onClose, onSaved }) {
  const [roles, setRoles] = useState(new Set(person.roles || []));
  const [admin, setAdmin] = useState(person.role === 'admin');
  const toggle = (r) => { const n = new Set(roles); n.has(r) ? n.delete(r) : n.add(r); setRoles(n); };
  async function save() {
    if (admin !== (person.role === 'admin') && !window.confirm(admin ? `Make ${person.full_name} an administrator? They will see and change everything.` : `Remove administrator rights from ${person.full_name}?`)) return;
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
        <p className="hello">Teaching classes are set under Requests. Extra duties:</p>
        {Object.entries(DUTIES).map(([k, label]) => (
          <label key={k} className="check">
            <input type="checkbox" checked={admin || roles.has(k)} disabled={admin} onChange={() => toggle(k)} />
            <span><b>{label}</b><br /><small style={{ color: 'var(--muted)' }}>{DUTY_HELP[k]}</small></span>
          </label>
        ))}
        <label className="check">
          <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
          <span><b>Administrator</b><br /><small style={{ color: 'var(--muted)' }}>Everything, including approving teachers</small></span>
        </label>
        <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={save}>Save</button>
      </div>
    </div>
  );
}
