// Families (parents and their children) and staff: contacts in one place, kept when someone leaves.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, waLink } from '../supabase.js';
import { titleCase } from '../lib/messages.js';
import { makePdf } from '../lib/pdf.js';
import { saveBlob } from '../lib/docx.js';
import { summary } from '../lib/teaching.js';
import { Sheet } from './Finance.jsx';
import { DUTIES } from './Admin.jsx';

const today = () => new Date().toISOString().slice(0, 10);
const longDay = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const kidName = (k) => titleCase([k.first_name, k.other_names, k.surname].filter(Boolean).join(' '));
const safeName = (s) => s.replace(/[\\/:*?"<>|]/g, '-');

/** A spreadsheet file (opens in Excel / Google Sheets). */
function saveCsv(rows, name) {
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = rows.map((r) => r.map(cell).join(',')).join('\r\n');
  saveBlob(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }), `${safeName(name)}.csv`);
}

async function savePdf(title, head, rows, widths) {
  const body = [head.map((t) => ({ text: t, style: 'th' })), ...rows.map((r) => r.map((v) => String(v ?? '')))];
  const blob = await makePdf([
    { text: title, style: 'title' },
    { text: `Printed ${longDay(today())} · ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`, margin: [0, 0, 0, 10], color: '#666' },
    { table: { headerRows: 1, widths, body }, fontSize: 8, layout: 'lightHorizontalLines' },
  ], { title, margins: [30, 136, 30, 50] });
  saveBlob(blob, `${safeName(title)}.pdf`);
}

