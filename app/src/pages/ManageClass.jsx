import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, fullName, signedUrls, waLink } from '../supabase.js';
import { loadBitmap, nameKey, normaliseOriginal, passportBox, renderCrop } from '../lib/photo.js';
import PhotoCropper from '../components/PhotoCropper.jsx';

export async function savePhoto(studentId, originalBlob, bitmap, box) {
  const base = `students/${studentId}`;
  const passport = await renderCrop(bitmap, box);
  const original = originalBlob ? await normaliseOriginal(bitmap) : null;
  const store = supabase.storage.from('photos');
  if (original) {
    const r = await store.upload(`${base}/original.jpg`, original, { upsert: true, contentType: 'image/jpeg' });
    if (r.error) throw r.error;
  }
  const r2 = await store.upload(`${base}/passport.jpg`, passport, { upsert: true, contentType: 'image/jpeg' });
  if (r2.error) throw r2.error;
  const patch = { photo_path: `${base}/passport.jpg` };
  if (original) patch.photo_original_path = `${base}/original.jpg`;
  const { error } = await supabase.from('students').update(patch).eq('id', studentId);
  if (error) throw error;
}

export default function ManageClass({ ctx }) {
  const { cls, notify } = ctx;
  const [students, setStudents] = useState(null);
  const [urls, setUrls] = useState({});
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState('');
  const fileInput = useRef(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('students')
      .select('*, family:families(*)').eq('class_id', cls.id).eq('active', true)
      .order('surname').order('first_name');
    if (error) return notify(error.message);
    setStudents(data);
    setUrls(await signedUrls(data.map((s) => s.photo_path)));
  }, [cls.id, notify]);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (students || []).filter((s) => {
    if (filter === 'review' && s.reviewed) return false;
    if (filter === 'done' && !s.reviewed) return false;
    if (filter === 'nophoto' && s.photo_path) return false;
    const hay = `${fullName(s)} ${s.family?.surname || ''}`.toLowerCase();
    return !q || hay.includes(q.toLowerCase());
  }), [students, filter, q]);

  async function importFromDrive() {
    const todo = students.filter((s) => s.drive_file_id && !s.photo_path);
    if (!todo.length) return notify('No Drive photos waiting to import.');
    let ok = 0; const failed = [];
    for (const [i, s] of todo.entries()) {
      setBusy(`Importing ${i + 1} of ${todo.length}…`);
      const { data, error } = await supabase.functions.invoke('import-drive-photo', { body: { student_id: s.id } });
      if (error || data?.error) failed.push(`${fullName(s)}: ${data?.error || error.message}`); else ok += 1;
    }
    setBusy('');
    notify(`Imported ${ok} photo(s).${failed.length ? ` ${failed.length} failed - ${failed[0]}` : ''}`);
    load();
  }

  async function bulkUpload(files) {
    const index = new Map();
    for (const s of students) {
      if (s.drive_file_name) index.set(nameKey(s.drive_file_name), s);
      if (s.first_name) {
        index.set(nameKey(fullName(s)), s);
        index.set(nameKey(`${s.first_name} ${s.surname}`), s);
      }
    }
    let ok = 0; const missed = [];
    for (const [i, file] of [...files].entries()) {
      setBusy(`Uploading ${i + 1} of ${files.length}…`);
      const s = index.get(nameKey(file.name));
      if (!s) { missed.push(file.name); continue; }
      try {
        const bmp = await loadBitmap(file);
        await savePhoto(s.id, file, bmp, passportBox(bmp.width, bmp.height));
        ok += 1;
      } catch (e) { missed.push(`${file.name} (${e.message})`); }
    }
    setBusy('');
    notify(`Saved ${ok} photo(s).${missed.length ? ` Not matched: ${missed.slice(0, 3).join(', ')}${missed.length > 3 ? '…' : ''}` : ''}`);
    load();
  }

  if (!students) return <div className="loading">Loading class…</div>;
  const reviewed = students.filter((s) => s.reviewed).length;
  const waiting = students.filter((s) => s.drive_file_id && !s.photo_path).length;

  return (
    <>
      <div className="stats">
        <div className="stat"><div className="k">Children</div><div className="v">{students.length}</div></div>
        <div className="stat"><div className="k">Reviewed</div><div className="v">{reviewed}/{students.length}</div>
          <div className="bar"><i style={{ width: `${students.length ? (100 * reviewed) / students.length : 0}%` }} /></div></div>
        <div className="stat"><div className="k">With photo</div><div className="v">{students.filter((s) => s.photo_path).length}</div></div>
      </div>

      <div className="toolbar">
        <input type="search" placeholder="Search child or parent" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter">
          <option value="all">All children</option>
          <option value="review">Needs review</option>
          <option value="done">Reviewed</option>
          <option value="nophoto">No photo</option>
        </select>
      </div>
      <div className="toolbar">
        <button className="btn btn-primary btn-small" onClick={() => setEditing({ new: true })}>+ Add child</button>
        <button className="btn btn-ghost btn-small" onClick={() => fileInput.current.click()} disabled={!!busy}>Upload photos</button>
        {waiting > 0 && <button className="btn btn-ghost btn-small" onClick={importFromDrive} disabled={!!busy}>Import {waiting} Drive photo(s)</button>}
        {busy && <span className="muted">{busy}</span>}
        <input ref={fileInput} type="file" accept="image/*" multiple hidden
          onChange={(e) => { bulkUpload(e.target.files); e.target.value = ''; }} />
      </div>

      <div className="card">
        {shown.length === 0 && <div className="empty">No children match.</div>}
        {shown.map((s) => (
          <div key={s.id} className="list-item" onClick={() => setEditing(s)}>
            <div className="thumb" style={urls[s.photo_path] ? { backgroundImage: `url(${urls[s.photo_path]})` } : {}}>
              {!urls[s.photo_path] && '👤'}
            </div>
            <div className="main">
              <div className="title">{s.first_name ? fullName(s) : <i>{s.surname} — name needed</i>}</div>
              <div className="meta">
                {s.sex || 'Sex ?'} · {s.date_of_birth || 'DOB ?'} · Parent: {s.family?.surname || '—'}
              </div>
            </div>
            {s.reviewed ? <span className="chip ok">Reviewed</span> : <span className="chip warn">Review</span>}
          </div>
        ))}
      </div>

      {editing && (
        <StudentEditor ctx={ctx} student={editing.new ? null : editing} photoUrl={urls[editing.photo_path]}
          families={[...new Map(students.filter((s) => s.family).map((s) => [s.family.id, s.family])).values()]}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
    </>
  );
}

function StudentEditor({ ctx, student, photoUrl, families, onClose, onSaved }) {
  const { cls, notify, session } = ctx;
  const fam = student?.family || null;
  const [s, setS] = useState({
    surname: student?.surname || '', first_name: student?.first_name || '', other_names: student?.other_names || '',
    sex: student?.sex || '', date_of_birth: student?.date_of_birth || '', reg_no: student?.reg_no || '',
  });
  const [f, setF] = useState({
    surname: fam?.surname || '', father_name: fam?.father_name || '', mother_name: fam?.mother_name || '',
    father_phone: fam?.father_phone || '', mother_phone: fam?.mother_phone || '',
    email: fam?.email || '', address: fam?.address || '',
  });
  const [familyChoice, setFamilyChoice] = useState(fam?.id || 'new');
  const [photo, setPhoto] = useState(null); // { bitmap, file, box }
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  const ss = (k) => (e) => setS({ ...s, [k]: e.target.value });
  const ff = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function pickFile(file) {
    if (!file) return;
    setPhoto({ bitmap: await loadBitmap(file), file, box: null });
  }
  async function recrop() {
    if (!student?.photo_original_path) return;
    const { data, error } = await supabase.storage.from('photos').download(student.photo_original_path);
    if (error) return notify(error.message);
    setPhoto({ bitmap: await loadBitmap(data), file: null, box: null });
  }

  async function save(markReviewed) {
    if (!s.surname.trim() || !s.first_name.trim()) return notify('Surname and first name are required.');
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const review = markReviewed ? { reviewed: true, reviewed_by: session.user.id, reviewed_at: now } : {};
      let familyId = familyChoice === 'new' ? null : familyChoice;
      if (familyChoice === 'new' && f.surname.trim()) {
        familyId = crypto.randomUUID();
        const { error } = await supabase.from('families').insert({ id: familyId, ...clean(f), ...review });
        if (error) throw error;
      } else if (familyId && fam && familyId === fam.id) {
        const { error } = await supabase.from('families').update({ ...clean(f), ...review }).eq('id', familyId);
        if (error) throw error;
      }
      const row = { ...clean(s), family_id: familyId, class_id: cls.id, ...review };
      let id = student?.id;
      if (id) {
        const { error } = await supabase.from('students').update(row).eq('id', id);
        if (error) throw error;
      } else {
        id = crypto.randomUUID();
        const { error } = await supabase.from('students').insert({ id, ...row, source_note: 'Added by teacher' });
        if (error) throw error;
      }
      if (photo?.box) await savePhoto(id, photo.file, photo.bitmap, photo.box);
      notify(markReviewed ? 'Saved and marked reviewed.' : 'Saved.');
      onSaved();
    } catch (e) {
      notify(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm('Remove this child from the class list? (Admin can restore.)')) return;
    const { error } = await supabase.from('students').update({ active: false }).eq('id', student.id);
    if (error) return notify(error.message);
    onSaved();
  }

  const reminder = `Hello, this is ${cls.name} at Unique Star International School regarding ${s.first_name || 'your child'}.`;
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label="Child details">
        <div className="sheet-head">
          <h3>{student ? 'Review child' : 'Add child'}</h3>
          <button className="close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {student?.source_note && !student.reviewed && <p className="muted">ℹ️ {student.source_note}</p>}

        {photo ? (
          <PhotoCropper bitmap={photo.bitmap} onChange={(box) => (photo.box = box)} />
        ) : (
          <div className="thumb lg" style={{ margin: '0 auto 10px', ...(photoUrl ? { backgroundImage: `url(${photoUrl})` } : {}) }}>
            {!photoUrl && '👤'}
          </div>
        )}
        <div className="toolbar" style={{ justifyContent: 'center' }}>
          <button className="btn btn-ghost btn-small" onClick={() => fileRef.current.click()}>{photoUrl ? 'Replace photo' : 'Add photo'}</button>
          {student?.photo_original_path && !photo && <button className="btn btn-ghost btn-small" onClick={recrop}>Adjust crop</button>}
          <input ref={fileRef} type="file" accept="image/*" capture="user" hidden onChange={(e) => pickFile(e.target.files[0])} />
        </div>

        <h3>Child</h3>
        <div className="grid2">
          <label className="field"><span>Surname</span><input value={s.surname} onChange={ss('surname')} /></label>
          <label className="field"><span>First name</span><input value={s.first_name} onChange={ss('first_name')} /></label>
          <label className="field"><span>Other names</span><input value={s.other_names} onChange={ss('other_names')} /></label>
          <label className="field"><span>Sex</span>
            <select value={s.sex} onChange={ss('sex')}><option value="">—</option><option>Male</option><option>Female</option></select></label>
          <label className="field"><span>Date of birth</span><input type="date" value={s.date_of_birth} onChange={ss('date_of_birth')} /></label>
          <label className="field"><span>Reg. no</span><input value={s.reg_no} onChange={ss('reg_no')} placeholder="USIS/…" /></label>
        </div>

        <h3>Parent / guardian</h3>
        <label className="field"><span>Family</span>
          <select value={familyChoice} onChange={(e) => {
            setFamilyChoice(e.target.value);
            const pick = families.find((x) => x.id === e.target.value);
            if (pick) setF({ surname: pick.surname || '', father_name: pick.father_name || '', mother_name: pick.mother_name || '', father_phone: pick.father_phone || '', mother_phone: pick.mother_phone || '', email: pick.email || '', address: pick.address || '' });
          }}>
            {fam && <option value={fam.id}>{fam.surname} (current)</option>}
            {families.filter((x) => x.id !== fam?.id).map((x) => <option key={x.id} value={x.id}>{x.surname}</option>)}
            <option value="new">+ New family</option>
          </select></label>
        <fieldset disabled={!(familyChoice === 'new' || familyChoice === fam?.id)} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="grid2">
            <label className="field"><span>Family surname</span><input value={f.surname} onChange={ff('surname')} /></label>
            <label className="field"><span>Email</span><input type="email" value={f.email} onChange={ff('email')} /></label>
            <label className="field"><span>Father's name</span><input value={f.father_name} onChange={ff('father_name')} /></label>
            <label className="field"><span>Father's WhatsApp</span><input type="tel" value={f.father_phone} onChange={ff('father_phone')} /></label>
            <label className="field"><span>Mother's name</span><input value={f.mother_name} onChange={ff('mother_name')} /></label>
            <label className="field"><span>Mother's WhatsApp</span><input type="tel" value={f.mother_phone} onChange={ff('mother_phone')} /></label>
          </div>
          <label className="field"><span>Address</span><input value={f.address} onChange={ff('address')} /></label>
        </fieldset>
        <div className="toolbar">
          {waLink(f.father_phone) && <a className="chip" href={waLink(f.father_phone, reminder)} target="_blank" rel="noreferrer">WhatsApp father</a>}
          {waLink(f.mother_phone) && <a className="chip" href={waLink(f.mother_phone, reminder)} target="_blank" rel="noreferrer">WhatsApp mother</a>}
        </div>

        <div className="actions">
          <button className="btn btn-ghost" disabled={saving} onClick={() => save(false)}>Save</button>
          <button className="btn btn-primary" disabled={saving} onClick={() => save(true)}>Save & mark reviewed</button>
        </div>
        {student && ctx.isAdmin && <p className="hint"><button className="linkish" onClick={remove}>Remove from class</button></p>}
      </div>
    </div>
  );
}

function clean(obj) {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === 'string' ? (v.trim() || (['surname', 'first_name', 'other_names'].includes(k) ? '' : null)) : v]));
}
