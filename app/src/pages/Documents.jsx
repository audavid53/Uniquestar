import React, { useEffect, useMemo, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { letterHtml, parseLetter } from '../lib/letter.js';
import { longDate, recipients } from '../lib/messages.js';
import { loadSettings, wa } from '../lib/financeData.js';
import { blobToBase64, letterPdf } from '../lib/pdf.js';
import { saveBlob } from '../lib/docx.js';
import { Sheet } from './Finance.jsx';

const HELP = 'Blank line = new paragraph · **bold** · "- " bullet · "1. " numbered · | a | b | table';
const safeName = (s) => String(s || 'Letter').replace(/[\\/:*?"<>|]/g, '-').slice(0, 80);

export default function Documents({ ctx }) {
  const { notify } = ctx;
  const [docs, setDocs] = useState(null);
  const [files, setFiles] = useState([]);
  const [open, setOpen] = useState(null);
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
          <p className="hello">Write a letter on the school letterhead, then download the PDF for printing or send it on WhatsApp.</p>
          <div className="card">
            {!docs.length && <div className="empty">No letters yet.</div>}
            {docs.map((d) => (
              <div key={d.id} className="row" onClick={() => setOpen(d)}>
                <span className="i-doc">📄</span>
                <div className="main"><div className="name">{d.title || 'Untitled'}</div><div className="sub">{d.recipient ? `${d.recipient} · ` : ''}{longDate(d.doc_date)}</div></div>
                <span className="chev">›</span>
              </div>
            ))}
          </div>
          <button className="btn btn-primary fab" onClick={() => setOpen({ title: '', recipient: '', body: '', doc_date: new Date().toISOString().slice(0, 10) })}>＋ New letter</button>
        </>
      ) : <SchoolFiles ctx={ctx} files={files} onChanged={load} />}
      {open && <Editor ctx={ctx} doc={open} onClose={() => setOpen(null)} onSaved={load} />}
    </>
  );
}

function Editor({ ctx, doc, onClose, onSaved }) {
  const { notify, session } = ctx;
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
    if (!window.confirm('Delete this letter?')) return;
    const { error } = await supabase.from('documents').delete().eq('id', d.id);
    if (error) return notify(error.message);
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
        <button className="btn btn-primary" disabled={!!busy || !d.body.trim()} onClick={() => setSending(true)}>Send on WhatsApp</button>
      </div>
      <p className="note">
        <button className="link" disabled={!!busy || !d.body.trim()} onClick={toLibrary}>Add to School PDFs (to send to many parents)</button>
        {d.id && <> · <button className="link danger" onClick={remove}>Delete</button></>}
      </p>
      {sending && <SendDoc ctx={ctx} doc={d} pdf={pdf} onClose={() => setSending(false)} />}
    </Sheet>
  );
}

function SendDoc({ ctx, doc, pdf, onClose }) {
  const { notify } = ctx;
  const [mode, setMode] = useState('family');
  const [q, setQ] = useState('');
  const [families, setFamilies] = useState([]);
  const [fam, setFam] = useState(null);
  const [both, setBoth] = useState(false);
  const [phone, setPhone] = useState('');
  const [caption, setCaption] = useState(`Please find attached: ${doc.title || 'a letter from Unique Star International School'}.`);
  const [settings, setSettings] = useState({});
  const [busy, setBusy] = useState('');
  useEffect(() => {
    loadSettings().then(setSettings).catch(() => {});
    supabase.from('families').select('id, surname, mother_phone, father_phone, students(first_name, surname)').order('surname').then(({ data }) => setFamilies(data || []));
  }, []);
  const found = q ? families.filter((f) => `${f.surname} ${(f.students || []).map(fullName).join(' ')}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  const to = mode === 'family' ? recipients(fam, both ? 'both' : 'main').map((r) => r.phone)
    : mode === 'proprietress' ? [settings.proprietress_phone].filter(Boolean) : [phone].filter((p) => p.replace(/\D/g, '').length >= 10);

  async function send() {
    if (!to.length) return notify('Choose who gets it.');
    setBusy('Sending…');
    try {
      const base64 = await blobToBase64(await pdf());
      for (const p of to) {
        await wa({ action: 'send', phone: p, text: caption || undefined, family_id: fam?.id || null, kind: 'document',
          attachments: [{ base64, fileName: `${safeName(doc.title)}.pdf`, mimetype: 'application/pdf' }] });
      }
      notify('Sent ✓'); onClose();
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
