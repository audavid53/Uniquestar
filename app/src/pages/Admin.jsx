import React, { useCallback, useEffect, useState } from 'react';
import { supabase, fullName } from '../supabase.js';

export default function Admin({ ctx }) {
  const { notify, session, terms, reload } = ctx;
  const [links, setLinks] = useState([]);
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const [l, p] = await Promise.all([
      supabase.from('teacher_classes').select('teacher_id, class_id, approved, requested_at, teacher:profiles!teacher_id(full_name, phone), class:classes(name)').order('requested_at', { ascending: false }),
      supabase.from('profiles').select('*').order('created_at'),
    ]);
    if (l.error || p.error) return notify((l.error || p.error).message);
    setLinks(l.data); setPeople(p.data);
  }, [notify]);
  useEffect(() => { load(); }, [load]);

  async function approve(l, ok) {
    const q = supabase.from('teacher_classes');
    const { error } = ok
      ? await q.update({ approved: true, approved_by: session.user.id }).match({ teacher_id: l.teacher_id, class_id: l.class_id })
      : await q.delete().match({ teacher_id: l.teacher_id, class_id: l.class_id });
    if (error) return notify(error.message);
    notify(ok ? 'Approved.' : 'Removed.');
    load();
  }
  async function setRole(p, role) {
    const { error } = await supabase.from('profiles').update({ role }).eq('id', p.id);
    if (error) return notify(error.message);
    load();
  }
  async function saveTerm(t, patch) {
    if (patch.is_current) await supabase.from('terms').update({ is_current: false }).neq('id', t.id);
    const { error } = await supabase.from('terms').update(patch).eq('id', t.id);
    if (error) return notify(error.message);
    notify('Term saved.');
    reload();
  }
  async function importAllPhotos() {
    const { data, error } = await supabase.from('students').select('id, surname, first_name, other_names')
      .not('drive_file_id', 'is', null).is('photo_path', null);
    if (error) return notify(error.message);
    let ok = 0; const failed = [];
    for (const [i, s] of data.entries()) {
      setBusy(`Importing ${i + 1} of ${data.length}…`);
      const r = await supabase.functions.invoke('import-drive-photo', { body: { student_id: s.id } });
      if (r.error || r.data?.error) failed.push(`${fullName(s)}: ${r.data?.error || r.error.message}`); else ok += 1;
    }
    setBusy('');
    notify(data.length ? `Imported ${ok} of ${data.length}.${failed.length ? ' ' + failed[0] : ''}` : 'All Drive photos already imported.');
  }

  const pending = links.filter((l) => !l.approved);
  return (
    <>
      <div className="card">
        <h3>Class requests {pending.length > 0 && <span className="chip warn">{pending.length} waiting</span>}</h3>
        {links.length === 0 && <div className="muted">No teachers have registered yet.</div>}
        {links.map((l) => (
          <div key={l.teacher_id + l.class_id} className="list-item" style={{ cursor: 'default' }}>
            <div className="main">
              <div className="title">{l.teacher?.full_name || 'Teacher'} → {l.class?.name}</div>
              <div className="meta">{l.teacher?.phone || ''} · {new Date(l.requested_at).toLocaleDateString()}</div>
            </div>
            {l.approved
              ? <><span className="chip ok">Approved</span><button className="linkish" onClick={() => approve(l, false)}>Remove</button></>
              : <><button className="btn btn-primary btn-small" onClick={() => approve(l, true)}>Approve</button>
                <button className="linkish" onClick={() => approve(l, false)}>Reject</button></>}
          </div>
        ))}
      </div>

      <div className="card">
        <h3>Staff</h3>
        {people.map((p) => (
          <div key={p.id} className="list-item" style={{ cursor: 'default' }}>
            <div className="main"><div className="title">{p.full_name || '(no name)'}</div><div className="meta">{p.phone || ''}</div></div>
            <span className={`chip ${p.role === 'admin' ? 'ok' : ''}`}>{p.role}</span>
            {p.id !== session.user.id && (p.role === 'admin'
              ? <button className="linkish" onClick={() => setRole(p, 'teacher')}>Make teacher</button>
              : <button className="linkish" onClick={() => setRole(p, 'admin')}>Make admin</button>)}
          </div>
        ))}
      </div>

      <div className="card">
        <h3>Terms</h3>
        {terms.map((t) => <TermRow key={t.id} t={t} onSave={(patch) => saveTerm(t, patch)} />)}
      </div>

      <div className="card">
        <h3>Photos</h3>
        <p className="muted">Imports every matched Drive photo for all classes and crops it to passport size.
          The Drive photo folders must be shared as “Anyone with the link – Viewer” while this runs; un-share afterwards.</p>
        <button className="btn btn-ghost btn-small" onClick={importAllPhotos} disabled={!!busy}>Import all Drive photos</button>
        {busy && <span className="muted"> {busy}</span>}
      </div>
    </>
  );
}

function TermRow({ t, onSave }) {
  const [v, setV] = useState({ school_days: t.school_days ?? '', starts_on: t.starts_on ?? '', ends_on: t.ends_on ?? '' });
  return (
    <div style={{ borderBottom: '1px solid #eef0f4', padding: '8px 0' }}>
      <div className="toolbar" style={{ marginBottom: 4 }}>
        <b style={{ flex: 1 }}>{t.name} {t.session}</b>
        {t.is_current ? <span className="chip ok">Current</span> : <button className="linkish" onClick={() => onSave({ is_current: true })}>Make current</button>}
      </div>
      <div className="grid2">
        <label className="field"><span>School days</span><input inputMode="numeric" value={v.school_days} onChange={(e) => setV({ ...v, school_days: e.target.value.replace(/\D/g, '') })} /></label>
        <label className="field"><span>Ends on (for age)</span><input type="date" value={v.ends_on} onChange={(e) => setV({ ...v, ends_on: e.target.value })} /></label>
      </div>
      <button className="btn btn-ghost btn-small" onClick={() => onSave({ school_days: v.school_days === '' ? null : Number(v.school_days), ends_on: v.ends_on || null })}>Save</button>
    </div>
  );
}
