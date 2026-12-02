import React, { useEffect, useRef, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { loadBitmap, nameKey, passportBox } from '../lib/photo.js';
import { remakeFromOriginal, savePhoto } from '../lib/photoStore.js';
import { warmUp } from '../lib/background.js';

export default function Photos({ ctx }) {
  const { cls, notify } = ctx;
  const [students, setStudents] = useState(null);
  const [busy, setBusy] = useState('');
  const [blue, setBlue] = useState(true);
  const fileRef = useRef(null);
  useEffect(() => { if (blue) warmUp(); }, [blue]);

  const load = () => supabase.from('students').select('id, surname, first_name, other_names, photo_path, drive_file_id, drive_file_name')
    .eq('class_id', cls.id).eq('active', true).then(({ data }) => setStudents(data || []));
  useEffect(() => { load(); }, [cls.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function upload(files) {
    const index = new Map();
    for (const s of students) {
      if (s.drive_file_name) index.set(nameKey(s.drive_file_name), s);
      if (s.first_name) { index.set(nameKey(fullName(s)), s); index.set(nameKey(`${s.first_name} ${s.surname}`), s); }
    }
    let ok = 0; const missed = [];
    for (const [i, file] of [...files].entries()) {
      setBusy(`Saving photo ${i + 1} of ${files.length}…`);
      const s = index.get(nameKey(file.name));
      if (!s) { missed.push(file.name); continue; }
      try { const bmp = await loadBitmap(file); await savePhoto(s.id, bmp, passportBox(bmp.width, bmp.height), { blue }); ok += 1; }
      catch (e) { missed.push(file.name); }
    }
    setBusy('');
    notify(`${ok} photo(s) saved.${missed.length ? ` ${missed.length} not matched — add those from the child's page.` : ''}`);
    load();
  }

  async function fromDrive() {
    const todo = students.filter((s) => s.drive_file_id && !s.photo_path);
    let ok = 0; let firstError = '';
    for (const [i, s] of todo.entries()) {
      setBusy(`Getting photo ${i + 1} of ${todo.length}…`);
      const r = await supabase.functions.invoke('import-drive-photo', { body: { student_id: s.id } });
      if (r.error || r.data?.error) { firstError ||= r.data?.error || r.error.message; continue; }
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
      <div className="summary"><div><b>{have} of {students.length}</b><span>children have a passport photo</span>
        <div className="progress"><i style={{ width: `${students.length ? (100 * have) / students.length : 0}%` }} /></div></div></div>
      <label className="check" style={{ background: '#fff' }}>
        <input type="checkbox" checked={blue} onChange={(e) => setBlue(e.target.checked)} />
        Replace the background with passport blue
      </label>
      <div className="card pad">
        <h3>Add many photos at once</h3>
        <p className="hello" style={{ margin: '8px 0 14px' }}>Pick photos from your phone or computer. Name each file with the child's name (for example <b>Purity Ejerua.jpg</b>) and the app will match and crop them to passport size.</p>
        <button className="btn btn-primary" disabled={!!busy} onClick={() => fileRef.current.click()}>Choose photos</button>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </div>
      {waiting > 0 && (
        <div className="card pad">
          <h3>Photos from Google Drive</h3>
          <p className="hello" style={{ margin: '8px 0 14px' }}>{waiting} photo(s) from the school's Drive folder are ready to bring in.</p>
          <button className="btn btn-soft" disabled={!!busy} onClick={fromDrive}>Bring in Drive photos</button>
        </div>
      )}
      {busy && <p className="note">{busy}</p>}
      <p className="note">To fix one photo, open the child on the <button className="link" onClick={() => ctx.go('children')}>Children</button> page.</p>
    </>
  );
}