export default function People({ ctx }) {
  const { notify, isSuper, classes } = ctx;
  const [tab, setTab] = useState('current');
  const [q, setQ] = useState('');
  const [classId, setClassId] = useState('');
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(null);
  const [person, setPerson] = useState(null);

  const load = useCallback(async () => {
    const [f, s, p, a] = await Promise.all([
      supabase.from('families').select('*').order('surname'),
      supabase.from('students').select('id, family_id, child_order, surname, first_name, other_names, active, class_id').order('child_order'),
      isSuper ? supabase.from('profiles').select('*').order('full_name') : Promise.resolve({ data: [] }),
      isSuper ? supabase.from('teacher_assignments').select('teacher_id, class_id, subject_id, approved').eq('approved', true) : Promise.resolve({ data: [] }),
    ]);
    const bad = [f, s, p, a].find((r) => r.error);
    if (bad) return notify(bad.error.message);
    const kids = {};
    for (const k of s.data) if (k.family_id) (kids[k.family_id] ||= []).push(k);
    setD({ families: f.data, kids, staff: p.data, links: a.data });
  }, [isSuper, notify]);
  useEffect(() => { load(); }, [load]);

  const className = useCallback((id) => classes.find((c) => c.id === id)?.name || '', [classes]);
  const families = useMemo(() => {
    if (!d) return [];
    const needle = q.trim().toLowerCase();
    return d.families.filter((f) => {
      if ((f.status || 'current') !== (tab === 'left' ? 'left' : 'current')) return false;
      const kids = d.kids[f.id] || [];
      if (classId && !kids.some((k) => k.class_id === classId && (k.active || tab === 'left'))) return false;
      if (!needle) return true;
      return [f.surname, f.father_name, f.mother_name, f.father_phone, f.mother_phone, ...kids.map(kidName)].join(' ').toLowerCase().includes(needle);
    });
  }, [d, q, tab, classId]);

  if (!d) return <div className="loading">Loading…</div>;
  const counts = {
    current: d.families.filter((f) => (f.status || 'current') === 'current').length,
    left: d.families.filter((f) => f.status === 'left').length,
  };
  const kidsLine = (f, all) => (d.kids[f.id] || []).filter((k) => all || k.active).map((k) => `${kidName(k)}${k.class_id ? ` (${className(k.class_id)})` : ''}`).join(', ');

  function exportFamilies(kind) {
    const label = tab === 'left' ? 'Families who left' : 'Families';
    const title = `${label}${classId ? ` — ${className(classId)}` : ''}`;
    const head = ['#', 'Family', 'Father', "Father's phone", 'Mother', "Mother's phone", 'Children', ...(tab === 'left' ? ['Left on', 'Reason'] : ['Email', 'Address'])];
    const rows = families.map((f, i) => [i + 1, f.surname, titleCase(f.father_name || ''), f.father_phone || '', titleCase(f.mother_name || ''), f.mother_phone || '',
      kidsLine(f, tab === 'left'), ...(tab === 'left' ? [longDay(f.left_on), f.left_reason || ''] : [f.email || '', f.address || ''])]);
    if (kind === 'csv') return saveCsv([head, ...rows], title);
    return savePdf(title, head, rows, tab === 'left' ? [14, 55, 60, 52, 60, 52, '*', 50, 60] : [14, 55, 60, 52, 60, 52, '*', 60, 70]).catch((e) => notify(e.message));
  }

  const staff = d.staff.filter((p) => (tab === 'staffleft' ? p.left_on : !p.left_on))
    .filter((p) => !q.trim() || [p.full_name, p.phone].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  const staffLine = (p) => {
    if (p.left_on) return `Left ${longDay(p.left_on)}`;
    const teaches = summary(d.links.filter((l) => l.teacher_id === p.id), classes, ctx.subjects);
    const duties = p.super_admin ? ['Super administrator'] : p.role === 'admin' ? ['General administrator', ...(p.roles || []).filter((r) => r === 'finance').map((r) => DUTIES[r])] : (p.roles || []).map((r) => DUTIES[r]);
    return [...duties, teaches].filter(Boolean).join(' · ') || 'Not teaching anything yet';
  };
  function exportStaff(kind) {
    const title = tab === 'staffleft' ? 'Staff who left' : 'Staff';
    const head = ['#', 'Name', 'Phone', tab === 'staffleft' ? 'Left on' : 'Teaches / duties'];
    const rows = staff.map((p, i) => [i + 1, titleCase(p.full_name || ''), p.phone || '', tab === 'staffleft' ? longDay(p.left_on) : staffLine(p)]);
    if (kind === 'csv') return saveCsv([head, ...rows], title);
    return savePdf(title, head, rows, [14, 130, 80, '*']).catch((e) => notify(e.message));
  }

  const tabs = [['current', `👪 Families (${counts.current})`], ['left', `Left the school (${counts.left})`],
    ...(isSuper ? [['staff', `🧑🏾‍🏫 Staff (${d.staff.filter((p) => !p.left_on).length})`], ['staffleft', `Staff who left (${d.staff.filter((p) => p.left_on).length})`]] : [])];
  const isStaff = tab === 'staff' || tab === 'staffleft';

  return (
    <>
      <div className="pills">
        {tabs.map(([k, l]) => <button key={k} className={`pill ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <input className="search" type="search" placeholder={isStaff ? '🔍  Search a name or number' : '🔍  Search a parent, child or number'} value={q} onChange={(e) => setQ(e.target.value)} />
      {!isStaff && (
        <select className="select-big" value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Class">
          <option value="">All classes</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <div className="export-row">
        <button className="link" onClick={() => (isStaff ? exportStaff('pdf') : exportFamilies('pdf'))}>⬇ PDF</button>
        <button className="link" onClick={() => (isStaff ? exportStaff('csv') : exportFamilies('csv'))}>⬇ Excel (CSV)</button>
        <span className="muted">{isStaff ? staff.length : families.length} shown</span>
      </div>

      {!isStaff && (
        <>
          {tab === 'left' && <p className="hello">Families who have left. Their numbers and children stay here; they are left out of class lists and messages to all families.</p>}
          <div className="card">
            {families.length === 0 && <div className="empty">Nobody here.</div>}
            {families.map((f) => {
              const kids = kidsLine(f, tab === 'left');
              return (
                <div key={f.id} className="row" onClick={() => setOpen(f)}>
                  <div className="main">
                    <div className="name">{f.surname}</div>
                    <div className="sub">{kids || <span className="tag warn">No child at school</span>}</div>
                    <div className="sub">{[f.father_name && `${titleCase(f.father_name)} ${f.father_phone || ''}`, f.mother_name && `${titleCase(f.mother_name)} ${f.mother_phone || ''}`,
                      !f.father_name && f.father_phone, !f.mother_name && f.mother_phone].filter(Boolean).join(' · ')}</div>
                    {tab === 'left' && <div className="sub">Left {longDay(f.left_on)}{f.left_reason ? ` · ${f.left_reason}` : ''}</div>}
                  </div>
                  <span className="chev">›</span>
                </div>
              );
            })}
          </div>
        </>
      )}

      {isStaff && (
        <>
          {tab === 'staff' && <p className="hello">Everyone with an account in the app. Classes and duties are set under Admin.</p>}
          <div className="card">
            {staff.length === 0 && <div className="empty">Nobody here.</div>}
            {staff.map((p) => (
              <div key={p.id} className="row" onClick={() => setPerson(p)}>
                <div className="main">
                  <div className="name">{titleCase(p.full_name || '(no name)')}</div>
                  <div className="sub">{p.phone || 'No phone number'}</div>
                  <div className="sub">{staffLine(p)}</div>
                </div>
                <span className="chev">›</span>
              </div>
            ))}
          </div>
        </>
      )}

      {open && <FamilySheet ctx={ctx} family={open} kids={d.kids[open.id] || []} className={className}
        onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
      {person && <StaffSheet ctx={ctx} person={person} line={staffLine(person)} onClose={() => setPerson(null)} onSaved={() => { setPerson(null); load(); }} />}
    </>
  );
}

function Contact({ label, name, phone }) {
  if (!name && !phone) return null;
  const wa = waLink(phone);
  return (
    <div className="line">
      <span>{label}: {titleCase(name || '')} {phone && <small className="muted">{phone}</small>}</span>
      {phone && <a className="link" href={`tel:${phone}`}>📞 Call</a>}
      {wa && <a className="link" href={wa} target="_blank" rel="noreferrer">WhatsApp</a>}
    </div>
  );
}

function FamilySheet({ ctx, family, kids, className, onClose, onSaved }) {
  const { notify } = ctx;
  const pick = (f) => ({
    surname: f.surname || '', father_name: f.father_name || '', father_phone: f.father_phone || '', mother_name: f.mother_name || '',
    mother_phone: f.mother_phone || '', email: f.email || '', address: f.address || '', notes: f.notes || '',
  });
  const [f, setF] = useState(pick(family));
  const [editing, setEditing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leftOn, setLeftOn] = useState(today());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const left = family.status === 'left';
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save() {
    if (!f.surname.trim()) return notify('The family name is needed.');
    setBusy(true);
    const patch = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]));
    const { error } = await supabase.from('families').update(patch).eq('id', family.id);
    setBusy(false);
    if (error) return notify(error.message);
    notify('Saved ✓');
    onSaved();
  }
  async function setLeft(isLeft) {
    if (!isLeft && !window.confirm(`Bring the ${family.surname} family back? ${family.left_children?.length ? 'Their children go back into their old classes; the class teacher can move them.' : ''}`)) return;
    setBusy(true);
    const { error } = await supabase.rpc('family_set_left', { p_family: family.id, p_left: isLeft, p_on: isLeft ? leftOn : null, p_reason: isLeft ? reason : null });
    setBusy(false);
    if (error) return notify(error.message);
    notify(isLeft ? 'Moved to “Left the school”. Contacts are kept.' : 'Back at school ✓');
    onSaved();
  }

  const current = kids.filter((k) => k.active);
  const former = kids.filter((k) => !k.active);
  return (
    <Sheet title={`${family.surname} family`} onClose={onClose}>
      {left && <p className="banner warn">Left the school {longDay(family.left_on)}{family.left_reason ? ` — ${family.left_reason}` : ''}</p>}
      {!editing ? (
        <>
          <div className="card pad">
            <Contact label="Father" name={family.father_name} phone={family.father_phone} />
            <Contact label="Mother" name={family.mother_name} phone={family.mother_phone} />
            {!family.father_phone && !family.mother_phone && <p className="note">No phone number yet.</p>}
            {family.email && <div className="line"><span>Email: {family.email}</span><a className="link" href={`mailto:${family.email}`}>✉️</a></div>}
            {family.address && <div className="line"><span>Address: {family.address}</span></div>}
            {family.notes && <div className="line"><span>Notes: {family.notes}</span></div>}
          </div>
          <button className="btn btn-soft" onClick={() => setEditing(true)}>✏️ Edit parents' details</button>
        </>
      ) : (
        <>
          <label className="field"><span>Family name (surname)</span><input value={f.surname} onChange={set('surname')} /></label>
          <div className="two">
            <label className="field"><span>Father's name</span><input value={f.father_name} onChange={set('father_name')} /></label>
            <label className="field"><span>Father's phone</span><input inputMode="tel" value={f.father_phone} onChange={set('father_phone')} /></label>
            <label className="field"><span>Mother's name</span><input value={f.mother_name} onChange={set('mother_name')} /></label>
            <label className="field"><span>Mother's phone</span><input inputMode="tel" value={f.mother_phone} onChange={set('mother_phone')} /></label>
          </div>
          <label className="field"><span>Email</span><input type="email" value={f.email} onChange={set('email')} /></label>
          <label className="field"><span>Address</span><input value={f.address} onChange={set('address')} /></label>
          <label className="field"><span>Notes</span><textarea rows={3} value={f.notes} onChange={set('notes')} /></label>
          <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
          <p className="note"><button className="link" onClick={() => { setF(pick(family)); setEditing(false); }}>Cancel</button></p>
        </>
      )}

      <div className="section-title">Children</div>
      <div className="card pad">
        {current.map((k) => <div key={k.id} className="line"><span>{kidName(k)}</span><small className="muted">{className(k.class_id)}</small></div>)}
        {former.map((k) => <div key={k.id} className="line"><span className="muted">{kidName(k)}</span><small className="tag">{className(k.class_id) || 'no class'} · not at school</small></div>)}
        {!kids.length && <p className="note">No children on record.</p>}
      </div>
      <p className="note">A child's own details (class, date of birth, photo) are changed by their class teacher under “Check children”.</p>

      {left ? (
        <button className="btn btn-soft" disabled={busy} onClick={() => setLeft(false)}>↩︎ Back at school</button>
      ) : leaving ? (
        <div className="card pad">
          <p className="hello">The family moves to “Left the school”. {current.length ? `${current.length === 1 ? 'Their child leaves' : `Their ${current.length} children leave`} the class lists. ` : ''}Names, numbers and payment records stay.</p>
          <div className="two">
            <label className="field"><span>Left on</span><input type="date" value={leftOn} onChange={(e) => setLeftOn(e.target.value)} /></label>
            <label className="field"><span>Reason (optional)</span><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. relocated" /></label>
          </div>
          <button className="btn btn-primary" disabled={busy} onClick={() => setLeft(true)}>{busy ? 'Saving…' : 'Mark as left the school'}</button>
          <p className="note"><button className="link" onClick={() => setLeaving(false)}>Cancel</button></p>
        </div>
      ) : (
        <p className="note"><button className="link danger" onClick={() => setLeaving(true)}>This family has left the school…</button></p>
      )}
    </Sheet>
  );
}

function StaffSheet({ ctx, person, line, onClose, onSaved }) {
  const { notify, session } = ctx;
  const [name, setName] = useState(person.full_name || '');
  const [phone, setPhone] = useState(person.phone || '');
  const [busy, setBusy] = useState(false);
  const canLeave = person.id !== session.user.id && !person.super_admin;

  async function save() {
    if (name.trim().length < 3) return notify('Type the name.');
    setBusy(true);
    const { error } = await supabase.from('profiles').update({ full_name: name.trim().replace(/\s+/g, ' '), phone: phone.trim() || null }).eq('id', person.id);
    setBusy(false);
    if (error) return notify(error.message);
    notify('Saved ✓');
    onSaved();
  }
  async function setLeft(isLeft) {
    const who = titleCase(person.full_name || 'this person');
    if (!window.confirm(isLeft
      ? `Mark ${who} as left? They lose their classes, subjects and duties, so they no longer see any pupil. Their name and number stay here.`
      : `Bring ${who} back? Set their classes again under Admin → Teachers.`)) return;
    setBusy(true);
    const { error } = await supabase.rpc('staff_set_left', { p_person: person.id, p_left: isLeft });
    setBusy(false);
    if (error) return notify(error.message);
    notify(isLeft ? 'Moved to “Staff who left”.' : 'Back on the staff list ✓');
    onSaved();
  }
  return (
    <Sheet title={titleCase(person.full_name || 'Staff member')} onClose={onClose}>
      <p className="hello">{line}</p>
      {person.phone && (
        <div className="card pad"><Contact label="Phone" name="" phone={person.phone} /></div>
      )}
      <label className="field"><span>Name, as it prints on result sheets</span><input value={name} onChange={(e) => setName(e.target.value)} style={{ textTransform: 'uppercase' }} /></label>
      <label className="field"><span>Phone</span><input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      {canLeave && (person.left_on
        ? <button className="btn btn-soft" style={{ marginTop: 10 }} disabled={busy} onClick={() => setLeft(false)}>↩︎ Back on the staff</button>
        : <p className="note"><button className="link danger" disabled={busy} onClick={() => setLeft(true)}>This person has left the school…</button></p>)}
    </Sheet>
  );
}
