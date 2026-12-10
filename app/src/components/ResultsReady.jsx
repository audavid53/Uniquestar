import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { classStatus, fetchAll } from '../lib/classProgress.js';
import { KID_FIELDS, SCORE_FIELDS } from './ClassStatus.jsx';
import { forRecipient, longDate, recipients, renderTemplate, resultCreditVars, titleCase, parentName, randomPause } from '../lib/messages.js';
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
 * Parent messages → Results: each class's ready results (every mark, the child's details, comment
 * and behaviour), sent to the parents with the result sheet attached. The family's first results
 * message this term also introduces the credit score.
 */
export default function ResultsReady({ ctx, data, settings, template }) {
  const { notify, classes, subjects, currentTerm: term } = ctx;
  const [state, setState] = useState(null);
  const [classId, setClassId] = useState(null);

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
    const perClass = classes.map((cls) => {
      const kids = st.data.filter((k) => k.class_id === cls.id);
      const mine = subjects.filter((s) => s.class_id === cls.id);
      const ids = new Set(kids.map((k) => k.id));
      const status = classStatus({ cls, full: true, kids, mine, rows: sc.data.filter((r) => ids.has(r.student_id)), sheets });
      const ready = new Set(status.readyIds);
      return {
        cls, kids, status,
        ready: kids.filter((k) => ready.has(k.id) && !sent[k.id]),
        sent: kids.filter((k) => sent[k.id]),
        notReady: kids.filter((k) => !ready.has(k.id) && !sent[k.id]),
      };
    }).filter((c) => c.kids.length);
    setState({ perClass, sent, introduced: new Set(rn.data.filter((r) => r.with_credit).map((r) => r.family_id)) });
  }
  useEffect(() => { load(); }, [term.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!template) return <div className="empty">The “Results ready” message is missing from the library.</div>;
  if (!state || !data) return <div className="loading">Loading results…</div>;
  const open = state.perClass.find((c) => c.cls.id === classId);
  if (open) return <ClassSend ctx={ctx} entry={open} state={state} data={data} settings={settings} template={template} onBack={() => { setClassId(null); load(); }} />;

  const totals = state.perClass.reduce((a, c) => ({ ready: a.ready + c.ready.length, sent: a.sent + c.sent.length, kids: a.kids + c.kids.length }), { ready: 0, sent: 0, kids: 0 });
  return (
    <>
      <p className="hello">
        A result is ready when it has every mark, the child's details (photo, reg. no, parents' WhatsApp), the comment and behaviour.
        Send each class's ready results to the parents, with the result sheet attached. {term.name} {term.session}.
      </p>
      <div className="summary">
        <div><b>{totals.ready}</b><span>ready to send</span></div>
        <div><b>{totals.sent} of {totals.kids}</b><span>sent to parents</span>
          <div className="progress"><i className={totals.sent === totals.kids ? 'ok' : ''} style={{ width: `${totals.kids ? (100 * totals.sent) / totals.kids : 0}%` }} /></div></div>
      </div>
      <div className="card">
        {state.perClass.map((c) => (
          <div key={c.cls.id} className="row subj" onClick={() => setClassId(c.cls.id)}>
            <div className="main">
              <div className="name">{c.cls.name}</div>
              <div className="sub">{c.ready.length} ready · {c.sent.length} sent · {c.notReady.length} not ready yet</div>
              <div className="progress"><i className={c.sent.length === c.kids.length ? 'ok' : ''} style={{ width: `${(100 * c.sent.length) / c.kids.length}%` }} /></div>
            </div>
            <span className={`tag ${c.ready.length ? 'warn' : c.sent.length === c.kids.length ? 'ok' : ''}`}>
              {c.sent.length === c.kids.length ? '✓ All sent' : c.ready.length ? `${c.ready.length} to send` : 'Waiting'}
            </span>
            <span className="chev">›</span>
          </div>
        ))}
      </div>
      <p className="note">The family's first results message this term also introduces the parent credit score, thanks parents who paid before resumption (without the score) and says when to pay to keep a good score. Edit the wording in the library: “Results ready”.</p>
    </>
  );
}

