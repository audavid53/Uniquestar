import React, { useEffect, useMemo, useState } from 'react';
import { supabase, fullName, signedUrls } from '../supabase.js';
import { letterHtml, parseLetter } from '../lib/letter.js';
import { longDate, recipients } from '../lib/messages.js';
import { feesTermId, loadSettings, wa } from '../lib/financeData.js';
import { blobToBase64, blobToDataUrl, letterPdf, transferCertificatePdf } from '../lib/pdf.js';
import {
  DOC_TEMPLATES, TC_CONDUCT, TC_REASONS, nextSerial, pupilName, tcClosing, tcDefaults, tcRows, tcStatement, tcTitle, templateOf,
} from '../lib/docTemplates.js';
import { saveBlob } from '../lib/docx.js';
import { Sheet } from './Finance.jsx';

const HELP = 'Blank line = new paragraph · **bold** · "- " bullet · "1. " numbered · | a | b | table';
const safeName = (s) => String(s || 'Letter').replace(/[\\/:*?"<>|]/g, '-').slice(0, 80);

export default function Documents({ ctx }) {
  const { notify } = ctx;
  const [docs, setDocs] = useState(null);
  const [files, setFiles] = useState([]);
  const [open, setOpen] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [tab, setTab] = useState('letters');

  async function load() {
    const [d, f] = await Promise.all([
      supabase.from('documents').select('*').order('updated_at', { ascending: false }),
      supabase.from('school_files').select('*').order('created_at', { ascending: false }),
    ]);
    if (d.error) return notify(d.error.message);
    setDocs(d.data); setFiles(f.data || []);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!docs) return <div className="loading">Loading…</div>;

  return (
    <>
      <div className="pills">
        {[['letters', '📝 Letters'], ['files', '📎 School PDFs']].map(([k, l]) => <button key={k} className={`pill ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'letters' ? (
        <>
          <p className="hello">Letters and certificates for the school: start from a template, then download the PDF for printing{ctx.has('finance') ? ' or send it on WhatsApp' : ''}. Everything is saved, and a copy of each PDF sent is kept; only a super admin can delete.{!ctx.has('finance') && ' To send a letter to parents, add it to School PDFs and the accounts office will send it.'}</p>
          <div className="card">
            {!docs.length && <div className="empty">Nothing yet. Press ＋ New document.</div>}
            {docs.map((d) => (
              <div key={d.id} className="row" onClick={() => setOpen(d)}>
                <span className="i-doc">{templateOf(d.kind).icon}</span>
                <div className="main">
                  <div className="name">{d.title || 'Untitled'}</div>
                  <div className="sub">{d.data?.serial ? `${d.data.serial} · ` : d.recipient ? `${d.recipient} · ` : ''}{longDate(d.doc_date)}</div>
                </div>
                {d.sent_at && <span className="tag ok" title={`Sent ${(d.sent_log || []).length} time(s)`}>Sent ✓</span>}
                <span className="chev">›</span>
              </div>
            ))}
          </div>
          <button className="btn btn-primary fab" onClick={() => setChoosing(true)}>＋ New document</button>
        </>
      ) : <SchoolFiles ctx={ctx} files={files} onChanged={load} />}
      {choosing && (
        <Sheet title="New document" onClose={() => setChoosing(false)}>
          <p className="hello">Choose a template.</p>
          <div className="card">
            {DOC_TEMPLATES.map((t) => (
              <div key={t.key} className="row" onClick={() => {
                setChoosing(false);
                setOpen(t.key === 'letter'
                  ? { kind: 'letter', title: '', recipient: '', body: '', doc_date: new Date().toISOString().slice(0, 10) }
                  : { kind: t.key, data: {} });
              }}>
                <span className="i-doc">{t.icon}</span>
                <div className="main"><div className="name">{t.name}</div><div className="sub">{t.description}</div></div>
                <span className="chev">›</span>
              </div>
            ))}
          </div>
        </Sheet>
      )}
      {open && (open.kind === 'transfer_certificate'
        ? <CertificateEditor ctx={ctx} doc={open} onClose={() => setOpen(null)} onSaved={load} />
        : <Editor ctx={ctx} doc={open} onClose={() => setOpen(null)} onSaved={load} />)}
    </>
  );
}

function Editor({ ctx, doc, onClose, onSaved }) {
  const { notify, session, isSuper } = ctx;
  const [d, setD] = useState(doc);
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState(false);
  const [about, setAbout] = useState('');
  const [sending, setSending] = useState(false);
  const html = useMemo(() => letterHtml(parseLetter(d.body)), [d.body]);
  const set = (k) => (e) => setD({ ...d, [k]: e.target.value });

  async function save(quiet) {
    const row = { title: d.title, recipient: d.recipient || null, doc_date: d.doc_date || null, body: d.body };
    const r = d.id ? await supabase.from('documents').update(row).eq('id', d.id).select('*').single()
      : await supabase.from('documents').insert({ ...row, created_by: session.user.id }).select('*').single();
    if (r.error) { notify(r.error.message); return null; }
    setD(r.data);
    if (!quiet) notify('Saved ✓');
    onSaved();
    return r.data;
  }
  const pdf = () => letterPdf({ title: d.title, date: d.doc_date, recipient: d.recipient, body: d.body });
  async function download() {
    setBusy('Making the PDF…');
    try { await save(true); saveBlob(await pdf(), `${safeName(d.title)}.pdf`); } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function draft() {
    if (!about.trim()) return notify('Say what the letter is about.');
    setBusy('Gemini is writing…');
    try {
      const r = await wa({ action: 'ai.letter', description: about, facts: [d.recipient && `Addressed to: ${d.recipient}`, d.title && `Title: ${d.title}`].filter(Boolean).join('. ') });
      setD({ ...d, body: r.text, title: d.title || about.slice(0, 60) });
      setAsk(false);
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function toLibrary() {
    setBusy('Saving to School PDFs…');
    try {
      await save(true);
      const blob = await pdf();
      const name = `${safeName(d.title)}.pdf`;
      const path = `files/${Date.now()}-${name.replace(/[^\w.-]+/g, '_')}`;
      const up = await supabase.storage.from('finance').upload(path, blob, { contentType: 'application/pdf' });
      if (up.error) throw up.error;
      const ins = await supabase.from('school_files').insert({ name, path, size: blob.size, created_by: session.user.id });
      if (ins.error) throw ins.error;
      notify('Added to School PDFs ✓ — attach it to any parent message.');
      onSaved();
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function remove() {
    if (!window.confirm('Delete this letter? It cannot be brought back.')) return;
    const { data: gone, error } = await supabase.from('documents').delete().eq('id', d.id).select('id');
    if (error) return notify(error.message);
    if (!gone?.length) return notify('Only a super admin can delete documents.');
    onSaved(); onClose();
  }

  return (
    <Sheet title={d.id ? 'Letter' : 'New letter'} onClose={onClose} wide>
      <div className="doc-grid">
        <div>
          <label className="field"><span>Title (printed in capitals, optional)</span><input value={d.title} onChange={set('title')} placeholder="e.g. Notice of resumption" /></label>
          <div className="two">
            <label className="field"><span>Date</span><input type="date" value={d.doc_date || ''} onChange={set('doc_date')} /></label>
            <label className="field"><span>To (optional)</span><input value={d.recipient || ''} onChange={set('recipient')} placeholder="e.g. All parents" /></label>
          </div>
          {ask ? (
            <div className="card pad">
              <b>✨ What should the letter say?</b>
              <label className="field" style={{ marginTop: 8 }}><textarea value={about} onChange={(e) => setAbout(e.target.value)} placeholder="e.g. Tell parents the school resumes on 6 January, fees policy 60% before resumption, new uniform rules" style={{ minHeight: 80 }} /></label>
              <div className="two"><button className="btn btn-soft" onClick={() => setAsk(false)}>Cancel</button><button className="btn btn-primary" disabled={!!busy} onClick={draft}>{busy || 'Write it'}</button></div>
            </div>
          ) : <button className="btn btn-soft" style={{ marginBottom: 14 }} onClick={() => setAsk(true)}>✨ Write with Gemini</button>}
          <label className="field"><span>Letter</span><textarea className="wa-edit" rows={16} value={d.body} onChange={set('body')} placeholder={'Dear Parents,\n\n…\n\nYours faithfully,\nThe Proprietress'} /></label>
          <p className="note" style={{ textAlign: 'left', marginTop: -12 }}>{HELP}</p>
        </div>
        <div className="paper" aria-label="Preview">
          <img src="./letterhead.png" alt="" />
          <div className="paper-body">
            {d.doc_date && <p className="r">{longDate(d.doc_date).replace(/^\w+, /, '')}</p>}
            {d.recipient && <p>{d.recipient}</p>}
            {d.title && <h4>{d.title.toUpperCase()}</h4>}
            {/* letterHtml escapes the text; only <b>, lists and tables are produced */}
            <div dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        </div>
      </div>
      <div className="doc-actions">
        <button className="btn btn-soft" disabled={!!busy} onClick={() => save(false)}>Save</button>
        <button className="btn btn-primary" disabled={!!busy || !d.body.trim()} onClick={download}>{busy || '⬇ PDF for printing'}</button>
        {ctx.has('finance') && <button className="btn btn-primary" disabled={!!busy || !d.body.trim()} onClick={async () => { if (await save(true)) setSending(true); }}>Send on WhatsApp</button>}
      </div>
      <p className="note">
        <button className="link" disabled={!!busy || !d.body.trim()} onClick={toLibrary}>Add to School PDFs (to send to many parents)</button>
        {d.id && isSuper && <> · <button className="link danger" onClick={remove}>Delete</button></>}
      </p>
      <SentLog ctx={ctx} doc={d} />
      {sending && <SendDoc ctx={ctx} doc={d} pdf={pdf} onClose={() => setSending(false)} onSent={(next) => { setD(next); onSaved(); }} />}
    </Sheet>
  );
}

function SendDoc({ ctx, doc, pdf, onClose, onSent, familyId = null, caption: firstCaption = null }) {
  const { notify } = ctx;
  const [mode, setMode] = useState('family');
  const [q, setQ] = useState('');
  const [families, setFamilies] = useState([]);
  const [fam, setFam] = useState(null);
  const [both, setBoth] = useState(true);
  const [phone, setPhone] = useState('');
  const [caption, setCaption] = useState(firstCaption || `Please find attached: ${doc.title || 'a letter from Unique Star International School'}.`);
  const [settings, setSettings] = useState({});
  const [busy, setBusy] = useState('');
  useEffect(() => {
    loadSettings().then(setSettings).catch(() => {});
    supabase.from('families').select('id, surname, mother_phone, father_phone, students(first_name, surname)').order('surname').then(({ data }) => {
      setFamilies(data || []);
      if (familyId) setFam((data || []).find((f) => f.id === familyId) || null);
    });
  }, [familyId]);
  const found = q ? families.filter((f) => `${f.surname} ${(f.students || []).map(fullName).join(' ')}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  const to = mode === 'family' ? recipients(fam, both ? 'both' : 'main').map((r) => r.phone)
    : mode === 'proprietress' ? [settings.proprietress_phone].filter(Boolean) : [phone].filter((p) => p.replace(/\D/g, '').length >= 10);

  async function send() {
    if (!to.length) return notify('Choose who gets it.');
    setBusy('Sending…');
    try {
      const base64 = await blobToBase64(await pdf());
      const log = [];
      for (const p of to) {
        const r = await wa({ action: 'send', phone: p, text: caption || undefined, family_id: fam?.id || null, kind: 'document',
          attachments: [{ base64, fileName: `${safeName(doc.title)}.pdf`, mimetype: 'application/pdf' }] });
        log.push({ at: new Date().toISOString(), to: mode === 'family' ? fam?.surname : mode === 'proprietress' ? (settings.proprietress_name || 'Proprietress') : 'Number', phone: p, path: r?.files?.[0]?.path || null });
      }
      // the document remembers every time it was sent, with the copy of the PDF that went
      if (doc.id) {
        const { data: next } = await supabase.from('documents').update({ sent_at: new Date().toISOString(), sent_log: [...(doc.sent_log || []), ...log] })
          .eq('id', doc.id).select('*').single();
        if (next) onSent?.(next);
      }
      notify('Sent and saved ✓'); onClose();
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  return (
    <Sheet title="Send the PDF on WhatsApp" onClose={onClose}>
      <div className="choice" style={{ marginBottom: 14 }}>
        {[['family', 'A family'], ['proprietress', settings.proprietress_name || 'Proprietress'], ['number', 'A number']].map(([k, l]) => <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}
      </div>
      {mode === 'family' && (fam ? (
        <div className="row" style={{ cursor: 'default' }}>
          <div className="main"><div className="name">{fam.surname}</div><div className="sub">{recipients(fam, both ? 'both' : 'main').map((r) => r.phone).join(', ') || 'No WhatsApp number'}</div></div>
          <button className="link" onClick={() => setFam(null)}>Change</button>
        </div>
      ) : (
        <>
          <input className="search" autoFocus type="search" placeholder="🔍  Parent or child" value={q} onChange={(e) => setQ(e.target.value)} />
          {found.map((f) => <div key={f.id} className="row" onClick={() => setFam(f)}><div className="main"><div className="name">{f.surname}</div><div className="sub">{(f.students || []).map((s) => s.first_name).filter(Boolean).join(', ')}</div></div></div>)}
        </>
      ))}
      {mode === 'family' && fam?.mother_phone && fam?.father_phone && <label className="check"><input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} /> Both parents</label>}
      {mode === 'number' && <label className="field"><span>WhatsApp number</span><input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 000 0000" /></label>}
      <label className="field"><span>Message with it</span><textarea value={caption} onChange={(e) => setCaption(e.target.value)} style={{ minHeight: 70 }} /></label>
      <button className="btn btn-primary" disabled={!!busy || !to.length} onClick={send}>{busy || 'Send'}</button>
    </Sheet>
  );
}

/** When and to whom a document went, with the copy of each PDF that was sent. */
function SentLog({ ctx, doc }) {
  const log = doc.sent_log || [];
  if (!log.length) return null;
  async function open(path) {
    const { data, error } = await supabase.storage.from('finance').createSignedUrl(path, 600);
    if (error) return ctx.notify(error.message);
    window.open(data.signedUrl, '_blank', 'noopener');
  }
  return (
    <>
      <div className="section-title">Sent</div>
      <div className="card">
        {[...log].reverse().map((l, i) => (
          <div key={i} className="row" style={{ cursor: 'default' }}>
            <div className="main"><div className="name">{l.to || 'WhatsApp'}</div><div className="sub">{new Date(l.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · +{String(l.phone || '').replace(/\D/g, '')}</div></div>
            {l.path && ctx.has('finance') && <button className="link" onClick={() => open(l.path)}>PDF sent</button>}
          </div>
        ))}
      </div>
    </>
  );
}

function SchoolFiles({ ctx, files, onChanged }) {
  const { notify, session } = ctx;
  const [busy, setBusy] = useState('');
  async function upload(e) {
    const list = [...e.target.files];
    e.target.value = '';
    for (const [i, f] of list.entries()) {
      if (f.type !== 'application/pdf') { notify(`${f.name} is not a PDF.`); continue; }
      setBusy(`Uploading ${i + 1} of ${list.length}…`);
      const path = `files/${Date.now()}-${f.name.replace(/[^\w.-]+/g, '_')}`;
      const up = await supabase.storage.from('finance').upload(path, f, { contentType: 'application/pdf' });
      if (up.error) { notify(up.error.message); continue; }
      const ins = await supabase.from('school_files').insert({ name: f.name, path, size: f.size, created_by: session.user.id });
      if (ins.error) notify(ins.error.message);
    }
    setBusy('');
    onChanged();
  }
  async function openFile(f) {
    const { data, error } = await supabase.storage.from('finance').createSignedUrl(f.path, 600);
    if (error) return notify(error.message);
    window.open(data.signedUrl, '_blank', 'noopener');
  }
  async function remove(f) {
    if (!window.confirm(`Delete ${f.name}? Messages that attach it will stop including it.`)) return;
    await supabase.storage.from('finance').remove([f.path]);
    const { error } = await supabase.from('school_files').delete().eq('id', f.id);
    if (error) return notify(error.message);
    onChanged();
  }
  return (
    <>
      <p className="hello">PDFs that go to many parents: the end-of-term newsletter, fee schedules, calendars. Upload them once, then tick them in any message in <b>Parent messages</b>.</p>
      <div className="card">
        {!files.length && <div className="empty">No PDFs yet.</div>}
        {files.map((f) => (
          <div key={f.id} className="row" onClick={() => openFile(f)}>
            <span className="i-doc">📎</span>
            <div className="main"><div className="name">{f.name}</div><div className="sub">{f.size ? `${Math.round(f.size / 1024)} KB · ` : ''}{new Date(f.created_at).toLocaleDateString('en-GB')}</div></div>
            <button className="link danger" onClick={(e) => { e.stopPropagation(); remove(f); }} aria-label={`Delete ${f.name}`}>✕</button>
          </div>
        ))}
      </div>
      <label className="btn btn-primary fab">{busy || '＋ Upload PDFs'}<input type="file" accept="application/pdf" multiple hidden onChange={upload} disabled={!!busy} /></label>
    </>
  );
}

// ------------------------------------------------------------------ transfer certificate
const today = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
const STUDENT_COLS = 'id, surname, first_name, other_names, sex, date_of_birth, reg_no, photo_path, family_id, active, classes(name, print_label, next_class, sort_order, section), families(surname, father_name, mother_name)';

function PickPupil({ onPick, onClose }) {
  const [all, setAll] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    supabase.from('students').select(STUDENT_COLS).then(({ data }) => setAll((data || []).sort((a, b) =>
      (b.active - a.active) || (a.classes?.sort_order ?? 99) - (b.classes?.sort_order ?? 99) || fullName(a).localeCompare(fullName(b)))));
  }, []);
  const found = (all || []).filter((s) => !q || `${fullName(s)} ${s.classes?.name || ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
  return (
    <Sheet title="Transfer certificate for…" onClose={onClose}>
      <input className="search" autoFocus type="search" placeholder="🔍  Child's name or class" value={q} onChange={(e) => setQ(e.target.value)} />
      {!all ? <div className="loading">Loading…</div> : (
        <div className="card">
          {!found.length && <div className="empty">No child found.</div>}
          {found.map((s) => (
            <div key={s.id} className="row" onClick={() => onPick(s)}>
              <div className="main"><div className="name">{pupilName(s)}</div><div className="sub">{s.classes?.name}{s.active ? '' : ' · left'}</div></div>
              <span className="chev">›</span>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

function CertificateEditor({ ctx, doc, onClose, onSaved }) {
  const { notify, session, isSuper } = ctx;
  const [d, setD] = useState(doc);
  const [f, setF] = useState(doc.data?.student_id ? doc.data : null);
  const [student, setStudent] = useState(null);
  const [photoUrl, setPhotoUrl] = useState(null);
  const [classes, setClasses] = useState([]);
  const [busy, setBusy] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    supabase.from('classes').select('name, sort_order').order('sort_order').then(({ data }) => setClasses((data || []).map((c) => c.name)));
    if (doc.data?.student_id) supabase.from('students').select(STUDENT_COLS).eq('id', doc.data.student_id).maybeSingle().then(({ data }) => setStudent(data));
  }, [doc]);
  useEffect(() => {
    setPhotoUrl(null);
    if (student?.photo_path) signedUrls([student.photo_path]).then((m) => setPhotoUrl(m[student.photo_path] || null));
  }, [student?.photo_path]);

  async function start(st) {
    setBusy('Filling in…');
    try {
      const [settings, terms, existing] = await Promise.all([
        loadSettings().catch(() => ({})),
        supabase.from('terms').select('*').order('session').order('name').then((r) => r.data || []),
        supabase.from('documents').select('data').eq('kind', 'transfer_certificate').then((r) => (r.data || []).map((x) => x.data?.serial)),
      ]);
      const termId = await feesTermId(settings, terms);
      const status = st.family_id && termId
        ? (await supabase.from('fee_followup_status').select('balance').eq('family_id', st.family_id).eq('term_id', termId).maybeSingle()).data : null;
      const term = terms.find((t) => t.is_current) || terms.find((t) => t.id === termId);
      setStudent(st);
      setF(tcDefaults({
        student: st, family: st.families, cls: st.classes, term, balance: status ? status.balance : null, settings,
        serial: nextSerial(existing, new Date().getFullYear()), today: today(),
      }));
    } catch (e) { notify(e.message); }
    setBusy('');
  }

  if (!f) return busy ? <Sheet title="Transfer certificate" onClose={onClose}><div className="loading">{busy}</div></Sheet> : <PickPupil onPick={start} onClose={onClose} />;

  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  // a plain function, not a component: an inner component would remount and lose focus on every key
  const field = (k, label, { type = 'text', list, hint } = {}) => (
    <label className="field"><span>{label}</span><input type={type} list={list} value={f[k] || ''} onChange={set(k)} />{hint && <small className="hint">{hint}</small>}</label>
  );
  const showPhoto = f.photo && !!student?.photo_path;

  async function save(quiet) {
    if (!f.serial?.trim()) { notify('Give the certificate a number.'); return null; }
    const row = { kind: 'transfer_certificate', title: tcTitle(f), recipient: null, doc_date: f.issue_date || null, body: '', data: f, student_id: f.student_id };
    const r = d.id ? await supabase.from('documents').update(row).eq('id', d.id).select('*').single()
      : await supabase.from('documents').insert({ ...row, created_by: session.user.id }).select('*').single();
    if (r.error) { notify(r.error.code === '23505' ? `Certificate number ${f.serial} is already used. Change the number.` : r.error.message); return null; }
    setD(r.data);
    if (!quiet) notify('Saved ✓');
    onSaved();
    return r.data;
  }
  async function pdf() {
    let photo = null;
    if (showPhoto) {
      const dl = await supabase.storage.from('photos').download(student.photo_path);
      if (dl.data) photo = await blobToDataUrl(dl.data);
    }
    return transferCertificatePdf(f, { photo });
  }
  const fileName = `Transfer certificate - ${(f.pupil_name || 'pupil').replace(/[\\/:*?"<>|]/g, '-')}.pdf`;
  async function download() {
    setBusy('Making the PDF…');
    try { if (await save(true)) saveBlob(await pdf(), fileName); } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function send() { if (await save(true)) setSending(true); }
  async function remove() {
    if (!window.confirm(`Delete certificate ${f.serial}? It cannot be brought back.`)) return;
    const { data: gone, error } = await supabase.from('documents').delete().eq('id', d.id).select('id');
    if (error) return notify(error.message);
    if (!gone?.length) return notify('Only a super admin can delete documents.');
    onSaved(); onClose();
  }

  return (
    <Sheet title={`Transfer certificate${f.serial ? ` · ${f.serial}` : ''}`} onClose={onClose} wide>
      <div className="doc-grid">
        <div>
          <div className="two">{field('serial', 'Certificate No.')}{field('issue_date', 'Date of issue', { type: 'date' })}</div>

          <div className="section-title">Pupil</div>
          {field('pupil_name', 'Full name')}
          <div className="two">
            <label className="field"><span>Sex</span><select value={f.sex || ''} onChange={set('sex')}><option value="">—</option><option>Female</option><option>Male</option></select></label>
            {field('date_of_birth', 'Date of birth', { type: 'date', hint: f.date_of_birth ? null : 'Not on record: please type it in' })}
          </div>
          {field('parent', 'Parent / guardian')}
          <div className="two">{field('nationality', 'Nationality')}{field('state_of_origin', 'State of origin')}</div>
          {field('reg_no', 'Admission / Reg. No.')}

          <div className="section-title">At Unique Star</div>
          <div className="two">{field('admission_date', 'Date of admission', { type: 'date' })}{field('admission_class', 'Class admitted into', { list: 'tc-classes' })}</div>
          <div className="two">{field('last_class', 'Class last attended', { list: 'tc-classes' })}{field('last_term', 'Term and session')}</div>
          <div className="two">{field('leaving_date', 'Date of leaving', { type: 'date' })}{field('promoted_to', 'Qualified for promotion to', { list: 'tc-classes' })}</div>

          <div className="section-title">Report</div>
          {field('reason', 'Reason for leaving', { list: 'tc-reasons' })}
          {field('fees', 'School fees', { hint: 'Filled in from Finance; change it if needed' })}
          {field('conduct', 'Conduct and character', { list: 'tc-conduct' })}
          <label className="field"><span>Remarks (optional)</span><textarea value={f.remarks || ''} onChange={set('remarks')} style={{ minHeight: 60 }} /></label>

          <div className="section-title">Signed by</div>
          <div className="two">{field('signed_by', 'Name')}{field('signed_title', 'Title')}</div>
          {student?.photo_path && <label className="check"><input type="checkbox" checked={!!f.photo} onChange={set('photo')} /> Print the child's passport photo</label>}

          <datalist id="tc-classes">{classes.map((c) => <option key={c} value={c} />)}<option value="Not applicable" /></datalist>
          <datalist id="tc-reasons">{TC_REASONS.map((r) => <option key={r} value={r} />)}</datalist>
          <datalist id="tc-conduct">{TC_CONDUCT.map((r) => <option key={r} value={r} />)}</datalist>
        </div>
        <TcPreview f={f} photoUrl={showPhoto ? photoUrl : null} />
      </div>
      <div className="doc-actions">
        <button className="btn btn-soft" disabled={!!busy} onClick={() => save(false)}>Save</button>
        <button className="btn btn-primary" disabled={!!busy} onClick={download}>{busy || '⬇ PDF for printing'}</button>
        {ctx.has('finance') && <button className="btn btn-primary" disabled={!!busy} onClick={send}>Send on WhatsApp</button>}
      </div>
      {d.id && isSuper && <p className="note"><button className="link danger" onClick={remove}>Delete</button></p>}
      <SentLog ctx={ctx} doc={d} />
      {sending && <SendDoc ctx={ctx} doc={{ ...d, title: fileName.replace(/\.pdf$/, '') }} pdf={pdf} familyId={student?.family_id || null} onSent={(next) => { setD(next); onSaved(); }}
        caption={`Please find attached the transfer certificate for ${f.pupil_name}.`} onClose={() => setSending(false)} />}
    </Sheet>
  );
}

/** The certificate as it will print (same layout as transferCertificatePdf). */
function TcPreview({ f, photoUrl }) {
  return (
    <div className="tc" aria-label="Preview">
      <div className="tc-page">
        <img className="tc-mark" src="./watermark.jpg" alt="" />
        <div className="tc-in">
          <img className="tc-crest" src="./icon-512.png" alt="" />
          <div className="tc-school">UNIQUE STAR INTERNATIONAL SCHOOL</div>
          <div className="tc-addr">Elijiji Estate, Off East/West Road, Near Orian Hotel, Rumuodara, Port Harcourt<br />www.uniquestarschools.com</div>
          <div className="tc-motto">Creativity through Knowledge</div>
          <div className="tc-rule" />
          <div className="tc-title">TRANSFER CERTIFICATE</div>
          <div className="tc-orn"><span />◆<span /></div>
          <div className="tc-meta"><span>Certificate No. <b>{f.serial}</b></span><span>Date of issue: <b>{f.issue_date ? longDate(f.issue_date).replace(/^\w+, /, '') : ''}</b></span></div>
          <div className="tc-lead">
            <p>{tcStatement(f).map((r, i) => (r.bold ? <b key={i}>{r.text}</b> : <React.Fragment key={i}>{r.text}</React.Fragment>))}</p>
            {photoUrl && <img src={photoUrl} alt="" />}
          </div>
          <table className="tc-rows"><tbody>
            {tcRows(f).map((r) => <tr key={r.label}><th>{r.label}</th><td><b>{r.value}</b>{r.words && <i>{r.words}</i>}</td></tr>)}
          </tbody></table>
          <div className="tc-close">{tcClosing(f)}</div>
          <div className="tc-sign">
            <div><b>&nbsp;</b><span>{f.teacher_title || 'Class Teacher'}</span></div>
            <div className="tc-stamp">SCHOOL<br />STAMP</div>
            <div><b>{f.signed_by || ' '}</b><span>{f.signed_title || 'Proprietress'}</span></div>
          </div>
        </div>
        <div className="tc-foot">Not valid without the school stamp and an authorised signature. Any alteration renders this certificate invalid.</div>
      </div>
    </div>
  );
}
