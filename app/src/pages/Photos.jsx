import React, { useEffect, useRef, useState } from 'react';
import PhotoCropper from '../components/PhotoCropper.jsx';
import { supabase, fullName, signedUrls } from '../supabase.js';
import { loadBitmap, passportBox } from '../lib/photo.js';
import { matchFiles, suggestNames } from '../lib/match.js';
import { functionError } from '../lib/functionError.js';
import { remakeFromOriginal, savePhoto } from '../lib/photoStore.js';
import { warmUp } from '../lib/background.js';

export default function Photos({ ctx }) {
  const { classes, notify } = ctx;
  const [classId, setClassId] = useState(ctx.cls?.id || classes[0]?.id);
  const cls = classes.find((c) => c.id === classId);
  const [students, setStudents] = useState(null);
  const [busy, setBusy] = useState('');
  const [blue, setBlue] = useState(true);
  const fileRef = useRef(null);
  useEffect(() => { if (blue) warmUp(); }, [blue]);

  const load = () => supabase.from('students').select('id, surname, first_name, other_names, photo_path, photo_original_path, drive_file_id, drive_file_name')
    .eq('class_id', classId).eq('active', true).order('surname').then(({ data }) => setStudents(data || []));
  useEffect(() => { setStudents(null); load(); }, [classId]); // eslint-disable-line react-hooks/exhaustive-deps

  const [review, setReview] = useState(null); // matched files waiting for a check

  function pick(files) {
    const list = [...files];
    if (!list.length) return;
    setReview(matchFiles(list, students).map((m) => ({ ...m, url: URL.createObjectURL(m.file) })));
  }

  async function saveAll(rows) {
    const todo = rows.filter((r) => r.child);
    let ok = 0; const failed = [];
    for (const [i, r] of todo.entries()) {
      setBusy(`Saving photo ${i + 1} of ${todo.length}…`);
      try {
        const bmp = await loadBitmap(r.file);
        await savePhoto(r.child.id, bmp, passportBox(bmp.width, bmp.height), { blue });
        if (r.names && r.useNames) {
          const { error } = await supabase.from('students').update(r.names).eq('id', r.child.id);
          if (error) throw error;
        }
        ok += 1;
      } catch (e) { failed.push(`${r.file.name}: ${e.message}`); }
    }
    rows.forEach((r) => URL.revokeObjectURL(r.url));
    setReview(null); setBusy('');
    notify(`${ok} photo(s) saved.${failed.length ? ` ${failed.length} could not be saved — ${failed[0]}` : ''}`);
    load();
  }

  async function fromDrive() {
    const todo = students.filter((s) => s.drive_file_id && !s.photo_path);
    let ok = 0; let firstError = '';
    for (const [i, s] of todo.entries()) {
      setBusy(`Getting photo ${i + 1} of ${todo.length}…`);
      const r = await supabase.functions.invoke('import-drive-photo', { body: { student_id: s.id } });
      const err = await functionError(r);
      if (err) { firstError ||= err; continue; }
      try { if (blue) await remakeFromOriginal(s.id, `students/${s.id}/original.jpg`, { blue }); ok += 1; }
      catch (e) { firstError ||= e.message; }
    }
    setBusy('');
    notify(`${ok} of ${todo.length} photo(s) brought in.${firstError ? ' ' + firstError : ''}`);
    load();
  }

  if (!students) return <div className="loading">Loading…</div>;
  const have = students.filter((s) => s.photo_path).length;
  const waiting = students.filter((s) => s.drive_file_id && !s.photo_path).length;

  return (
    <>
      <select className="select-big" value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Class">
        {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <div className="summary"><div><b>{have} of {students.length}</b><span>children have a passport photo</span>
        <div className="progress"><i style={{ width: `${students.length ? (100 * have) / students.length : 0}%` }} /></div></div></div>
      <label className="check" style={{ background: '#fff' }}>
        <input type="checkbox" checked={blue} onChange={(e) => setBlue(e.target.checked)} />
        Replace the background with passport blue
      </label>
      <div className="card pad">
        <h3>Add many photos at once</h3>
        <p className="hello" style={{ margin: '8px 0 14px' }}>Pick photos from your phone or computer. If each file has the child's name (for example <b>Purity Ejerua.jpg</b>) the app matches them for you. You can check and change every match before saving.</p>
        <button className="btn btn-primary" disabled={!!busy} onClick={() => fileRef.current.click()}>Choose photos</button>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
      </div>
      {waiting > 0 && (
        <div className="card pad">
          <h3>Photos from Google Drive</h3>
          <p className="hello" style={{ margin: '8px 0 14px' }}>{waiting} photo(s) from the school's Drive folder are ready to bring in.</p>
          <button className="btn btn-soft" disabled={!!busy} onClick={fromDrive}>Bring in Drive photos</button>
        </div>
      )}
      {busy && <p className="note">{busy}</p>}
      <PhotoList students={students} onChanged={load} ctx={ctx} />
      {review && <Review rows={review} students={students} busy={busy} onCancel={() => { review.forEach((r) => URL.revokeObjectURL(r.url)); setReview(null); }} onSave={saveAll} />}
    </>
  );
}

/** Every child in the class with their photo; tap to add, replace or re-frame one. */
function PhotoList({ students, onChanged, ctx }) {
  const [urls, setUrls] = useState({});
  const [open, setOpen] = useState(null);
  useEffect(() => { signedUrls(students.map((s) => s.photo_path)).then(setUrls); }, [students]);
  return (
    <>
      <div className="section-title">Children</div>
      <div className="card">
        {students.map((s) => (
          <div key={s.id} className="row" onClick={() => setOpen(s)}>
            <div className="avatar" style={urls[s.photo_path] ? { backgroundImage: `url(${urls[s.photo_path]})` } : {}}>{!urls[s.photo_path] && '📷'}</div>
            <div className="main"><div className="name">{fullName(s) || s.surname}</div><div className="sub">{s.photo_path ? 'Has photo' : 'No photo yet'}</div></div>
            <span className="chev">›</span>
          </div>
        ))}
      </div>
      {open && <OnePhoto student={open} url={urls[open.photo_path]} ctx={ctx} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(); }} />}
    </>
  );
}

