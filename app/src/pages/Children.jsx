import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, fullName, signedUrls, waLink } from '../supabase.js';
import { loadBitmap } from '../lib/photo.js';
import { savePhoto } from '../lib/photoStore.js';
import PhotoCropper from '../components/PhotoCropper.jsx';
import { StageBar, statusOf, useClassRows } from '../components/ClassStatus.jsx';
import { DATA_ITEMS, missingData } from '../lib/classProgress.js';

export default function Children({ ctx }) {
  const { cls, notify } = ctx;
  const [students, setStudents] = useState(null);
  const [urls, setUrls] = useState({});
  const [show, setShow] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [rows, reloadRows] = useClassRows(ctx);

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
    if (show === 'todo' && s.reviewed) return false;
    if (show === 'done' && !s.reviewed) return false;
    if (show === 'missing' && !missingData(s).length) return false;
    return !q || `${fullName(s)} ${s.family?.surname || ''}`.toLowerCase().includes(q.toLowerCase());
  }), [students, show, q]);

  if (!students) return <div className="loading">Loading…</div>;
  const done = students.filter((s) => s.reviewed).length;
  const missing = Object.fromEntries(students.map((s) => [s.id, missingData(s)]));
  const complete = students.filter((s) => !missing[s.id].length).length;
  const ready = students.filter((s) => s.reviewed && !missing[s.id].length).length;
  const gaps = {};
  for (const m of Object.values(missing)) for (const x of m) gaps[x] = (gaps[x] || 0) + 1;
  const pct = (x) => `${students.length ? (100 * x) / students.length : 0}%`;

  return (
    <>
      <StageBar status={statusOf(ctx, rows)} page="children" go={ctx.go} />
      <div className="summary">
        <div>
          <b>{done} of {students.length}</b><span>children checked</span>
          <div className="progress"><i className={done === students.length ? 'ok' : ''} style={{ width: pct(done) }} /></div>
        </div>
        <div>
          <b>{complete} of {students.length}</b><span>have all their details</span>
          <div className="progress"><i className={complete === students.length ? 'ok' : ''} style={{ width: pct(complete) }} /></div>
        </div>
      </div>
      {complete < students.length && (
        <p className="note" style={{ textAlign: 'left', marginTop: -6 }}>
          This step is done when every child is checked and has a surname, first name, boy/girl, age, reg. no,
          passport photo, a family and a parent's WhatsApp number. Still missing: {DATA_ITEMS.filter((g) => gaps[g]).map((g) => `${g} (${gaps[g]})`).join(', ')}.
          {gaps.photo ? ' Photos are added by the digital administrator.' : ''}
        </p>
      )}
      {students.length > 0 && ready === students.length && <div className="sync ok">✓ Every child is checked and has all their details</div>}
      {done < students.length && (
        <p className="hello">Tap each child to check their name, boy/girl, age and parents' numbers, then press <b>Save</b>.</p>
      )}
      <input className="search" type="search" placeholder="🔍  Search a child or parent" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pills">
        {[['all', `All (${students.length})`], ['todo', `To check (${students.length - done})`], ['done', `Checked (${done})`],
          ...(complete < students.length || show === 'missing' ? [['missing', `Data missing (${students.length - complete})`]] : [])].map(([k, l]) => (
          <button key={k} className={`pill ${show === k ? 'on' : ''}`} onClick={() => setShow(k)}>{l}</button>
        ))}
      </div>
      <div className="card">
        {shown.length === 0 && <div className="empty">No children here.</div>}
        {shown.map((s) => (
          <div key={s.id} className="row" onClick={() => setOpen(s)}>
            <div className="avatar" style={urls[s.photo_path] ? { backgroundImage: `url(${urls[s.photo_path]})` } : {}}>
              {!urls[s.photo_path] && (s.first_name || s.surname || '?').charAt(0)}
            </div>
            <div className="main">
              <div className="name">{s.first_name ? fullName(s) : `${s.surname} — add first name`}</div>
              <div className="sub">{[s.sex, s.age && `Age ${s.age}`].filter(Boolean).join(' · ') || 'Details missing'}</div>
              {missing[s.id].length > 0 && <div className="sub bad-text">No {missing[s.id].join(', ')}</div>}
            </div>
            <span className={`dot ${s.reviewed && !missing[s.id].length ? 'ok' : 'warn'}`} title={!s.reviewed ? 'To check' : missing[s.id].length ? 'Checked, details missing' : 'Done'} />
            <span className="chev">›</span>
          </div>
        ))}
      </div>
      <p className="note"><button className="link" onClick={() => setOpen({ new: true })}>+ Add a child who is missing</button></p>
      <button className="btn btn-primary fab" onClick={() => ctx.go('scores')}>Next: Enter scores →</button>
      {open && (
        <ChildSheet ctx={ctx} student={open.new ? null : open} photoUrl={urls[open.photo_path]}
          families={[...new Map(students.filter((s) => s.family).map((s) => [s.family.id, s.family])).values()]}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); reloadRows(); }} />
      )}
    </>
  );
}

