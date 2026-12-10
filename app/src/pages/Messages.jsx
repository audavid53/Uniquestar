import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { RESUME_PCT } from '../lib/fees.js';
import { PLACEHOLDERS, familyVars, forRecipient, naira, recipients, renderTemplate, unknownPlaceholders } from '../lib/messages.js';
import { billFor, childrenOf, feesTermId, loadSettings, termWord, useFinance, wa } from '../lib/financeData.js';
import { blobToBase64, feesBreakdownPdf } from '../lib/pdf.js';
import { Sheet } from './Finance.jsx';
import { CatchUpButton } from '../components/WhatsAppCatchUp.jsx';
import ResultsReady from '../components/ResultsReady.jsx';

const CATEGORIES = { fees: 'School fees', end_of_term: 'End of term / year', general: 'General', events: 'Events' };
const AUDIENCES = [
  ['all', 'All families'], ['owing', 'Owing'], ['lastterm', 'Owe last term'], ['below', `Below ${RESUME_PCT}%`], ['class', 'One class'], ['pick', 'Choose families'],
];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export default function Messages({ ctx }) {
  const { notify, terms } = ctx;
  const [templates, setTemplates] = useState(null);
  const [files, setFiles] = useState([]);
  const [editing, setEditing] = useState(null);
  const [sending, setSending] = useState(null);
  const [tab, setTab] = useState('library');
  const [settings, setSettings] = useState(null);
  const [termId, setTermId] = useState(null);

  async function load() {
    const [t, f] = await Promise.all([
      supabase.from('comm_templates').select('*').eq('active', true).order('sort_order').order('name'),
      supabase.from('school_files').select('*').order('created_at', { ascending: false }),
    ]);
    if (t.error) return notify(t.error.message);
    setTemplates(t.data); setFiles(f.data || []);
  }
  useEffect(() => { load(); loadSettings().then(async (s) => { setSettings(s); setTermId(await feesTermId(s, terms)); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { data } = useFinance(termId, terms);

  if (!templates || !settings) return <div className="loading">Loading…</div>;
  if (sending) return <SendFlow ctx={ctx} template={sending} files={files} data={data} settings={settings} onBack={() => setSending(null)} />;

  const groups = {};
  for (const t of templates) (groups[t.category] ||= []).push(t);
  // sending results reads every class's marks (admins) and logs them (finance): super admins, or an admin with the finance duty
  const canResults = ctx.isSuper || (ctx.isAdmin && (ctx.duties || []).includes('finance'));
  const resultsTpl = templates.find((t) => t.key === 'results_ready');
  const TABS = [['library', '📚 Library'], ['results', '📄 Results'], ['history', '🕑 Sent & received']];
  return (
    <>
      <div className="pills">
        {TABS.map(([k, l]) => <button key={k} className={`pill ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'results' ? (canResults
        ? <ResultsReady ctx={ctx} data={data} settings={settings} template={resultsTpl} />
        : <div className="empty">Sending results needs a super administrator (it reads every class's marks).</div>)
        : tab === 'history' ? <HistoryLog ctx={ctx} data={data} /> : (
        <>
          <p className="hello">Pick a message, check it, and send it to parents from the school's WhatsApp. Each parent gets their own name, children and figures.</p>
          {Object.entries(groups).map(([cat, list]) => (
            <div key={cat}>
              <div className="section-title">{CATEGORIES[cat] || cat}</div>
              {list.map((t) => (
                <div key={t.id} className="card pad tpl-card">
                  <div className="tpl-top">
                    <b>{t.name}</b>
                    {t.use_ai && <span className="tag">✨ Gemini</span>}
                    {(t.attachments || []).length > 0 && <span className="tag">📎 {t.attachments.length}</span>}
                  </div>
                  {t.description && <p className="sub">{t.description}</p>}
                  <div className="two" style={{ marginTop: 10 }}>
                    <button className="btn btn-soft" onClick={() => setEditing(t)}>Edit</button>
                    <button className="btn btn-primary" onClick={() => (t.key === 'results_ready' ? setTab('results') : setSending(t))}>Send…</button>
                  </div>
                </div>
              ))}
            </div>
          ))}
          <button className="btn btn-primary fab" onClick={() => setEditing({ name: '', category: 'general', body: '', attachments: [], use_ai: false })}>＋ New message type</button>
        </>
      )}
      {editing && <TemplateEditor ctx={ctx} template={editing} files={files} data={data} settings={settings}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ library entry
function TemplateEditor({ ctx, template, files, data, settings, onClose, onSaved }) {
  const { notify, session } = ctx;
  const [t, setT] = useState({ ...template, attachments: template.attachments || [] });
  const [describe, setDescribe] = useState('');
  const [busy, setBusy] = useState('');
  const body = useRef(null);
  const isNew = !template.id;
  const unknown = unknownPlaceholders(t.body);

  const sample = useMemo(() => {
    if (!data?.rows.length) return '';
    const row = data.rows.find((r) => r.balance > 0) || data.rows[0];
    const fam = data.families[row.family_id] || {};
    return renderTemplate(t.body, familyVars({
      family: fam, to: recipients(fam)[0]?.to, children: childrenOf(data, row.family_id), calc: billFor(data, row), term: data.term,
      previousTerm: data.previousTerm, nextTerm: data.nextTerm, settings, attachments: attachmentLabels(t.attachments, files, true),
    }));
  }, [t.body, t.attachments, data, settings, files]);

  function insert(key) {
    const el = body.current;
    const at = el ? el.selectionStart : t.body.length;
    const next = `${t.body.slice(0, at)}{{${key}}}${t.body.slice(at)}`;
    setT({ ...t, body: next });
    setTimeout(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = at + key.length + 4; } }, 0);
  }
  async function draft() {
    if (!describe.trim()) return notify('Describe the message first.');
    setBusy('Gemini is writing…');
    try {
      const r = await wa({ action: 'ai.template', description: describe, placeholders: Object.keys(PLACEHOLDERS) });
      setT({ ...t, name: t.name || r.name, description: t.description || r.description || describe, body: r.body, ai_skill: r.skill });
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function save() {
    if (!t.name.trim() || !t.body.trim()) return notify('Give it a name and a message.');
    const row = { name: t.name.trim(), category: t.category, description: t.description || null, body: t.body, use_ai: !!t.use_ai,
      ai_skill: t.ai_skill || null, attachments: t.attachments, updated_by: session.user.id };
    const r = isNew ? await supabase.from('comm_templates').insert(row) : await supabase.from('comm_templates').update(row).eq('id', t.id);
    if (r.error) return notify(r.error.message);
    notify('Saved ✓'); onSaved();
  }
  async function remove() {
    if (!window.confirm(`Remove “${t.name}” from the library?`)) return;
    const { error } = await supabase.from('comm_templates').update({ active: false }).eq('id', t.id);
    if (error) return notify(error.message);
    onSaved();
  }
  const has = (a) => t.attachments.some((x) => x.type === a.type && (x.file_id || null) === (a.file_id || null));
  const toggle = (a) => setT({ ...t, attachments: has(a) ? t.attachments.filter((x) => !(x.type === a.type && (x.file_id || null) === (a.file_id || null))) : [...t.attachments, a] });
  const setOnly = (a, only) => setT({ ...t, attachments: t.attachments.map((x) => (x.type === a.type && x.file_id === a.file_id ? { ...x, only } : x)) });

  return (
    <Sheet title={isNew ? 'New message type' : t.name} onClose={onClose} wide>
      {isNew && (
        <div className="card pad">
          <b>✨ Let Gemini draft it</b>
          <label className="field" style={{ marginTop: 8 }}><textarea value={describe} onChange={(e) => setDescribe(e.target.value)} placeholder="e.g. Invite parents to the Christmas carol on 18 December at 10am, children wear red" style={{ minHeight: 70 }} /></label>
          <button className="btn btn-soft" disabled={!!busy} onClick={draft}>{busy || 'Draft it'}</button>
        </div>
      )}
      <div className="two">
        <label className="field"><span>Name</span><input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></label>
        <label className="field"><span>Kind</span><select value={t.category} onChange={(e) => setT({ ...t, category: e.target.value })}>
          {Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      <label className="field"><span>What it is for</span><input value={t.description || ''} onChange={(e) => setT({ ...t, description: e.target.value })} /></label>
      <label className="field"><span>Message</span><textarea ref={body} className="wa-edit" value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} rows={14} /></label>
      {unknown.length > 0 && <div className="banner warn">The app does not know {unknown.map((u) => `{{${u}}}`).join(', ')}; those lines will be left out.</div>}
      <details className="chips-box"><summary>Insert a family detail</summary>
        <div className="chips">{Object.entries(PLACEHOLDERS).map(([k, help]) => <button key={k} className="chip" title={help} onClick={() => insert(k)}>{k.replace(/_/g, ' ')}</button>)}</div>
        <p className="note" style={{ textAlign: 'left' }}>A line whose detail is empty for a family (for example no discount) is left out of their message.</p>
      </details>

      <label className="check" style={{ marginTop: 12 }}><input type="checkbox" checked={!!t.use_ai} onChange={(e) => setT({ ...t, use_ai: e.target.checked })} /> ✨ Gemini writes each family's message from these instructions</label>
      {t.use_ai && <label className="field"><span>Instructions for Gemini (the skill)</span><textarea value={t.ai_skill || ''} onChange={(e) => setT({ ...t, ai_skill: e.target.value })} rows={7} /></label>}

      <div className="section-title">Attach PDFs</div>
      <label className="check"><input type="checkbox" checked={has({ type: 'fees_breakdown' })} onChange={() => toggle({ type: 'fees_breakdown', label: 'Your Personal Fees Breakdown' })} /> Each family's personal fees breakdown</label>
      {files.map((f) => {
        const a = { type: 'file', file_id: f.id, label: f.name.replace(/\.pdf$/i, '') };
        const on = t.attachments.find((x) => x.file_id === f.id);
        return (
          <div key={f.id}>
            <label className="check"><input type="checkbox" checked={!!on} onChange={() => toggle(a)} /> {f.name}</label>
            {on && (
              <div className="attach-opts">
                <input value={on.label || ''} onChange={(e) => setT({ ...t, attachments: t.attachments.map((x) => (x.file_id === f.id ? { ...x, label: e.target.value } : x)) })} aria-label="Name in the message" />
                <label><input type="checkbox" checked={on.only === 'combined'} onChange={(e) => setOnly(on, e.target.checked ? 'combined' : null)} /> only families with JSS 3 / SS 3</label>
              </div>
            )}
          </div>
        );
      })}
      {!files.length && <p className="note" style={{ textAlign: 'left' }}>Upload the newsletter and fee schedules under <b>Letters &amp; documents → School PDFs</b> to attach them here.</p>}
      {t.attachments.length > 1 && <p className="note" style={{ textAlign: 'left' }}>PDFs are sent in the order ticked: {attachmentLabels(t.attachments, files, true).join(' → ')}</p>}

      {sample && <><div className="section-title">How it looks for one family</div><pre className="wa-bubble">{sample}</pre></>}
      <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={save}>Save</button>
      {!isNew && !t.key && <p className="note"><button className="link danger" onClick={remove}>Remove from library</button></p>}
    </Sheet>
  );
}

function attachmentLabels(list, files, includeAll, combined) {
  return (list || []).filter((a) => includeAll || a.only !== 'combined' || combined)
    .filter((a) => a.type !== 'file' || files.some((f) => f.id === a.file_id))
    .map((a) => a.label || files.find((f) => f.id === a.file_id)?.name || 'Document');
}

// ------------------------------------------------------------------ sending to parents
function SendFlow({ ctx, template, files, data, settings, onBack }) {
  const { notify, session, classes } = ctx;
  const [audience, setAudience] = useState(template.category === 'fees' ? 'owing' : 'all');
  const [classId, setClassId] = useState(classes[0]?.id);
  const [picked, setPicked] = useState(new Set());
  const [who, setWho] = useState('both');
  const [drafts, setDrafts] = useState(null);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(null);
  const [open, setOpen] = useState(null);
  const stop = useRef(false);

  const families = useMemo(() => {
    if (!data) return [];
    const rows = data.rows;
    const f = {
      all: () => true, owing: (r) => r.balance > 0, lastterm: (r) => Number(r.outstanding_left) > 0,
      below: (r) => r.balance > 0 && r.pct_paid < RESUME_PCT,
      class: (r) => (data.kids[r.family_id] || []).some((k) => classes.find((c) => c.id === classId)?.name === k.classes?.name),
      pick: (r) => picked.has(r.family_id),
    }[audience];
    // families who left only hear about what they still owe (or when chosen by name)
    const gone = (r) => data.families[r.family_id]?.status === 'left' && !['owing', 'lastterm', 'pick'].includes(audience);
    return rows.filter((r) => f(r) && !gone(r));
  }, [data, audience, classId, picked, classes]);

  if (!data) return <div className="loading">Loading…</div>;
  const noPhone = families.filter((r) => !recipients(data.families[r.family_id]).length);

  function varsFor(row, to) {
    const calc = billFor(data, row);
    return {
      calc,
      vars: familyVars({
        family: data.families[row.family_id], to, children: childrenOf(data, row.family_id), calc, term: data.term,
        previousTerm: data.previousTerm, nextTerm: data.nextTerm, settings, attachments: attachmentLabels(template.attachments, files, false, calc.combined),
      }),
    };
  }

  async function prepare() {
    const list = [];
    stop.current = false;
    for (const [i, row] of families.entries()) {
      if (stop.current) break;
      const fam = data.families[row.family_id] || {};
      const to = recipients(fam, who);
      const { calc, vars } = varsFor(row, to[0]?.to);
      let text = renderTemplate(template.body, vars);
      let aiFailed = false;
      if (template.use_ai && to.length) {
        setBusy(`Gemini is writing ${i + 1} of ${families.length}…`);
        try {
          const facts = { parent_name: vars.parent_name, children: childrenOf(data, row.family_id).map((c) => ({ name: c.first_name, class: c.className })),
            term: vars.term_name, session: vars.session, balance_due: calc.balance > 0 ? naira(calc.balance) : 'nothing (fully paid)',
            last_term_outstanding_unpaid: calc.outstandingLeft ? naira(calc.outstandingLeft) : 'none', resumption_date: vars.resumption_date,
            accountant_phone: vars.accountant_phone };
          text = (await wa({ action: 'ai.write', skill: template.ai_skill, facts, draft: text })).text;
        } catch (e) { aiFailed = e.message; }
      }
      list.push({ row, fam, to, calc, text, aiFailed, skip: !to.length, status: '' });
    }
    setBusy('');
    setDrafts(list);
  }

  async function attachmentsFor(d) {
    const out = [];
    for (const a of template.attachments || []) {
      if (a.only === 'combined' && !d.calc.combined) continue;
      if (a.type === 'file') {
        const f = files.find((x) => x.id === a.file_id);
        if (f) out.push({ file_id: f.id, fileName: f.name });
      } else if (a.type === 'fees_breakdown') {
        const blob = await feesBreakdownPdf({
          parentName: familyVars({ family: d.fam }).parent_name, term: { word: termWord(data.term), session: data.term.session },
          calc: d.calc, settings, previousTerm: termWord(data.previousTerm),
        });
        out.push({ base64: await blobToBase64(blob), fileName: `Fees breakdown - ${d.row.surname} - ${termWord(data.term)}.pdf`, mimetype: 'application/pdf' });
      }
    }
    return out;
  }

  async function sample() {
    const d = drafts.find((x) => !x.skip);
    if (!d) return;
    if (!settings.proprietress_phone) return notify('Add the proprietress’s number in Finance → Settings.');
    setBusy('Sending the sample…');
    try {
      await wa({ action: 'send', phone: settings.proprietress_phone, kind: 'other',
        text: `*Sample for review* — “${template.name}” is ready for ${drafts.filter((x) => !x.skip).length} parents. This is the ${d.row.surname} family's copy:` });
      await wa({ action: 'send', phone: settings.proprietress_phone, kind: 'other', text: d.text, attachments: await attachmentsFor(d) });
      notify(`Sample sent to ${settings.proprietress_name || 'the proprietress'} ✓`);
    } catch (e) { notify(e.message); }
    setBusy('');
  }

  async function sendAll() {
    const todo = drafts.filter((d) => !d.skip && d.status !== 'sent');
    if (!window.confirm(`Send “${template.name}” to ${todo.length} ${todo.length === 1 ? 'family' : 'families'} now?`)) return;
    stop.current = false;
    const { data: campaign, error } = await supabase.from('campaigns').insert({
      template_id: template.id, term_id: data.term?.id, title: template.name, audience, total: todo.length, created_by: session.user.id,
    }).select('id').single();
    if (error) return notify(error.message);
    let done = 0; let failed = 0;
    for (const d of todo) {
      if (stop.current) break;
      setProgress({ done, failed, total: todo.length, now: d.row.surname });
      try {
        const attachments = await attachmentsFor(d);
        for (const r of d.to) {
          // one parent after the other, each greeted by their own name
          const text = forRecipient(d.text, d.fam, d.to[0].to, r.to);
          await wa({ action: 'send', phone: r.phone, text, attachments, family_id: d.row.family_id, kind: 'campaign', campaign_id: campaign.id });
        }
        d.status = 'sent'; done += 1;
      } catch (e) { d.status = 'failed'; d.error = e.message; failed += 1; }
      setDrafts([...drafts]);
      await pause(1500); // a steady pace keeps WhatsApp happy
    }
    setProgress({ done, failed, total: todo.length, finished: true });
  }

  if (drafts) {
    const live = drafts.filter((d) => !d.skip);
    return (
      <>
        <button className="link" onClick={() => setDrafts(null)}>‹ Back</button>
        <h3 style={{ margin: '6px 0 4px' }}>{template.name}</h3>
        <p className="hello">{live.length} messages ready{template.attachments?.length ? `, each with ${template.attachments.length} PDF${template.attachments.length > 1 ? 's' : ''}` : ''}. Tap one to read or change it.</p>
        {progress && (
          <div className={`banner ${progress.finished ? (progress.failed ? 'warn' : 'ok') : ''}`}>
            {progress.finished ? `Sent ${progress.done} of ${progress.total}${progress.failed ? ` · ${progress.failed} failed (tap Send again to retry them)` : ' ✓'}`
              : <>Sending {progress.done + progress.failed + 1} of {progress.total} ({progress.now})… <button className="link" onClick={() => { stop.current = true; }}>Stop</button></>}
          </div>
        )}
        <div className="card">
          {drafts.map((d, i) => (
            <div key={d.row.family_id} className="row" onClick={() => setOpen(i)}>
              <span className={`dot ${d.status === 'sent' ? 'ok' : d.status === 'failed' ? 'bad' : d.skip ? '' : 'warn'}`} />
              <div className="main">
                <div className="name">{d.row.surname}{d.to.length > 1 ? ' · both parents' : ''}</div>
                <div className="sub">{d.to.length ? (d.status === 'failed' ? d.error : d.aiFailed ? `Gemini failed, plain message used: ${d.aiFailed}` : d.text.split('\n').find((l) => l.trim() && !/^Dear/.test(l))?.slice(0, 80)) : 'No WhatsApp number — print instead'}</div>
              </div>
              <span className="tag">{d.status === 'sent' ? 'sent' : d.skip ? 'skipped' : naira(Math.max(0, d.calc.balance))}</span>
            </div>
          ))}
        </div>
        <div className="two">
          <button className="btn btn-soft" disabled={!!busy || !!(progress && !progress.finished)} onClick={sample}>{busy || `Sample to ${settings.proprietress_name || 'proprietress'}`}</button>
          <button className="btn btn-primary" disabled={!!busy || !!(progress && !progress.finished) || !live.length} onClick={sendAll}>
            {progress?.finished && progress.failed ? 'Send again' : `Send to ${live.filter((d) => d.status !== 'sent').length}`}
          </button>
        </div>
        {open !== null && (
          <Sheet title={`${drafts[open].row.surname} family`} onClose={() => setOpen(null)}>
            <p className="hello">To: {drafts[open].to.map((r) => `${r.to} +${r.phone.replace(/\D/g, '')}`).join(', ') || 'no number'}</p>
            <textarea className="wa-edit" rows={18} value={drafts[open].text} onChange={(e) => { drafts[open].text = e.target.value; setDrafts([...drafts]); }} />
            <label className="check" style={{ marginTop: 10 }}><input type="checkbox" checked={drafts[open].skip} disabled={!drafts[open].to.length}
              onChange={(e) => { drafts[open].skip = e.target.checked; setDrafts([...drafts]); }} /> Don't send to this family</label>
            <button className="btn btn-primary" onClick={() => setOpen(null)}>Done</button>
          </Sheet>
        )}
      </>
    );
  }

  return (
    <>
      <button className="link" onClick={onBack}>‹ Library</button>
      <h3 style={{ margin: '6px 0 4px' }}>Send “{template.name}”</h3>
      <p className="hello">Figures are for {termWord(data.term)} {data.term?.session}.</p>
      <div className="section-title">To whom</div>
      <div className="pills wrap">
        {AUDIENCES.map(([k, l]) => <button key={k} className={`pill ${audience === k ? 'on' : ''}`} onClick={() => setAudience(k)}>{l}</button>)}
      </div>
      {audience === 'class' && <select className="select-big" value={classId} onChange={(e) => setClassId(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      {audience === 'pick' && (
        <div className="card" style={{ maxHeight: 320, overflowY: 'auto' }}>
          {data.rows.map((r) => (
            <label key={r.family_id} className="line">
              <input type="checkbox" checked={picked.has(r.family_id)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(r.family_id); else n.delete(r.family_id); setPicked(n); }} />
              <span>{r.surname} <small className="muted">{(data.kids[r.family_id] || []).map((k) => fullName(k).split(' ')[1] || k.classes?.name).join(', ')}</small></span>
              <small>{naira(Math.max(0, r.balance))}</small>
            </label>
          ))}
        </div>
      )}
      <div className="choice" style={{ margin: '4px 0 14px' }}>
        {[['both', 'Both parents (one after the other)'], ['main', 'Main number only (mother first)']].map(([k, l]) => <button key={k} className={who === k ? 'on' : ''} onClick={() => setWho(k)}>{l}</button>)}
      </div>
      <div className="summary">
        <div><b>{families.length}</b><span>families</span></div>
        <div><b>{noPhone.length}</b><span>without WhatsApp</span></div>
      </div>
      {template.use_ai && <p className="note">Gemini writes each message, so this takes a few seconds per family.</p>}
      <button className="btn btn-primary" disabled={!families.length || !!busy} onClick={prepare}>{busy || `Prepare ${families.length} messages`}</button>
      {busy && <p className="note"><button className="link" onClick={() => { stop.current = true; }}>Stop</button></p>}
    </>
  );
}

// ------------------------------------------------------------------ log
function HistoryLog({ ctx, data }) {
  const { notify } = ctx;
  const [rows, setRows] = useState(null);
  const [campaigns, setCampaigns] = useState([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    Promise.all([
      supabase.from('wa_messages').select('id, created_at, direction, phone, family_id, kind, body, file_name, status, error, campaign_id, claim_id, wa_id').order('created_at', { ascending: false }).limit(80),
      supabase.from('campaigns').select('*').order('created_at', { ascending: false }).limit(20),
    ]).then(([m, c]) => {
      if (m.error) return notify(m.error.message);
      setRows(m.data); setCampaigns(c.data || []);
    });
  }, [notify, tick]);
  const [reading, setReading] = useState('');
  const [replying, setReplying] = useState(null);
  // a picture or file from a parent that was not picked up as a payment: read it again
  const unread = (r) => r.direction === 'in' && !r.claim_id && r.wa_id && (r.status === 'failed' || /^\((message|attachment)/.test(r.body || ''));
  async function reread(r) {
    setReading(r.id);
    try {
      const res = await wa({ action: 'message.reread', message_id: r.id });
      setRows((all) => all.map((x) => (x.id === r.id ? { ...x, body: res.body ?? x.body, claim_id: res.claim_id, status: 'received', error: null } : x)));
      notify(res.claim_id ? 'Found a payment. It is waiting under Payments to check.' : `Read again: ${res.body || 'no payment in it'}`);
    } catch (e) { notify(e.message); }
    setReading('');
  }
  if (!rows) return <div className="loading">Loading…</div>;
  return (
    <>
      {campaigns.length > 0 && <div className="section-title">Sends</div>}
      {campaigns.map((c) => <CampaignRow key={c.id} c={c} />)}
      <div className="section-title">Latest WhatsApp messages</div>
      <div className="catchup"><CatchUpButton notify={notify} onDone={() => setTick((t) => t + 1)} /></div>
      <div className="timeline">
        {!rows.length && <p className="note">No messages yet.</p>}
        {rows.filter((r) => !r.campaign_id).map((r) => (
          <div key={r.id} className={`tl ${r.direction}${r.direction === 'in' ? ' tap' : ''}`}
            onClick={(e) => r.direction === 'in' && !e.target.closest('button') && setReplying(r)}>
            <small>{new Date(r.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {r.direction === 'in' ? 'from' : 'to'} {data?.families[r.family_id]?.surname || `+${r.phone || ''}`}{r.status === 'failed' ? ` · ❌ ${r.error || (r.direction === 'in' ? 'not read yet' : 'not sent')}` : ''}</small>
            <div className="clip">{r.file_name ? `📎 ${r.file_name} ` : ''}{r.body}</div>
            {r.claim_id && r.direction === 'in' && <small>💰 Payment picked up</small>}
            {unread(r) && <button className="link" disabled={!!reading} onClick={() => reread(r)}>{reading === r.id ? 'Reading…' : '🔄 Read again (receipt not picked up?)'}</button>}
            {r.direction === 'in' && <small className="reply-hint">↩︎ Tap to reply</small>}
          </div>
        ))}
      </div>
      {replying && <ReplySheet ctx={ctx} data={data} row={replying} onClose={() => setReplying(null)} onSent={() => { setReplying(null); setTick((t) => t + 1); }} />}
    </>
  );
}

/** Answer one parent's message: Gemini drafts from the conversation and the family's fees; the office edits and sends. */
function ReplySheet({ ctx, data, row, onClose, onSent }) {
  const { notify } = ctx;
  const [hint, setHint] = useState('');
  const [text, setText] = useState('');
  const [familyId, setFamilyId] = useState(row.family_id || null);
  const [busy, setBusy] = useState('');
  const fam = familyId && data?.families?.[familyId];
  // WhatsApp sometimes hides the sender's number: then the reply goes to the family's numbers
  const options = row.phone ? [{ phone: row.phone, label: `+${row.phone} (sent this message)` }]
    : fam ? [['mother_phone', 'Mother'], ['father_phone', 'Father']].filter(([k]) => fam[k]).map(([k, l]) => ({ phone: fam[k], label: `${l}: ${fam[k]}` })) : [];
  const [to, setTo] = useState(options[0]?.phone || '');
  useEffect(() => { if (!to && options[0]) setTo(options[0].phone); }, [options, to]);

  async function draft() {
    setBusy('draft');
    try {
      const r = await wa({ action: 'ai.reply', message_id: row.id, hint });
      setText(r.text || '');
      if (r.family_id) setFamilyId(r.family_id);
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function send() {
    if (!to) return notify('No WhatsApp number to reply to.');
    if (!text.trim()) return notify('Write the reply first.');
    setBusy('send');
    try {
      await wa({ action: 'send', phone: to, text: text.trim(), family_id: familyId, kind: 'reply' });
      notify('Reply sent ✓');
      onSent();
    } catch (e) { notify(e.message); setBusy(''); }
  }
  return (
    <Sheet title={`Reply${fam ? ` to ${fam.surname}` : ''}`} onClose={onClose}>
      <div className="tl in" style={{ marginBottom: 12 }}>
        <small>{new Date(row.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · from {fam?.surname || `+${row.phone || 'hidden number'}`}</small>
        <div className="clip" style={{ maxHeight: 'none' }}>{row.file_name ? `📎 ${row.file_name} ` : ''}{row.body}</div>
      </div>
      <label className="field"><span>What should the reply say? (optional)</span>
        <input value={hint} onChange={(e) => setHint(e.target.value)} placeholder="e.g. we will check and call back tomorrow" />
      </label>
      <button className="btn btn-soft" disabled={!!busy} onClick={draft}>{busy === 'draft' ? 'Writing…' : text ? '✨ Write it again' : '✨ Draft a reply'}</button>
      <label className="field" style={{ marginTop: 12 }}><span>Reply</span>
        <textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a reply, or tap Draft a reply" />
      </label>
      {options.length > 1 ? (
        <label className="field"><span>Send to</span>
          <select value={to} onChange={(e) => setTo(e.target.value)}>{options.map((o) => <option key={o.phone} value={o.phone}>{o.label}</option>)}</select>
        </label>
      ) : options.length === 1 ? <p className="note">Sends to {options[0].label}</p>
        : <p className="note">WhatsApp hid this parent's number and the family is not known yet, so the reply cannot be sent from here. Reply from the school phone.</p>}
      <button className="btn btn-primary" disabled={!!busy || !to} onClick={send}>{busy === 'send' ? 'Sending…' : 'Send on WhatsApp'}</button>
    </Sheet>
  );
}

function CampaignRow({ c }) {
  const [counts, setCounts] = useState(null);
  useEffect(() => {
    supabase.from('wa_messages').select('family_id, status').eq('campaign_id', c.id).then(({ data }) => {
      const sent = new Set((data || []).filter((m) => m.status === 'sent').map((m) => m.family_id));
      const failed = new Set((data || []).filter((m) => m.status === 'failed' && !sent.has(m.family_id)).map((m) => m.family_id));
      setCounts({ sent: sent.size, failed: failed.size });
    });
  }, [c.id]);
  return (
    <div className="card pad" style={{ marginBottom: 8 }}>
      <b>{c.title}</b> <small className="muted">· {new Date(c.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
      <div className="sub">{counts ? `${counts.sent} of ${c.total} families sent${counts.failed ? ` · ${counts.failed} failed` : ''}` : '…'}</div>
    </div>
  );
}
