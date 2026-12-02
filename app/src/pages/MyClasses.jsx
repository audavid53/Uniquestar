import React, { useState } from 'react';
import { supabase } from '../supabase.js';

/** Teacher says which classes they teach: whole class (class teacher) or some subjects. */
export default function MyClasses({ ctx, waiting }) {
  const { profile, classes, subjects, links, notify, reload } = ctx;
  const [adding, setAdding] = useState(null); // existing link or {} for new
  const name = (id) => classes.find((c) => c.id === id)?.name || '';
  const subjectNames = (ids) => ids.map((id) => subjects.find((s) => s.id === id)?.name).filter(Boolean);

  return (
    <>
      {waiting && (
        <p className="hello">
          Welcome{profile?.full_name ? <>, <b>{profile.full_name}</b></> : ''}! Tell us what you teach.
          The school admin will approve it, then your classes will appear here.
        </p>
      )}
      <div className="card">
        {links.length === 0 && <div className="empty">You have not added any class yet.</div>}
        {links.map((l) => (
          <div key={l.class_id} className="row" onClick={() => !l.approved && setAdding(l)}>
            <span className={`dot ${l.approved ? 'ok' : 'warn'}`} />
            <div className="main">
              <div className="name">{name(l.class_id)}</div>
              <div className="sub">{l.subject_ids ? subjectNames(l.subject_ids).join(', ') : 'Class teacher (all subjects)'}</div>
            </div>
            <span className={`tag ${l.approved ? 'ok' : 'warn'}`}>{l.approved ? 'Approved' : 'Waiting'}</span>
          </div>
        ))}
      </div>
      {waiting && links.length > 0 && <button className="btn btn-soft" onClick={reload}>Check if approved</button>}
      <button className={waiting ? 'btn btn-primary' : 'btn btn-primary fab'} style={waiting ? { marginTop: 12 } : undefined} onClick={() => setAdding({})}>
        + Add a class I teach
      </button>
      {adding && (
        <AddClass ctx={ctx} link={adding.class_id ? adding : null} taken={links.map((l) => l.class_id)}
          onClose={() => setAdding(null)} onDone={() => { setAdding(null); notify('Sent to the admin for approval.'); reload(); }} />
      )}
    </>
  );
}

function AddClass({ ctx, link, taken, onClose, onDone }) {
  const { profile, classes, subjects, notify } = ctx;
  const [classId, setClassId] = useState(link?.class_id || '');
  const [whole, setWhole] = useState(link ? !link.subject_ids : true);
  const [picked, setPicked] = useState(new Set(link?.subject_ids || []));
  const [busy, setBusy] = useState(false);
  const classSubjects = subjects.filter((s) => s.class_id === classId);

  function toggle(id) {
    const next = new Set(picked);
    next.has(id) ? next.delete(id) : next.add(id);
    setPicked(next);
  }
  async function save() {
    if (!classId) return notify('Choose a class.');
    if (!whole && picked.size === 0) return notify('Tick at least one subject.');
    setBusy(true);
    const row = { teacher_id: profile.id, class_id: classId, subject_ids: whole ? null : [...picked] };
    const { error } = link
      ? await supabase.from('teacher_classes').update({ subject_ids: row.subject_ids }).match({ teacher_id: profile.id, class_id: classId })
      : await supabase.from('teacher_classes').insert(row);
    setBusy(false);
    if (error) return notify(error.message);
    onDone();
  }
  async function remove() {
    const { error } = await supabase.from('teacher_classes').delete().match({ teacher_id: profile.id, class_id: classId });
    if (error) return notify(error.message);
    onDone();
  }

  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head"><h3>{link ? 'Change request' : 'Add a class'}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <label className="field"><span>Which class?</span>
          <select value={classId} disabled={!!link} onChange={(e) => { setClassId(e.target.value); setPicked(new Set()); }}>
            <option value="">Choose…</option>
            {classes.filter((c) => c.id === classId || !taken.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        {classId && (
          <>
            <div className="field"><span>What do you teach there?</span>
              <div className="choice">
                <button className={whole ? 'on' : ''} onClick={() => setWhole(true)}>I'm the class teacher</button>
                <button className={!whole ? 'on' : ''} onClick={() => setWhole(false)}>Only some subjects</button>
              </div>
            </div>
            {whole
              ? <p className="note" style={{ textAlign: 'left', marginTop: 0 }}>You'll look after the children, parents, photos, all scores and the result sheets.</p>
              : classSubjects.map((s) => (
                <label key={s.id} className="check">
                  <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />{s.name}
                </label>
              ))}
          </>
        )}
        <button className="btn btn-primary" style={{ marginTop: 16 }} disabled={busy} onClick={save}>{link ? 'Save' : 'Send for approval'}</button>
        {link && <p className="note"><button className="link danger" onClick={remove}>Cancel this request</button></p>}
      </div>
    </div>
  );
}