function ClassSend({ ctx, entry, state, data, settings, template, onBack }) {
  const { notify, session, currentTerm: term } = ctx;
  const { cls } = entry;
  const [picked, setPicked] = useState(() => new Set(entry.ready.map((k) => k.id)));
  const [results, setResults] = useState(null); // loadResultData + calc, for the PDFs
  const [progress, setProgress] = useState(null);
  const [preview, setPreview] = useState(null);
  const [statusOf, setStatusOf] = useState({});
  const stop = useRef(false);

  useEffect(() => {
    loadResultData(cls, term).then((d) => setResults({ data: d, calc: computeResults(cls, d) }), (e) => notify(e.message));
  }, [cls.id, term.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const feesRow = (fid) => data.rows.find((r) => r.family_id === fid);
  const resumption = settings?.resumption_date || data.term?.starts_on;

  /** The message for one child, as written to the first parent; and whether it carries the credit part. */
  const messageFor = useMemo(() => (kid, introduced) => {
    const fam = data.families[kid.family_id] || {};
    const to = recipients(fam, 'both');
    const first = !!kid.family_id && !introduced.has(kid.family_id);
    const row = feesRow(kid.family_id);
    const credit = data.credit?.[kid.family_id] || null;
    const vars = {
      parent_name: parentName(fam, to[0]?.to),
      child_name: titleCase(kid.first_name || kid.surname),
      class_name: cls.name,
      result_term: termWord(term),
      session: term.session,
      resumption_date: longDate(resumption),
      ...resultCreditVars({
        credit, balance: row ? Number(row.balance) : 0, feesTerm: data.term || {}, resumption, termName: termWord(data.term), first,
      }),
    };
    return { fam, to, text: renderTemplate(template.body, vars), withCredit: first };
  }, [data, template, cls.name, term, resumption]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = entry.ready.filter((k) => picked.has(k.id));
  // within one run, only the first child of a family carries the credit part
  const plan = useMemo(() => {
    const introduced = new Set(state.introduced);
    return chosen.map((kid) => {
      const m = messageFor(kid, introduced);
      if (m.withCredit) introduced.add(kid.family_id);
      return { kid, ...m };
    });
  }, [chosen.map((k) => k.id).join(), messageFor, state.introduced]); // eslint-disable-line react-hooks/exhaustive-deps

  async function pdfFor(kid) {
    const sheet = await sheetFor({ cls, term, data: results.data, calc: results.calc, st: results.data.students.find((s) => s.id === kid.id) || kid });
    const blob = await resultsPdf([sheet], `${cls.name} ${fullName(kid)}`);
    return { base64: await blobToBase64(blob), fileName: resultFileName(cls, term, kid), mimetype: 'application/pdf' };
  }

  async function sample() {
    const p = plan[0];
    if (!p) return;
    if (!settings?.proprietress_phone) return notify('Add the proprietress’s number in Finance → Settings.');
    setProgress({ note: 'Sending the sample…' });
    try {
      const attachment = await pdfFor(p.kid); // before anything is sent
      await wa({ action: 'send', phone: settings.proprietress_phone, kind: 'other',
        text: `*Sample for review* — results for ${cls.name} are ready for ${plan.length} ${plan.length === 1 ? 'child' : 'children'}. This is the ${p.fam.surname || ''} family's copy:` });
      await wa({ action: 'send', phone: settings.proprietress_phone, kind: 'other', text: p.text, attachments: [attachment] });
      notify(`Sample sent to ${settings.proprietress_name || 'the proprietress'} ✓`);
    } catch (e) { notify(e.message); }
    setProgress(null);
  }

  async function sendAll() {
    const todo = plan.filter((p) => p.to.length && statusOf[p.kid.id] !== 'sent');
    if (!todo.length) return;
    if (!window.confirm(`Send ${todo.length} ${cls.name} result${todo.length === 1 ? '' : 's'} to the parents now? `
      + `There is a pause of ${BETWEEN_FAMILIES[0]}–${BETWEEN_FAMILIES[1]} seconds between families, so this takes about ${Math.ceil((todo.length * (BETWEEN_FAMILIES[0] + BETWEEN_FAMILIES[1])) / 2 / 60)} minutes. Keep this page open.`)) return;
    stop.current = false;
    let done = 0; let failed = 0;
    const st = { ...statusOf };
    for (const [i, p] of todo.entries()) {
      if (stop.current) break;
      setProgress({ done, failed, total: todo.length, now: titleCase(fullName(p.kid)) });
      try {
        const attachment = await pdfFor(p.kid);
        const sentTo = [];
        for (const [j, r] of p.to.entries()) {
          if (j > 0) await sleep(randomPause(...BETWEEN_PARENTS), stop);
          // one parent after the other, each greeted by their own name
          await wa({ action: 'send', phone: r.phone, text: forRecipient(p.text, p.fam, p.to[0].to, r.to), attachments: [attachment],
            family_id: p.kid.family_id, kind: 'results' });
          sentTo.push(r.to || 'parent');
        }
        const { error } = await supabase.from('result_notices').upsert({
          student_id: p.kid.id, term_id: term.id, family_id: p.kid.family_id, sent_to: sentTo, with_credit: p.withCredit, sent_by: session.user.id,
        }, { onConflict: 'student_id,term_id' });
        if (error) throw error;
        st[p.kid.id] = 'sent'; done += 1;
      } catch (e) {
        st[p.kid.id] = `failed: ${e.message}`; failed += 1;
      }
      setStatusOf({ ...st });
      if (i < todo.length - 1 && !stop.current) {
        const wait = randomPause(...BETWEEN_FAMILIES);
        const until = Date.now() + wait;
        const timer = setInterval(() => setProgress((x) => x && { ...x, wait: Math.max(0, Math.round((until - Date.now()) / 1000)) }), 1000);
        setProgress({ done, failed, total: todo.length, wait: Math.round(wait / 1000) });
        await sleep(wait, stop);
        clearInterval(timer);
      }
    }
    setProgress({ done, failed, total: todo.length, finished: true, stopped: stop.current });
  }

  const noPhone = plan.filter((p) => !p.to.length);
  const left = plan.filter((p) => p.to.length && statusOf[p.kid.id] !== 'sent').length;
  const sending = progress && !progress.finished && !progress.note;
  return (
    <>
      <button className="link" disabled={sending} onClick={onBack}>‹ All classes</button>
      <h3 style={{ margin: '6px 0 4px' }}>{cls.name} results</h3>
      <p className="hello">{entry.ready.length} ready to send · {entry.sent.length} sent · {entry.notReady.length} not ready yet.</p>
      {progress && !progress.note && (
        <div className={`banner ${progress.finished ? (progress.failed ? 'warn' : 'ok') : ''}`}>
          {progress.finished
            ? `${progress.stopped ? 'Stopped. ' : ''}Sent ${progress.done} of ${progress.total}${progress.failed ? ` · ${progress.failed} failed (send again to retry them)` : ' ✓'}`
            : <>
              {progress.wait !== undefined ? `Sent ${progress.done + progress.failed} of ${progress.total}. Next in ${progress.wait} s (a random pause)…` : `Sending ${progress.done + progress.failed + 1} of ${progress.total} (${progress.now})…`}
              {' '}<button className="link" onClick={() => { stop.current = true; }}>Stop</button>
            </>}
        </div>
      )}
      {!entry.ready.length && <div className="empty">No result in {cls.name} is ready to send.</div>}
      {entry.ready.length > 0 && (
        <div className="card">
          <label className="check" style={{ padding: '10px 0' }}>
            <input type="checkbox" checked={picked.size === entry.ready.length} disabled={sending}
              onChange={(e) => setPicked(new Set(e.target.checked ? entry.ready.map((k) => k.id) : []))} /> All ready results ({entry.ready.length})
          </label>
          {entry.ready.map((k) => {
            const p = plan.find((x) => x.kid.id === k.id);
            const s = statusOf[k.id];
            return (
              <div key={k.id} className="row">
                <input type="checkbox" checked={picked.has(k.id)} disabled={sending} aria-label={`Send ${fullName(k)}`}
                  onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(k.id); else n.delete(k.id); setPicked(n); }} />
                <div className="main" onClick={() => p && setPreview(p)}>
                  <div className="name">{fullName(k)}</div>
                  <div className="sub">
                    {p ? (p.to.length ? `To ${p.to.map((r) => parentName(p.fam, r.to)).join(' and ')}` : 'No WhatsApp number') : 'Not chosen'}
                    {p?.withCredit ? ' · with the credit score introduction' : ''}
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
      {entry.sent.length > 0 && (
        <details className="chips-box"><summary>Already sent ({entry.sent.length})</summary>
          {entry.sent.map((k) => <div key={k.id} className="sub" style={{ padding: '4px 0' }}>✓ {fullName(k)} · {new Date(state.sent[k.id].sent_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>)}
        </details>
      )}
      {entry.notReady.length > 0 && (
        <details className="chips-box"><summary>Not ready yet ({entry.notReady.length})</summary>
          {entry.notReady.map((k) => <div key={k.id} className="sub" style={{ padding: '4px 0' }}>{fullName(k)}{whyNot(entry.status, k.id)}</div>)}
        </details>
      )}
      <p className="note">Each family gets the message with the result sheet attached, mother first, then father, each greeted by name. Pauses of {BETWEEN_FAMILIES[0]}–{BETWEEN_FAMILIES[1]} seconds (random) between families and {BETWEEN_PARENTS[0]}–{BETWEEN_PARENTS[1]} seconds between parents keep the school's number safe. Keep this page open while it sends.</p>
      {plan.length > 0 && (
        <div className="two" style={{ marginTop: 8 }}>
          <button className="btn btn-soft" disabled={!results || !!progress && !progress.finished} onClick={sample}>Send a sample to the proprietress</button>
          <button className="btn btn-primary" disabled={!results || sending || !left} onClick={sendAll}>
            {!results ? 'Preparing…' : left ? `Send ${left} result${left === 1 ? '' : 's'}` : '✓ All sent'}
          </button>
        </div>
      )}
      {preview && (
        <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && setPreview(null)}>
          <div className="sheet" role="dialog" aria-label="Message preview">
            <div className="grabber" />
            <div className="sheet-head"><h3>{fullName(preview.kid)}</h3><button className="x" onClick={() => setPreview(null)} aria-label="Close">✕</button></div>
            <pre className="wa-bubble">{preview.text}</pre>
            <p className="note">📎 {resultFileName(cls, term, preview.kid)}</p>
          </div>
        </div>
      )}
    </>
  );
}

function whyNot(status, id) {
  const m = status.missing[id] || [];
  if (status.unmarked.includes(id)) return ' — no marks';
  return m.length ? ` — no ${m.join(', ')}` : ' — marks, comment or behaviour missing';
}
