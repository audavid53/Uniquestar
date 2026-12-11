import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { classStatus, fetchAll } from '../lib/classProgress.js';
import { KID_FIELDS, SCORE_FIELDS } from './ClassStatus.jsx';
import { forRecipient, longDate, recipients, renderTemplate, resultCreditVars, resultsVars, titleCase, parentName, randomPause } from '../lib/messages.js';
import { computeResults, loadResultData, resultFileName, resultsPdf, sheetFor } from '../lib/resultSheet.js';
import { termWord, wa } from '../lib/financeData.js';
import { blobToBase64 } from '../lib/pdf.js';

// Waits between families, and between the two parents of one family, so the school's number
// never sends at a steady machine pace (WhatsApp flags that).
const BETWEEN_FAMILIES = [35, 95]; // seconds
const BETWEEN_PARENTS = [6, 18];
const sleep = (ms, stop) => new Promise((done) => {
  const until = Date.now() + ms;
  const tick = () => (stop.current || Date.now() >= until ? done() : setTimeout(tick, 250));
  tick();
});

/**
 * Parent messages → Results, family by family: one message to the parents with the result sheet of
 * every child whose result is ready (every mark, the child's details, comment and behaviour). Children
 * whose results are not ready yet are named, with word that their results will follow; they go in a
 * later message once ready. The family's first results message this term also introduces the credit
 * score and the fee policy.
 */