const blankFamily = { surname: '', father_name: '', mother_name: '', father_phone: '', mother_phone: '', email: '', address: '' };
const pickFamily = (f) => Object.fromEntries(Object.keys(blankFamily).map((k) => [k, f?.[k] || '']));
const orNull = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() || null : v]));

function ChildSheet({ ctx, student, photoUrl, families, onClose, onSaved }) {
  const { cls, notify, session } = ctx;
  const fam = student?.family || null;
  const [s, setS] = useState({
    surname: student?.surname || '', first_name: student?.first_name || '', other_names: student?.other_names || '',
    sex: student?.sex || '', age: student?.age || '', reg_no: student?.reg_no || '',
  });
  const [f, setF] = useState(pickFamily(fam));
  const [familyId, setFamilyId] = useState(fam?.id || 'new');
  const [photo, setPhoto] = useState(null);
  const [blue, setBlue] = useState(true);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  const box = useRef(null);
  const NAMES = ['surname', 'first_name', 'other_names', 'father_name', 'mother_name'];
  const val = (k, v) => (NAMES.includes(k) ? v.toUpperCase() : v); // names are always in capitals
  const ss = (k) => (e) => setS({ ...s, [k]: val(k, e.target.value) });
  const ff = (k) => (e) => setF({ ...f, [k]: val(k, e.target.value) });
  const ownFamily = familyId === 'new' || familyId === fam?.id;

  async function adjust() {
    const { data, error } = await supabase.storage.from('photos').download(student.photo_original_path);
    if (error) return notify(error.message);
    setPhoto({ bitmap: await loadBitmap(data), fresh: false });
  }

  async function save() {
    if (!s.surname.trim() || !s.first_name.trim()) return notify('Please type the surname and first name.');
    setSaving(true);
    try {
      const review = { reviewed: true, reviewed_by: session.user.id, reviewed_at: new Date().toISOString() };
      let fid = familyId === 'new' ? null : familyId;
      if (familyId === 'new' && f.surname.trim()) {
        fid = crypto.randomUUID();
        const { error } = await supabase.from('families').insert({ id: fid, ...orNull(f), surname: f.surname.trim(), ...review });
        if (error) throw error;
      } else if (fam && fid === fam.id) {
        const { error } = await supabase.from('families').update({ ...orNull(f), surname: f.surname.trim() || fam.surname, ...review }).eq('id', fid);
        if (error) throw error;
      }
      const row = {
        surname: s.surname.trim(), first_name: s.first_name.trim(), other_names: s.other_names.trim(),
        sex: s.sex || null, age: s.age || null, reg_no: s.reg_no.trim() || null,
        family_id: fid, class_id: cls.id, ...review,
      };
      let id = student?.id;
      if (id) {
        const { error } = await supabase.from('students').update(row).eq('id', id);
        if (error) throw error;
      } else {
        id = crypto.randomUUID();
        const { error } = await supabase.from('students').insert({ id, ...row, source_note: 'Added by teacher' });
        if (error) throw error;
      }
      if (photo && box.current) await savePhoto(id, photo.bitmap, box.current, { keepOriginal: photo.fresh, blue });
      const still = missingData({ ...row, photo_path: photo ? 'new' : student?.photo_path, family: fid ? (ownFamily ? f : families.find((x) => x.id === fid)) : null });
      notify(still.length ? `Saved. Still needed: ${still.join(', ')}` : 'Saved ✓');
      onSaved();
    } catch (e) {
      notify(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Remove ${s.first_name || 'this child'} from ${cls.name}?`)) return;
    const { error } = await supabase.from('students').update({ active: false }).eq('id', student.id);
    if (error) return notify(error.message);
    onSaved();
  }

  const hello = `Hello, this is ${cls.name} at Unique Star International School about ${s.first_name || 'your child'}.`;
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label="Child">
        <div className="grabber" />
        <div className="sheet-head sticky">
          <h3>{student ? (s.first_name || s.surname) : 'NEW CHILD'}</h3>
          <button className="btn btn-primary btn-save" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
          <button className="x" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {photo
          ? <>
            <PhotoCropper bitmap={photo.bitmap} blue={blue} onChange={(b) => (box.current = b)} />
            <label className="check" style={{ maxWidth: 260, margin: '0 auto 8px' }}>
              <input type="checkbox" checked={blue} onChange={(e) => setBlue(e.target.checked)} />Blue background
            </label>
          </>
          : <div className="avatar big" style={photoUrl ? { backgroundImage: `url(${photoUrl})` } : {}}>{!photoUrl && '📷'}</div>}
        {ctx.has('digital') && (
          <p className="note" style={{ marginTop: 0 }}>
            <button className="link" onClick={() => fileRef.current.click()}>{photoUrl || photo ? 'Change photo' : 'Add photo'}</button>
            {student?.photo_original_path && !photo && <> · <button className="link" onClick={adjust}>Adjust</button></>}
          </p>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden
          onChange={async (e) => { const file = e.target.files[0]; if (file) setPhoto({ bitmap: await loadBitmap(file), fresh: true }); }} />

        <div className="section-title">Child</div>
        <label className="field"><span>Surname</span><input className="caps" value={s.surname} onChange={ss('surname')} /></label>
        <label className="field"><span>First name</span><input className="caps" value={s.first_name} onChange={ss('first_name')} /></label>
        <label className="field"><span>Other names</span><input className="caps" value={s.other_names} onChange={ss('other_names')} /></label>
        <div className="field"><span>Boy or girl?</span>
          <div className="choice">
            <button className={s.sex === 'Male' ? 'on' : ''} onClick={() => setS({ ...s, sex: 'Male' })}>Boy</button>
            <button className={s.sex === 'Female' ? 'on' : ''} onClick={() => setS({ ...s, sex: 'Female' })}>Girl</button>
          </div>
        </div>
        <label className="field"><span>Age (e.g. 4 or 4+)</span>
          <input inputMode="numeric" value={s.age} maxLength={3} placeholder="Age"
            onChange={(e) => setS({ ...s, age: e.target.value.replace(/[^0-9+]/g, '').replace(/\+(?=.)/g, '') })} /></label>
        <label className="field"><span>Reg. number</span><input value={s.reg_no} onChange={ss('reg_no')} /></label>

        <div className="section-title">Parents</div>
        {families.length > 0 && (
          <label className="field"><span>Family</span>
            <select value={familyId} onChange={(e) => { setFamilyId(e.target.value); const p = families.find((x) => x.id === e.target.value); setF(p ? pickFamily(p) : blankFamily); }}>
              {fam && <option value={fam.id}>{fam.surname}</option>}
              {families.filter((x) => x.id !== fam?.id).map((x) => <option key={x.id} value={x.id}>{x.surname}</option>)}
              <option value="new">New family…</option>
            </select></label>
        )}
        <fieldset disabled={!ownFamily} style={{ border: 0, padding: 0, margin: 0 }}>
          <label className="field"><span>Family surname</span><input className="caps" value={f.surname} onChange={ff('surname')} /></label>
          <label className="field"><span>Father's name</span><input className="caps" value={f.father_name} onChange={ff('father_name')} /></label>
          <label className="field"><span>Father's WhatsApp</span><input type="tel" value={f.father_phone} onChange={ff('father_phone')} /></label>
          <label className="field"><span>Mother's name</span><input className="caps" value={f.mother_name} onChange={ff('mother_name')} /></label>
          <label className="field"><span>Mother's WhatsApp</span><input type="tel" value={f.mother_phone} onChange={ff('mother_phone')} /></label>
          <label className="field"><span>Home address</span><input value={f.address} onChange={ff('address')} /></label>
        </fieldset>
        {(waLink(f.father_phone) || waLink(f.mother_phone)) && (
          <p className="note" style={{ textAlign: 'left' }}>
            Message on WhatsApp: {waLink(f.father_phone) && <a href={waLink(f.father_phone, hello)} target="_blank" rel="noreferrer">Father</a>}
            {waLink(f.father_phone) && waLink(f.mother_phone) && ' · '}
            {waLink(f.mother_phone) && <a href={waLink(f.mother_phone, hello)} target="_blank" rel="noreferrer">Mother</a>}
          </p>
        )}

        <button className="btn btn-primary" style={{ marginTop: 18 }} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
        {student && ctx.isSuper && <p className="note"><button className="link danger" onClick={remove}>Remove from class</button></p>}
      </div>
    </div>
  );
}