function OnePhoto({ student, url, ctx, onClose, onSaved }) {
  const [photo, setPhoto] = useState(null);
  const [blue, setBlue] = useState(true);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  const fileRef = useRef(null);
  async function adjust() {
    const { data, error } = await supabase.storage.from('photos').download(student.photo_original_path || `students/${student.id}/original.jpg`);
    if (error) return ctx.notify('No original photo saved for this child. Choose a new photo.');
    setPhoto({ bitmap: await loadBitmap(data), fresh: false });
  }
  async function save() {
    if (!photo || !box.current) return onClose();
    setBusy(true);
    try { await savePhoto(student.id, photo.bitmap, box.current, { keepOriginal: photo.fresh, blue }); ctx.notify('Photo saved ✓'); onSaved(); }
    catch (e) { ctx.notify(e.message); setBusy(false); }
  }
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head"><h3>{fullName(student) || student.surname}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        {photo
          ? <PhotoCropper bitmap={photo.bitmap} blue={blue} onChange={(b) => (box.current = b)} />
          : <div className="avatar big" style={url ? { backgroundImage: `url(${url})` } : {}}>{!url && '📷'}</div>}
        <label className="check" style={{ maxWidth: 260, margin: '0 auto 10px' }}>
          <input type="checkbox" checked={blue} onChange={(e) => setBlue(e.target.checked)} />Blue background
        </label>
        <div className="two">
          <button className="btn btn-soft" onClick={() => fileRef.current.click()}>{url ? 'New photo' : 'Choose photo'}</button>
          <button className="btn btn-soft" disabled={!url} onClick={adjust}>Re-frame</button>
        </div>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files[0]; if (f) setPhoto({ bitmap: await loadBitmap(f), fresh: true }); }} />
        <button className="btn btn-primary" style={{ marginTop: 14 }} disabled={!photo || busy} onClick={save}>{busy ? 'Saving…' : 'Save photo'}</button>
      </div>
    </div>
  );
}

/** Check each photo's match; change or skip any before saving. */
function Review({ rows: initial, students, busy, onCancel, onSave }) {
  const [rows, setRows] = useState(initial.map((r) => ({ ...r, useNames: true })));
  const matched = rows.filter((r) => r.child).length;
  const taken = new Set(rows.filter((r) => r.child).map((r) => r.child.id));
  function setChild(i, id) {
    setRows(rows.map((r, j) => {
      if (j !== i) return r;
      const child = students.find((s) => s.id === id) || null;
      return { ...r, child, names: child ? suggestNames(r.file.name, child) : null, tie: false };
    }));
  }
  return (
    <div className="sheet-bg">
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head"><h3>Check the matches</h3><button className="x" onClick={onCancel} aria-label="Close">✕</button></div>
        <p className="hello">{matched} of {rows.length} photos matched. Change any that are wrong; photos left on “Skip” are not saved.</p>
        {rows.map((r, i) => (
          <div key={i} className="row" style={{ cursor: 'default', alignItems: 'flex-start' }}>
            <div className="avatar" style={{ backgroundImage: `url(${r.url})` }} />
            <div className="main">
              <div className="sub" style={{ marginBottom: 6, wordBreak: 'break-all' }}>{r.file.name}</div>
              <select className="input" value={r.child?.id || ''} onChange={(e) => setChild(i, e.target.value)} style={{ padding: '8px 10px', fontSize: 15 }}>
                <option value="">{r.tie ? 'Two children fit — choose one' : 'Skip this photo'}</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id} disabled={taken.has(s.id) && r.child?.id !== s.id}>
                    {[s.surname, s.first_name, s.other_names].filter(Boolean).join(' ')}{s.photo_path ? ' (has photo)' : ''}
                  </option>
                ))}
              </select>
              {r.names && (
                <label className="sub" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                  <input type="checkbox" checked={r.useNames} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, useNames: e.target.checked } : x)))} />
                  Also set name: <b>{r.names.first_name} {r.names.other_names}</b>
                </label>
              )}
            </div>
          </div>
        ))}
        <button className="btn btn-primary" style={{ marginTop: 14 }} disabled={!matched || !!busy} onClick={() => onSave(rows)}>
          {busy || `Save ${matched} photo${matched === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
}