export default function ResultsReady({ ctx, data, settings, template }) {
  const { notify, classes, subjects, currentTerm: term } = ctx;
  const [state, setState] = useState(null);

  async function load() {
    const [st, sc, sh, rn] = await Promise.all([
      fetchAll(() => supabase.from('students').select(`class_id, ${KID_FIELDS}`).eq('active', true).order('id')),
      fetchAll(() => supabase.from('scores').select(SCORE_FIELDS).eq('term_id', term.id).order('id')),
      fetchAll(() => supabase.from('result_sheets').select('id, student_id, comment, traits').eq('term_id', term.id).order('id')),
      fetchAll(() => supabase.from('result_notices').select('id, student_id, family_id, with_credit, sent_at, sent_to').eq('term_id', term.id).order('id')),
    ]);
    const bad = [st, sc, sh, rn].find((r) => r.error);
    if (bad) return notify(bad.error.message);
    const sheets = Object.fromEntries(sh.data.map((r) => [r.student_id, r]));
    const sent = Object.fromEntries(rn.data.map((r) => [r.student_id, r]));
    const classOf = Object.fromEntries(classes.map((c) => [c.id, c]));
    const ready = new Set();
    for (const cls of classes) {
      const kids = st.data.filter((k) => k.class_id === cls.id);
      if (!kids.length) continue;
      const ids = new Set(kids.map((k) => k.id));
      const status = classStatus({ cls, full: true, kids, mine: subjects.filter((s) => s.class_id === cls.id), rows: sc.data.filter((r) => ids.has(r.student_id)), sheets });
      for (const id of status.readyIds) ready.add(id);
    }
    // children grouped by family (a child without a family is a family of one)
    const byFamily = {};
    for (const k of st.data) {
      if (!classOf[k.class_id]) continue;
      const kid = { ...k, cls: classOf[k.class_id] };
      const f = (byFamily[k.family_id || `kid:${k.id}`] ||= { id: k.family_id || null, key: k.family_id || `kid:${k.id}`, ready: [], pending: [], sent: [] });
      f[sent[k.id] ? 'sent' : ready.has(k.id) ? 'ready' : 'pending'].push(kid);
    }
    const families = Object.values(byFamily).sort((a, b) => (data?.families[a.id]?.surname || a.ready[0]?.surname || '').localeCompare(data?.families[b.id]?.surname || b.ready[0]?.surname || ''));
    setState({ v: Date.now(), families, sent, introduced: new Set(rn.data.filter((r) => r.with_credit).map((r) => r.family_id)) });
  }
  useEffect(() => { load(); }, [term.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!template) return <div className="empty">The “Results ready” message is missing from the library.</div>;
  if (!state || !data) return <div className="loading">Loading results…</div>;
  return <FamilySend key={state.v} ctx={ctx} state={state} data={data} settings={settings} template={template} reload={load} />;
}

function FamilySend({ ctx, state, data, settings, template, reload }) {
  const { notify, session, currentTerm: term } = ctx;
  const toSend = state.families.filter((f) => f.ready.length);
  const waiting = state.families.filter((f) => !f.ready.length && f.pending.length);
  const done = state.families.filter((f) => !f.ready.length && !f.pending.length && f.sent.length);
  const [picked, setPicked] = useState(() => new Set(toSend.map((f) => f.key)));
  const [progress, setProgress] = useState(null);
  const [preview, setPreview] = useState(null);
  const [statusOf, setStatusOf] = useState({});
  const stop = useRef(false);
  const classData = useRef({}); // class id -> promise of { data, calc } for the PDFs

  const resumption = settings?.resumption_date || data.term?.starts_on;
  const feesRow = (fid) => data.rows.find((r) => r.family_id === fid);

  /** One family's message, as written to the first parent; and whether it carries the credit part. */
  const messageFor = useMemo(() => (f) => {
    const fam = data.families[f.id] || {};
    const to = f.id ? recipients(fam, 'both') : [];
    const first = !!f.id && !state.introduced.has(f.id);
    const row = feesRow(f.id);
    const vars = {
      parent_name: parentName(fam, to[0]?.to),
      ...resultsVars(
        f.ready.map((k) => ({ name: k.first_name || k.surname, className: k.cls.name })),
        f.pending.map((k) => ({ name: k.first_name || k.surname })),
      ),
      result_term: termWord(term),
      session: term.session,
      resumption_date: longDate(resumption),
      ...resultCreditVars({
        credit: data.credit?.[f.id] || null, balance: row ? Number(row.balance) : 0, pct: row ? Number(row.pct_paid) : 0,
        feesTerm: data.term || {}, resumption, payoff: settings?.payoff_date, termName: termWord(data.term), first,
      }),
    };
    return { fam, to, text: renderTemplate(template.body, vars), withCredit: first };
  }, [data, template, term, resumption, state.introduced]); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = useMemo(() => toSend.filter((f) => picked.has(f.key)).map((f) => ({ f, ...messageFor(f) })),
    [picked, messageFor, toSend]); // eslint-disable-line react-hooks/exhaustive-deps

  function resultsOf(cls) {
    return (classData.current[cls.id] ||= loadResultData(cls, term).then((d) => ({ data: d, calc: computeResults(cls, d) })));
  }
  async function pdfFor(kid) {
    const r = await resultsOf(kid.cls);
    const sheet = await sheetFor({ cls: kid.cls, term, data: r.data, calc: r.calc, st: r.data.students.find((s) => s.id === kid.id) || kid });
    const blob = await resultsPdf([sheet], `${kid.cls.name} ${fullName(kid)}`);
    return { base64: await blobToBase64(blob), fileName: resultFileName(kid.cls, term, kid), mimetype: 'application/pdf' };
  }
  const pdfsFor = async (f) => { const out = []; for (const k of f.ready) out.push(await pdfFor(k)); return out; };

  async function sample() {
    const p = plan.find((x) => x.f.ready.length > 1 || x.f.pending.length) || plan[0];
    if (!p) return;
    if (!settings?.proprietress_phone) return notify('Add the proprietress’s number in Finance → Settings.');
    setProgress({ note: 'Sending the sample…' });
    try {
      const attachments = await pdfsFor(p.f); // before anything is sent
      await wa({ action: 'send', phone: settings.proprietress_phone, kind: 'other',
        text: `*Sample for review* — results are ready for ${plan.length} ${plan.length === 1 ? 'family' : 'families'}. This is the ${p.fam.surname || ''} family's copy:` });
      await wa({ action: 'send', phone: settings.proprietress_phone, kind: 'other', text: p.text, attachments });
      notify(`Sample sent to ${settings.proprietress_name || 'the proprietress'} ✓`);
    } catch (e) { notify(e.message); }
    setProgress(null);
  }

  async function sendAll() {
    const todo = plan.filter((p) => p.to.length && statusOf[p.f.key] !== 'sent');
    if (!todo.length) return;
    const kids = todo.reduce((a, p) => a + p.f.ready.length, 0);
    if (!window.confirm(`Send ${kids} result${kids === 1 ? '' : 's'} to ${todo.length} ${todo.length === 1 ? 'family' : 'families'} now? `
      + `There is a pause of ${BETWEEN_FAMILIES[0]}–${BETWEEN_FAMILIES[1]} seconds between families, so this takes about ${Math.ceil((todo.length * (BETWEEN_FAMILIES[0] + BETWEEN_FAMILIES[1])) / 2 / 60)} minutes. Keep this page open.`)) return;
    stop.current = false;
    let sentCount = 0; let failed = 0;
    const st = { ...statusOf };
    for (const [i, p] of todo.entries()) {
      if (stop.current) break;
      setProgress({ done: sentCount, failed, total: todo.length, now: titleCase(p.fam.surname || fullName(p.f.ready[0])) });
      try {
        const attachments = await pdfsFor(p.f);
        const sentTo = [];
        for (const [j, r] of p.to.entries()) {
          if (j > 0) await sleep(randomPause(...BETWEEN_PARENTS), stop);
          // one parent after the other, each greeted by their own name
          await wa({ action: 'send', phone: r.phone, text: forRecipient(p.text, p.fam, p.to[0].to, r.to), attachments,
            family_id: p.f.id, kind: 'results' });
          sentTo.push(r.to || 'parent');
        }
        const { error } = await supabase.from('result_notices').upsert(p.f.ready.map((k) => ({
          student_id: k.id, term_id: term.id, family_id: p.f.id, sent_to: sentTo, with_credit: p.withCredit, sent_by: session.user.id,
        })), { onConflict: 'student_id,term_id' });
        if (error) throw error;
        st[p.f.key] = 'sent'; sentCount += 1;
      } catch (e) {
        st[p.f.key] = `failed: ${e.message}`; failed += 1;
      }
      setStatusOf({ ...st });
      if (i < todo.length - 1 && !stop.current) {
        const wait = randomPause(...BETWEEN_FAMILIES);
        const until = Date.now() + wait;
        const timer = setInterval(() => setProgress((x) => x && { ...x, wait: Math.max(0, Math.round((until - Date.now()) / 1000)) }), 1000);
        setProgress({ done: sentCount, failed, total: todo.length, wait: Math.round(wait / 1000) });
        await sleep(wait, stop);
        clearInterval(timer);
      }
    }
    setProgress({ done: sentCount, failed, total: todo.length, finished: true, stopped: stop.current });
  }

  const kidsLine = (list) => list.map((k) => `${titleCase(k.first_name || k.surname)} (${k.cls.name})`).join(', ');
  const famName = (f) => (data.families[f.id]?.surname ? `${titleCase(data.families[f.id].surname)} family` : fullName((f.ready[0] || f.pending[0] || f.sent[0])));
  const noPhone = plan.filter((p) => !p.to.length);
  const left = plan.filter((p) => p.to.length && statusOf[p.f.key] !== 'sent').length;
  const sending = progress && !progress.finished && !progress.note;
  const totalKids = state.families.reduce((a, f) => a + f.ready.length + f.pending.length + f.sent.length, 0);
  const sentKids = state.families.reduce((a, f) => a + f.sent.length, 0);
  return (
    <>
      <p className="hello">
        One message per family, to both parents, with the result sheet of every child whose result is ready. Children whose results are not
        ready yet are named in the message, with word that their results will follow. {term.name} {term.session}.
      </p>
      <div className="summary">
        <div><b>{toSend.length}</b><span>{toSend.length === 1 ? 'family' : 'families'} to send</span></div>
        <div><b>{sentKids} of {totalKids}</b><span>results sent</span>
          <div className="progress"><i className={sentKids === totalKids ? 'ok' : ''} style={{ width: `${totalKids ? (100 * sentKids) / totalKids : 0}%` }} /></div></div>
      </div>
      {progress && !progress.note && (
        <div className={`banner ${progress.finished ? (progress.failed ? 'warn' : 'ok') : ''}`}>
          {progress.finished
            ? <>{`${progress.stopped ? 'Stopped. ' : ''}Sent to ${progress.done} of ${progress.total} families${progress.failed ? ` · ${progress.failed} failed (send again to retry them)` : ' ✓'}`}
              {' '}<button className="link" onClick={reload}>Refresh</button></>
            : <>
              {progress.wait !== undefined ? `Sent ${progress.done + progress.failed} of ${progress.total}. Next in ${progress.wait} s (a random pause)…` : `Sending ${progress.done + progress.failed + 1} of ${progress.total} (${progress.now})…`}
              {' '}<button className="link" onClick={() => { stop.current = true; }}>Stop</button>
            </>}
        </div>
      )}
      {!toSend.length && <div className="empty">No family has a result ready to send.</div>}
      {toSend.length > 0 && (
        <div className="card">
          <label className="check" style={{ padding: '10px 0' }}>
            <input type="checkbox" checked={picked.size === toSend.length} disabled={sending}
              onChange={(e) => setPicked(new Set(e.target.checked ? toSend.map((f) => f.key) : []))} /> All families with results ready ({toSend.length})
          </label>
          {toSend.map((f) => {
            const p = plan.find((x) => x.f.key === f.key);
            const s = statusOf[f.key];
            return (
              <div key={f.key} className="row">
                <input type="checkbox" checked={picked.has(f.key)} disabled={sending} aria-label={`Send to the ${famName(f)}`}
                  onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(f.key); else n.delete(f.key); setPicked(n); }} />
                <div className="main" onClick={() => p && setPreview(p)}>
                  <div className="name">{famName(f)}</div>
                  <div className="sub">Ready: {kidsLine(f.ready)}</div>
                  {f.pending.length > 0 && <div className="sub">To follow: {kidsLine(f.pending)}</div>}
                  <div className="sub">
                    {p ? (p.to.length ? `To ${p.to.map((r) => parentName(p.fam, r.to)).join(' and ')}` : 'No WhatsApp number') : 'Not chosen'}
                    {p?.withCredit ? ' · with the credit score and fee policy' : ''}
                  </div>
                  {s && <div className={`sub ${s === 'sent' ? '' : 'bad-text'}`}>{s === 'sent' ? '✓ Sent' : s}</div>}
                </div>
                {p && <button className="link" onClick={() => setPreview(p)}>Preview</button>}
              </div>
            );
          })}
        </div>
      )}
      {noPhone.length > 0 && <p className="note">{noPhone.length} chosen {noPhone.length === 1 ? 'family has' : 'families have'} no WhatsApp number and will be skipped.</p>}
      {waiting.length > 0 && (
        <details className="chips-box"><summary>Waiting for results ({waiting.length} {waiting.length === 1 ? 'family' : 'families'})</summary>
          {waiting.map((f) => <div key={f.key} className="sub" style={{ padding: '4px 0' }}>{famName(f)} · {kidsLine(f.pending)}{f.sent.length ? ` · already sent: ${kidsLine(f.sent)}` : ''}</div>)}
        </details>
      )}
      {done.length > 0 && (
        <details className="chips-box"><summary>All results sent ({done.length} {done.length === 1 ? 'family' : 'families'})</summary>
          {done.map((f) => <div key={f.key} className="sub" style={{ padding: '4px 0' }}>✓ {famName(f)} · {kidsLine(f.sent)} · {new Date(state.sent[f.sent[0].id].sent_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>)}
        </details>
      )}
      <p className="note">Mother first, then father, each greeted by name. Pauses of {BETWEEN_FAMILIES[0]}–{BETWEEN_FAMILIES[1]} seconds (random) between families and {BETWEEN_PARENTS[0]}–{BETWEEN_PARENTS[1]} seconds between parents keep the school's number safe. Keep this page open while it sends. The family's first results message this term also gives the resumption date, the fee policy and the parent credit score; edit the wording in the library: “Results ready”.</p>
      {plan.length > 0 && (
        <div className="two" style={{ marginTop: 8 }}>
          <button className="btn btn-soft" disabled={!!progress && !progress.finished} onClick={sample}>Send a sample to the proprietress</button>
          <button className="btn btn-primary" disabled={sending || !left} onClick={sendAll}>
            {left ? `Send to ${left} ${left === 1 ? 'family' : 'families'}` : '✓ All sent'}
          </button>
        </div>
      )}
      {preview && (
        <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && setPreview(null)}>
          <div className="sheet" role="dialog" aria-label="Message preview">
            <div className="grabber" />
            <div className="sheet-head"><h3>{famName(preview.f)}</h3><button className="x" onClick={() => setPreview(null)} aria-label="Close">✕</button></div>
            <pre className="wa-bubble">{preview.text}</pre>
            {preview.f.ready.map((k) => <p key={k.id} className="note">📎 {resultFileName(k.cls, term, k)}</p>)}
          </div>
        </div>
      )}
    </>
  );
}
