import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { classStatus, fetchAll } from '../lib/classProgress.js';
import { childLeft, resendText } from '../lib/resultLeft.js';
import { TRAITS, TRAIT_RATINGS, gradeOf } from '../lib/grading.js';
import { saveBlob } from '../lib/docx.js';
import PdfPreview from './PdfPreview.jsx';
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
  // children whose result goes to the parents although something is still missing
  const [forced, setForced] = useState(() => new Set());

  async function load() {
    const [st, sc, sh, rn] = await Promise.all([
      fetchAll(() => supabase.from('students').select(`class_id, ${KID_FIELDS}`).eq('active', true).order('id')),
      fetchAll(() => supabase.from('scores').select(SCORE_FIELDS).eq('term_id', term.id).order('id')),
      fetchAll(() => supabase.from('result_sheets').select('id, student_id, comment, traits').eq('term_id', term.id).order('id')),
      fetchAll(() => supabase.from('result_notices').select('id, student_id, family_id, with_credit, sent_at, sent_to, by_hand, resends, left_when_sent').eq('term_id', term.id).order('id')),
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
    // what is still missing on each child's result
    const scoresOf = {};
    for (const r of sc.data) (scoresOf[r.student_id] ||= {})[r.subject_id] = r;
    const left = {};
    for (const k of st.data) {
      const cls = classOf[k.class_id];
      if (cls) left[k.id] = childLeft({ cls, subjects: subjects.filter((s) => s.class_id === cls.id), scores: scoresOf[k.id], sheet: sheets[k.id], kid: k });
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
    setState({ v: Date.now(), families, sent, left, introduced: new Set(rn.data.filter((r) => r.with_credit).map((r) => r.family_id)) });
  }
  useEffect(() => { load(); }, [term.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!template) return <div className="empty">The “Results ready” message is missing from the library.</div>;
  if (!state || !data) return <div className="loading">Loading results…</div>;
  return <FamilySend key={state.v} ctx={ctx} state={state} data={data} settings={settings} template={template} reload={load} forced={forced} setForced={setForced} />;
}

function FamilySend({ ctx, state, data, settings, template, reload, forced, setForced }) {
  const { notify, session, currentTerm: term } = ctx;
  // a child sent anyway (something still missing) joins its family's ready results
  const families = useMemo(() => state.families.map((f) => {
    const extra = f.pending.filter((k) => forced.has(k.id));
    return extra.length ? { ...f, ready: [...f.ready, ...extra], pending: f.pending.filter((k) => !forced.has(k.id)) } : f;
  }), [state.families, forced]);
  const toSend = families.filter((f) => f.ready.length);
  const waiting = families.filter((f) => !f.ready.length && f.pending.length);
  const done = families.filter((f) => !f.ready.length && !f.pending.length && f.sent.length);
  const [picked, setPicked] = useState(() => new Set(toSend.map((f) => f.key)));
  const [show, setShow] = useState('send'); // send | waiting | sent | all
  const [child, setChild] = useState(null); // { kid, f } open in the child sheet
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
    const incomplete = todo.reduce((a, p) => a + p.f.ready.filter((k) => forced.has(k.id)).length, 0);
    if (!window.confirm(`Send ${kids} result${kids === 1 ? '' : 's'} to ${todo.length} ${todo.length === 1 ? 'family' : 'families'} now? `
      + (incomplete ? `${incomplete} ${incomplete === 1 ? 'result is' : 'results are'} sent with something still missing. ` : '')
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
          sent_at: new Date().toISOString(), by_hand: false, left_when_sent: state.left[k.id]?.items || [],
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

  const listed = show === 'send' ? toSend : show === 'waiting' ? waiting : show === 'sent' ? done : families;
  const when = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  /** One child's line: sent (when, how), ready, sent anyway, or what is still missing. */
  function kidState(k, f) {
    const n = state.sent[k.id];
    const l = state.left[k.id] || { items: [] };
    if (n) {
      const how = n.by_hand ? 'Marked sent' : n.resends ? `Resent ×${n.resends}` : 'Sent';
      return { cls: 'ok', text: `✓ ${how} ${when(n.sent_at)}`, left: n.left_when_sent?.length ? `Sent with missing: ${n.left_when_sent.join(' · ')}` : '' };
    }
    if (forced.has(k.id)) return { cls: 'warn', text: `Send anyway · ${l.items.length} missing`, left: l.items.join(' · ') };
    if (f.ready.some((x) => x.id === k.id)) return { cls: 'blue', text: 'Ready', left: '' };
    return { cls: '', text: l.items.length ? `${l.items.length} missing` : 'Not ready', left: l.items.join(' · ') };
  }
  /** Results sent outside the app: record them as sent, so they are not sent again. */
  async function markSent(f, kids) {
    const names = kids.map((k) => titleCase(k.first_name || k.surname)).join(', ');
    if (!window.confirm(`Mark ${names}'s result as already sent to the parents (outside the app)? Nothing is sent now.`)) return;
    const { error } = await supabase.from('result_notices').upsert(kids.map((k) => ({
      student_id: k.id, term_id: term.id, family_id: f.id, sent_to: [], with_credit: false, sent_by: session.user.id,
      sent_at: new Date().toISOString(), by_hand: true, left_when_sent: state.left[k.id]?.items || [],
    })), { onConflict: 'student_id,term_id' });
    if (error) return notify(error.message);
    notify('Marked as sent ✓');
    setForced((x) => { const n = new Set(x); kids.forEach((k) => n.delete(k.id)); return n; });
    reload();
  }
  async function unmark(k) {
    if (!window.confirm(`${titleCase(k.first_name || k.surname)}'s result goes back to not sent. Nothing is sent to the parents.`)) return;
    const { error, count } = await supabase.from('result_notices').delete({ count: 'exact' }).eq('student_id', k.id).eq('term_id', term.id);
    if (error || !count) return notify(error?.message || 'Only a super administrator can undo this.');
    notify('Back to not sent');
    reload();
  }
  /** Send one child's (edited) result again to the parents. */
  async function resend(k, f, text) {
    const fam = data.families[f.id] || {};
    const to = f.id ? recipients(fam, 'both') : [];
    if (!to.length) return notify('This family has no WhatsApp number.');
    delete classData.current[k.cls.id]; // the result may have just been edited
    const attachments = [await pdfFor(k)];
    const sentTo = [];
    for (const [j, r] of to.entries()) {
      if (j > 0) await sleep(randomPause(...BETWEEN_PARENTS), { current: false });
      await wa({ action: 'send', phone: r.phone, text: forRecipient(text, fam, to[0].to, r.to), attachments, family_id: f.id, kind: 'results' });
      sentTo.push(r.to || 'parent');
    }
    const n = state.sent[k.id];
    const { error } = await supabase.from('result_notices').upsert({
      student_id: k.id, term_id: term.id, family_id: f.id, sent_to: sentTo, with_credit: n?.with_credit || false, sent_by: session.user.id,
      sent_at: new Date().toISOString(), by_hand: false, resends: (n?.resends || 0) + 1, left_when_sent: state.left[k.id]?.items || [],
    }, { onConflict: 'student_id,term_id' });
    if (error) throw error;
  }

  const kidsLine = (list) => list.map((k) => `${titleCase(k.first_name || k.surname)} (${k.cls.name})`).join(', ');
  const famName = (f) => (data.families[f.id]?.surname ? `${titleCase(data.families[f.id].surname)} family` : fullName((f.ready[0] || f.pending[0] || f.sent[0])));
  const noPhone = plan.filter((p) => !p.to.length);
  const left = plan.filter((p) => p.to.length && statusOf[p.f.key] !== 'sent').length;
  const sending = progress && !progress.finished && !progress.note;
  const totalKids = families.reduce((a, f) => a + f.ready.length + f.pending.length + f.sent.length, 0);
  const sentKids = families.reduce((a, f) => a + f.sent.length, 0);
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
      <div className="pills" role="tablist" aria-label="Show">
        {[['send', `To send (${toSend.length})`], ['waiting', `Waiting (${waiting.length})`], ['sent', `All sent (${done.length})`], ['all', `All (${families.length})`]].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={show === k} className={`pill ${show === k ? 'on' : ''} ${k === 'sent' ? 'done' : ''}`} onClick={() => setShow(k)}>{l}</button>
        ))}
      </div>
      {show === 'send' && toSend.length > 0 && (
        <label className="check" style={{ padding: '10px 12px', background: '#fff' }}>
          <input type="checkbox" checked={picked.size === toSend.length} disabled={sending}
            onChange={(e) => setPicked(new Set(e.target.checked ? toSend.map((f) => f.key) : []))} /> All families with results to send ({toSend.length})
        </label>
      )}
      {!listed.length && <div className="empty">{show === 'send' ? 'No family has a result ready to send. Open “Waiting” to send one anyway.' : show === 'waiting' ? 'No family is waiting for results.' : show === 'sent' ? 'No family has all its results sent yet.' : 'No children.'}</div>}
      {listed.length > 0 && (
        <div className="card">
          {listed.map((f) => {
            const p = plan.find((x) => x.f.key === f.key);
            const s = statusOf[f.key];
            const canPick = f.ready.length > 0;
            const unsent = [...f.ready, ...f.pending];
            return (
              <div key={f.key} className="fam">
                <div className="fam-head">
                  {canPick && <input type="checkbox" checked={picked.has(f.key)} disabled={sending} aria-label={`Send to the ${famName(f)}`}
                    onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(f.key); else n.delete(f.key); setPicked(n); }} />}
                  <div className="main">
                    <div className="name">{famName(f)}</div>
                    <div className="sub">
                      {canPick ? (p ? (p.to.length ? `To ${p.to.map((r) => parentName(p.fam, r.to)).join(' and ')}` : 'No WhatsApp number') : 'Not chosen') : `${f.sent.length} of ${f.sent.length + unsent.length} sent`}
                      {p?.withCredit ? ' · with the credit score and fee policy' : ''}
                    </div>
                    {s && <div className={`sub ${s === 'sent' ? '' : 'bad-text'}`}>{s === 'sent' ? '✓ Sent' : s}</div>}
                  </div>
                  {p && <button className="link" onClick={() => setPreview(p)}>Message</button>}
                </div>
                {[...f.ready, ...f.pending, ...f.sent].map((k) => {
                  const st = kidState(k, f);
                  return (
                    <button key={k.id} className="kid" onClick={() => setChild({ kid: k, f })}>
                      <span className="kid-name"><b>{titleCase(fullName(k))}</b> <small>{k.cls.name}</small></span>
                      <span className={`tag ${st.cls}`}>{st.text}</span>
                      {st.left && <small className="kid-left">{st.left}</small>}
                    </button>
                  );
                })}
                {unsent.length > 0 && !sending && (
                  <button className="link small" onClick={() => markSent(f, unsent)}>Mark {unsent.length === 1 ? 'it' : `all ${unsent.length}`} as sent (sent outside the app)</button>
                )}
              </div>
            );
          })}
        </div>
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
      {child && (
        <ChildSheet ctx={ctx} kid={child.kid} f={child.f} state={state} forced={forced} data={data} kidState={kidState}
          resultsOf={resultsOf} pdfOf={async (k) => { delete classData.current[k.cls.id]; const r = await resultsOf(k.cls); return resultsPdf([await sheetFor({ cls: k.cls, term, data: r.data, calc: r.calc, st: r.data.students.find((s) => s.id === k.id) || k })], fullName(k)); }}
          onForce={(on) => { setForced((x) => { const n = new Set(x); if (on) n.add(child.kid.id); else n.delete(child.kid.id); return n; }); if (on) setPicked((x) => new Set(x).add(child.f.key)); }}
          onMarkSent={() => { setChild(null); markSent(child.f, [child.kid]); }}
          onUnmark={() => { setChild(null); unmark(child.kid); }}
          onResend={(text) => resend(child.kid, child.f, text)}
          onClose={(changed) => { setChild(null); if (changed) reload(); }} />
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

const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
const fmt = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 100) / 100));

/**
 * One child in Parent messages → Results: where the result stands and what is missing; edit the
 * result (comment, behaviour, days absent; marks on Enter scores), preview it, and then send it anyway,
 * mark it as sent (sent outside the app) or, once sent, resend the corrected result to the parents.
 */
function ChildSheet({ ctx, kid, f, state, forced, data, kidState, resultsOf, pdfOf, onForce, onMarkSent, onUnmark, onResend, onClose }) {
  const { notify, flashSaved, profile, currentTerm: term } = ctx;
  const notice = state.sent[kid.id];
  const left = state.left[kid.id] || { items: [] };
  const wasReady = state.families.some((x) => x.ready.some((k) => k.id === kid.id));
  const st = kidState(kid, f);
  const [r, setR] = useState(null); // { data, calc } of the child's class
  const [sh, setSh] = useState({});
  const [changed, setChanged] = useState(false);
  const [preview, setPreview] = useState(null);
  const [composing, setComposing] = useState(false);
  const fam = data.families[f.id] || {};
  const to = f.id ? recipients(fam, 'both') : [];
  const [text, setText] = useState(() => resendText({
    parent: parentName(fam, to[0]?.to), child: titleCase(kid.first_name || kid.surname), className: kid.cls.name, termWord: termWord(term), session: term.session,
  }));
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let live = true;
    resultsOf(kid.cls).then((x) => { if (live) { setR(x); setSh(x.data.sheets[kid.id] || {}); } }).catch((e) => notify(e.message));
    return () => { live = false; };
  }, [kid.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(patch) {
    const next = { ...sh, ...patch };
    setSh(next);
    const { error } = await supabase.from('result_sheets').upsert({
      student_id: kid.id, term_id: term.id, days_absent: num(next.days_absent), traits: next.traits || {},
      comment: next.comment || null, teacher_name: next.teacher_name || null, updated_by: profile.id,
    }, { onConflict: 'student_id,term_id' });
    if (error) return notify(error.message);
    setChanged(true);
    flashSaved?.();
  }
  async function showPdf() {
    setPreview({ blob: null });
    try { setPreview({ blob: await pdfOf(kid) }); } catch (e) { notify(e.message); setPreview(null); }
  }
  async function send() {
    setBusy('Sending…');
    try { await onResend(text); notify(`${titleCase(kid.first_name || kid.surname)}'s result sent again ✓`); onClose(true); } catch (e) { notify(e.message); }
    setBusy('');
  }

  const close = () => onClose(changed);
  const p = r?.calc.perStudent[kid.id];
  const letters = kid.cls.template_key === 'pre_nursery';
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet" role="dialog" aria-label="Result">
        <div className="grabber" />
        <div className="sheet-head sticky">
          <h3>{titleCase(fullName(kid))} <small className="muted">· {kid.cls.name}</small></h3>
          <button className="x" onClick={close} aria-label="Close">✕</button>
        </div>
        <div className={`left-box ${notice ? 'ok' : left.items.length ? 'warn' : 'blue'}`}>
          <div className="left-head"><b>{st.text}</b>{notice?.sent_to?.length ? <small>to {notice.sent_to.join(' and ')}</small> : null}</div>
          {left.items.length > 0
            ? <ul>{left.items.map((x) => <li key={x}>○ {x}</li>)}</ul>
            : <p>Nothing missing — the result is complete.</p>}
          {notice?.left_when_sent?.length > 0 && <p className="small">When it was sent: {notice.left_when_sent.join(' · ')} missing.</p>}
        </div>

        {!r ? <div className="loading">Loading the result…</div> : (
          <>
            <div className="section-title">Marks <button className="link small" onClick={() => ctx.go('scores', kid.cls.id)}>Edit marks →</button></div>
            <table className="mini-table"><tbody>
              {r.data.subjects.map((s) => {
                const sc = r.data.scores[kid.id]?.[s.id] || {};
                if (letters) return <tr key={s.id}><td>{s.name}</td><td>{sc.ca_grade || '—'}</td><td><b>{sc.exam_grade || '—'}</b></td></tr>;
                return <tr key={s.id}><td>{s.name}</td><td>{fmt(p?.subjectTotals[s.id]) || '—'}</td><td><b>{gradeOf(p?.subjectTotals[s.id])}</b></td></tr>;
              })}
            </tbody></table>

            <div className="section-title">Behaviour (A = best)</div>
            <div className="traits">
              {TRAITS.map(([k, label]) => (
                <label key={k}>{label}
                  <select value={sh.traits?.[k] || ''} onChange={(e) => save({ traits: { ...(sh.traits || {}), [k]: e.target.value } })}>
                    <option value="">–</option>{TRAIT_RATINGS.map((x) => <option key={x}>{x}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <div className="section-title">Teacher's comment</div>
            <label className="field">
              <textarea value={sh.comment || ''} onChange={(e) => setSh({ ...sh, comment: e.target.value })} onBlur={(e) => save({ comment: e.target.value })} />
            </label>
            <label className="field"><span>Days absent</span>
              <input inputMode="numeric" value={sh.days_absent ?? ''} onChange={(e) => setSh({ ...sh, days_absent: e.target.value.replace(/\D/g, '') })} onBlur={(e) => save({ days_absent: e.target.value })} /></label>
          </>
        )}

        <button className="btn btn-soft" disabled={!r} onClick={showPdf}>👁 Preview result</button>
        {notice ? (
          <>
            {!composing ? (
              <button className="btn btn-primary" style={{ marginTop: 8 }} onClick={() => setComposing(true)}>↻ Resend this result to the parents</button>
            ) : (
              <div className="resend">
                <div className="section-title">Resend to {to.length ? to.map((x) => parentName(fam, x.to)).join(' and ') : '— no WhatsApp number'}</div>
                <textarea className="wa-edit" rows={7} value={text} onChange={(e) => setText(e.target.value)} />
                <p className="note">📎 {resultFileName(kid.cls, term, kid)} — made from the result as it is now.</p>
                <button className="btn btn-primary" disabled={!!busy || !to.length || !text.trim()} onClick={send}>{busy || 'Send now'}</button>
              </div>
            )}
            {notice.by_hand && <p className="note"><button className="link" onClick={onUnmark}>Not sent after all? Undo “marked as sent”</button></p>}
          </>
        ) : (
          <>
            {!wasReady && (
              <label className="check" style={{ marginTop: 10 }}>
                <input type="checkbox" checked={forced.has(kid.id)} onChange={(e) => onForce(e.target.checked)} />
                <span>Send anyway, with what is missing, in the {fam.surname ? `${titleCase(fam.surname)} family's` : "family's"} next message</span>
              </label>
            )}
            <button className="btn btn-soft" style={{ marginTop: 8 }} onClick={onMarkSent}>✓ Mark as sent (I sent it outside the app)</button>
          </>
        )}
        {preview && (
          <PdfPreview title={titleCase(fullName(kid))} blob={preview.blob} onClose={() => setPreview(null)}
            actions={<button className="btn btn-primary" onClick={() => saveBlob(preview.blob, resultFileName(kid.cls, term, kid))}>⬇ Download PDF</button>} />
        )}
      </div>
    </div>
  );
}
