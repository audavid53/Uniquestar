import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, fullName, signedUrls } from '../supabase.js';
import { TRAITS, TRAIT_RATINGS, gradeOf, ordinal } from '../lib/grading.js';
import { buildResultDocx, saveBlob } from '../lib/docx.js';
import { computeResults, loadResultData, resultsPdf, sheetFor } from '../lib/resultSheet.js';
import TermPills from '../components/TermPills.jsx';
import PdfPreview from '../components/PdfPreview.jsx';
import { recall, remember } from '../lib/memory.js';
import { leadTitle } from '../lib/teaching.js';
import { StageBar, statusOf, useClassRows } from '../components/ClassStatus.jsx';
import { childLeft, historyLine, reviewSummary, sendAction } from '../lib/resultReview.js';

const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
const fmt = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 100) / 100));

export default function Results({ ctx }) {
  const { cls, terms, currentTerm, notify } = ctx;
  // pre-nursery and crèche: letters and a comment per subject, no numbers or positions
  const letters = cls.template_key === 'pre_nursery';
  const [termId, setTermId] = useState(currentTerm.id);
  const term = terms.find((t) => t.id === termId) || currentTerm;
  const [data, setData] = useState(null);
  const [open, setOpenRaw] = useState(null);
  // the child whose result was open last time in this class reopens when you come back
  const setOpen = (st) => { remember(`child:${cls.id}`, st?.id ?? null); setOpenRaw(st); };
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState(null); // { title, file, blob }
  const [rows] = useClassRows(ctx);
  const [show, setShow] = useState('all'); // all | left | done | issues
  const [sending, setSending] = useState(false);
  // where the class's results stand: the submission (sent / sent back / approved) and the reviewer's issues
  const [review, setReview] = useState(null);
  const loadReview = useCallback(async () => {
    const [s, i] = await Promise.all([
      supabase.from('result_submissions').select('*').eq('class_id', cls.id).eq('term_id', term.id).maybeSingle(),
      supabase.from('result_issues').select('*').eq('class_id', cls.id).eq('term_id', term.id).order('raised_at'),
    ]);
    // before the review tables exist the page works as it did, without sending
    if (s.error || i.error) return setReview({ off: true, sub: null, issues: [] });
    setReview({ sub: s.data, issues: i.data });
  }, [cls.id, term.id]);
  useEffect(() => { setReview(null); loadReview(); }, [loadReview]);
  const reloadAll = () => { load(); loadReview(); };

  const load = useCallback(async () => {
    try { setData(await loadResultData(cls, term)); } catch (e) { notify(e.message); }
  }, [cls.id, term.id, notify]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const calc = useMemo(() => data && computeResults(cls, data), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const openIssues = useMemo(() => (review?.issues || []).filter((i) => !i.resolved_at), [review]);
  // what is still left on each child's result
  const left = useMemo(() => {
    if (!data) return {};
    const kidOf = Object.fromEntries((rows?.kids || []).map((k) => [k.id, k]));
    return Object.fromEntries(data.students.map((st) => [st.id, childLeft({
      cls, subjects: data.subjects, scores: data.scores[st.id], sheet: data.sheets[st.id],
      kid: kidOf[st.id] || null, issues: openIssues.filter((i) => i.student_id === st.id),
    })]));
  }, [data, rows, openIssues]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!data || open) return;
    const last = recall(`child:${cls.id}`);
    const st = last && data.students.find((x) => x.id === last);
    if (st) setOpenRaw(st);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Everything printed on one child's result sheet. */
  const sheet = (st) => sheetFor({ cls, term, data, calc, st });
  const baseName = (st) => `${cls.name} - ${fullName(st).toUpperCase()}`.replace(/[\\/:*?"<>|]/g, '');
  const pdfOf = resultsPdf;

  /** Make the PDF and show it; it is downloaded from the preview. */
  async function showPdf(title, file, make) {
    setPreview({ title, file, blob: null });
    try {
      const blob = await make();
      setPreview((v) => (v && v.file === file ? { ...v, blob } : v));
    } catch (e) { notify(e.message); setPreview(null); }
    setBusy('');
  }
  async function downloadOne(st, word) {
    if (!word) return showPdf(fullName(st).toUpperCase(), `${baseName(st)}.pdf`, async () => pdfOf([await sheet(st)], baseName(st)));
    setBusy('Preparing…');
    try { saveBlob(await buildResultDocx(await sheet(st)), `${baseName(st)}.docx`); } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function downloadAll() {
    const ready = data.students.filter((s) => calc.perStudent[s.id].subjectsTaken);
    if (!ready.length) return notify('No marks have been entered yet.');
    const name = `${cls.name} results ${term.name} ${term.session}`.replace(/\//g, '-');
    return showPdf(`${cls.name} — ${ready.length} result sheet${ready.length === 1 ? '' : 's'}`, `${name}.pdf`, async () => {
      const sheets = [];
      for (const [i, st] of ready.entries()) {
        setBusy(`Preparing ${i + 1} of ${ready.length}…`);
        sheets.push(await sheet(st));
      }
      setBusy('Making the PDF…');
      return pdfOf(sheets, name);
    });
  }

  if (!data) return <div className="loading">Loading…</div>;
  if (!data.students.length) return <div className="empty">No children in {cls.name} yet.</div>;
  // the steps are for the current term: comments written here count straight away
  const live = rows && term.id === currentTerm.id
    ? { ...rows, sheets: data.sheets } : rows;
  const status = statusOf(ctx, live);
  // children with no marks at all get no result sheet (usually they have left): not counted as left
  const noSheet = new Set(term.id === currentTerm.id ? status?.unmarked || [] : []);
  const ids = data.students.map((s) => s.id).filter((id) => !noSheet.has(id));
  const summary = reviewSummary(ids, left, openIssues);
  const canSend = !review?.off && ctx.full;
  const action = sendAction(review?.sub, summary);
  const issuesOf = (id) => openIssues.filter((i) => i.student_id === id).length;
  const matches = (st) => show === 'all' ? true
    : show === 'left' ? !noSheet.has(st.id) && summary.unresolvedIds.includes(st.id)
    : show === 'done' ? left[st.id]?.done
    : issuesOf(st.id) > 0;
  const order = [...data.students].sort((a, b) => (calc.perStudent[a.id].position ?? 1e9) - (calc.perStudent[b.id].position ?? 1e9));
  const shown = order.filter(matches);
  const approved = review?.sub?.status === 'approved';
  const kidsWithIssues = data.students.filter((s) => issuesOf(s.id)).length;

  return (
    <>
      <StageBar status={status} page="results" go={ctx.go} />
      <TermPills terms={terms} value={term.id} onChange={(id) => { setData(null); setTermId(id); setReview(null); }} />
      {ctx.isAdmin && <ReviewQueue ctx={ctx} term={term} />}
      {review && !review.off && (
        <ReviewPanel ctx={ctx} term={term} review={review} summary={summary} onChanged={reloadAll}
          onResend={() => setSending(true)} />
      )}
      {calc && calc.ranked < data.students.length && <p className="hello">Some children still have no marks. <button className="link" onClick={() => ctx.go('scores')}>Go back to Enter scores</button></p>}
      <div className="summary">
        <div><b>{summary.done} of {summary.of}</b><span>marked done</span></div>
        <div><b>{summary.unresolved}</b><span>{summary.unresolved === 1 ? 'child' : 'children'} with something left</span></div>
        {!letters && <div><b>{calc.classAverage ?? '—'}</b><span>class average</span></div>}
      </div>
      <div className="pills" role="tablist" aria-label="Show">
        {[['all', `All (${data.students.length})`], ['left', `Left (${summary.unresolved})`], ['done', `Done (${summary.done})`], ['issues', `Issues (${kidsWithIssues})`]]
          .filter(([k]) => k !== 'issues' || kidsWithIssues)
          .map(([k, l]) => <button key={k} role="tab" aria-selected={show === k} className={`pill ${show === k ? 'on' : ''} ${k === 'done' ? 'done' : ''}`} onClick={() => setShow(k)}>{l}</button>)}
      </div>
      <div className="card">
        {!shown.length && <div className="empty">{show === 'left' ? 'Nothing left on any child ✓' : show === 'done' ? 'No child is marked done yet.' : 'No children here.'}</div>}
        {shown.map((st) => {
          const p = calc.perStudent[st.id];
          const l = left[st.id] || { items: [], left: 0, done: false };
          const issues = issuesOf(st.id);
          const state = noSheet.has(st.id) ? { cls: '', text: 'No marks · no result sheet' }
            : l.done && !l.left ? { cls: 'ok', text: '✓ Done' }
            : l.done ? { cls: 'warn', text: `Done · ${l.left} left` }
            : !l.left ? { cls: 'blue', text: 'Ready to mark done' }
            : { cls: 'warn', text: `${l.left} left` };
          return (
            <div key={st.id} className="row" onClick={() => setOpen(st)}>
              <div className="main">
                <div className="name">{(fullName(st) || st.surname).toUpperCase()}</div>
                <div className="sub">{p.subjectsTaken ? (letters ? `Grade ${p.grade || '—'} · ${p.subjectsTaken} of ${data.subjects.length} subjects` : `Average ${fmt(p.average)}`) : 'No marks yet'}</div>
                <div className="tags">
                  <span className={`tag ${state.cls}`}>{state.text}</span>
                  {issues > 0 && <span className="tag bad">⚠ {issues} {issues === 1 ? 'issue' : 'issues'}</span>}
                </div>
                {!noSheet.has(st.id) && l.left > 0 && <div className="left-line">{l.items.filter((i) => !i.issue).map((i) => i.label).join(' · ')}</div>}
              </div>
              {p.position && <div className="end"><b>{ordinal(p.position)}</b><div><span className={`tag ${p.grade === 'F' ? 'bad' : p.grade === 'A' ? 'ok' : ''}`}>{p.grade}</span></div></div>}
              <span className="chev">›</span>
            </div>
          );
        })}
      </div>
      <p className="hello">Tap a child to see what is left, write their comment and behaviour, and <b>mark the result done</b>. When the class is ready, send the results for review.</p>
      <TeacherLine ctx={ctx} name={data.teacherName} />
      {busy && <p className="note">{busy}</p>}
      {canSend && !approved ? (
        <>
          <button className="btn btn-soft" disabled={!!busy} onClick={downloadAll}>👁 Preview whole class (PDF)</button>
          <button className={`btn fab ${action.issues ? 'btn-warn' : 'btn-primary'}`} disabled={!!busy} onClick={() => setSending(true)}>📤 {action.label}</button>
        </>
      ) : (
        <button className="btn btn-primary fab" disabled={!!busy} onClick={downloadAll}>👁 Preview whole class (PDF)</button>
      )}
      {preview && (
        <PdfPreview title={preview.title} blob={preview.blob} busy={busy} onClose={() => setPreview(null)}
          actions={<button className="btn btn-primary" onClick={() => saveBlob(preview.blob, preview.file)}>⬇ Download PDF</button>} />
      )}

      {sending && <SendSheet ctx={ctx} term={term} sub={review?.sub} summary={summary} left={left} students={data.students}
        onOpen={(st) => { setSending(false); setOpen(st); }} onClose={() => setSending(false)}
        onSent={() => { setSending(false); loadReview(); }} />}

      {open && <ChildResult ctx={ctx} st={open} data={data} calc={calc} term={term} busy={busy} letters={letters}
        left={left[open.id]} issues={(review?.issues || []).filter((i) => i.student_id === open.id)} reviewOn={!!review && !review.off}
        onIssues={reloadAll}
        onDownload={(word) => downloadOne(open, word)} onClose={() => setOpen(null)}
        onSheet={(patch) => setData((d) => ({ ...d, sheets: { ...d.sheets, [open.id]: { ...(d.sheets[open.id] || {}), ...patch } } }))} />}
    </>
  );
}

const when = (at) => (at ? new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * Where the class's results stand: not sent, sent for review, sent back (with the reviewer's issues),
 * or approved. Administrators review here: approve, send back, or raise an issue on the whole class.
 */
function ReviewPanel({ ctx, term, review, summary, onChanged, onResend }) {
  const { cls, isAdmin, full, notify } = ctx;
  const { sub } = review;
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const classIssues = review.issues.filter((i) => !i.student_id);

  async function run(fn, args, okMsg) {
    setBusy(true);
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) return notify(error.message);
    setNote('');
    notify(okMsg);
    onChanged();
  }
  const decide = (approve) => run('review_results', { p_class: cls.id, p_term: term.id, p_approve: approve, p_note: note },
    approve ? 'Results approved ✓' : 'Sent back to the teacher');
  const raise = () => run('raise_result_issue', { p_class: cls.id, p_term: term.id, p_student: null, p_note: note }, 'Issue added');
  const resolve = (i, yes) => run('resolve_result_issue', { p_issue: i.id, p_resolved: yes }, yes ? 'Marked fixed ✓' : 'Opened again');

  const tone = !sub ? '' : sub.status === 'approved' ? 'ok' : sub.status === 'returned' ? 'bad' : 'warn';
  const title = !sub ? 'Not sent for review yet'
    : sub.status === 'approved' ? 'Results approved ✓'
    : sub.status === 'returned' ? 'Sent back after review — fix and resend'
    : sub.round > 1 ? `Resent for review (round ${sub.round}) — waiting` : 'Sent for review — waiting';

  return (
    <div className={`review ${tone}`}>
      <div className="review-head">
        <b>{title}</b>
        {sub && <small>{sub.status === 'sent' ? `Sent ${when(sub.sent_at)}` : `Reviewed ${when(sub.reviewed_at)}`}{sub.round ? ` · round ${sub.round}` : ''}</small>}
      </div>
      {!sub && <p>{summary.done} of {summary.of} marked done. {summary.unresolved ? `${summary.unresolved} still ${summary.unresolved === 1 ? 'has' : 'have'} something left — you can still send, with a note.` : 'Everything is in — send the results when you are ready.'}</p>}
      {sub?.status === 'sent' && (sub.left_count || sub.issue_count) ? <p>Sent with {[sub.left_count && `${sub.left_count} ${sub.left_count === 1 ? 'child' : 'children'} unresolved`, sub.issue_count && `${sub.issue_count} open ${sub.issue_count === 1 ? 'issue' : 'issues'}`].filter(Boolean).join(' and ')}.</p> : null}
      {sub?.sent_note && sub.status === 'sent' && <p className="quote">Teacher: “{sub.sent_note}”</p>}
      {sub?.review_note && sub.status !== 'sent' && <p className="quote">Reviewer: “{sub.review_note}”</p>}
      {sub?.status === 'returned' && summary.openIssues > 0 && <p>{summary.openIssues} {summary.openIssues === 1 ? 'issue' : 'issues'} to fix — they are listed on each child (filter “Issues”).</p>}

      {classIssues.length > 0 && (
        <ul className="issues">
          {classIssues.map((i) => (
            <li key={i.id} className={i.resolved_at ? 'fixed' : ''}>
              <span>{i.resolved_at ? '✓' : '⚠'} {i.note} <small>(whole class)</small></span>
              {full && <button className="link" disabled={busy} onClick={() => resolve(i, !i.resolved_at)}>{i.resolved_at ? 'Reopen' : 'Mark fixed'}</button>}
            </li>
          ))}
        </ul>
      )}

      {sub?.status === 'approved' && full && <p><button className="link" onClick={onResend}>Changed something? Resend for review</button></p>}

      {isAdmin && sub && sub.status !== 'approved' && (
        <div className="review-act">
          <label className="field"><span>{sub.status === 'sent' ? 'Your review (what needs fixing, or a word of thanks)' : 'Note'}</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Some comments are too short; check the ages." /></label>
          <div className="two">
            <button className="btn btn-soft" disabled={busy || sub.status !== 'sent'} onClick={() => decide(false)}>↩ Send back</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => decide(true)}>✓ Approve</button>
          </div>
          <p className="note"><button className="link" disabled={busy || !note.trim()} onClick={raise}>Add as an issue for the whole class</button> · issues on one child are raised from that child's result.</p>
        </div>
      )}

      {sub?.history?.length > 0 && (
        <>
          <button className="link" onClick={() => setHistory(!history)}>{history ? 'Hide history' : `History (${sub.history.length})`}</button>
          {history && (
            <ol className="review-history">
              {[...sub.history].reverse().map((h, k) => {
                const line = historyLine(h);
                return <li key={k}><b>{line.title}</b><small>{line.sub}</small>{line.note && <span>“{line.note}”</span>}</li>;
              })}
            </ol>
          )}
        </>
      )}
    </div>
  );
}

/** Administrators: the classes whose results are waiting for review this term. */
function ReviewQueue({ ctx, term }) {
  const [list, setList] = useState([]);
  useEffect(() => {
    let live = true;
    supabase.from('result_submissions').select('class_id, round, sent_at, left_count, issue_count').eq('term_id', term.id).eq('status', 'sent').order('sent_at')
      .then(({ data }) => { if (live) setList(data || []); });
    return () => { live = false; };
  }, [term.id, ctx.cls.id]);
  const others = list.filter((x) => x.class_id !== ctx.cls.id);
  if (!others.length) return null;
  const name = (id) => ctx.classes.find((c) => c.id === id)?.name || 'A class';
  return (
    <div className="banner warn">
      Waiting for your review:{' '}
      {others.map((x, k) => (
        <React.Fragment key={x.class_id}>{k ? ', ' : ''}<button className="link" onClick={() => ctx.go('results', x.class_id)}>{name(x.class_id)}{x.round > 1 ? ` (round ${x.round})` : ''}{x.left_count || x.issue_count ? ' ⚠' : ''}</button></React.Fragment>
      ))}
    </div>
  );
}

/**
 * Send (or resend) the class's results for review: what is done, every child with something left,
 * and the issues still open. The teacher can send with issues unresolved, with a note for the reviewer.
 */
function SendSheet({ ctx, term, sub, summary, left, students, onOpen, onClose, onSent }) {
  const { cls, notify } = ctx;
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const action = sendAction(sub, summary);
  const byId = Object.fromEntries(students.map((s) => [s.id, s]));

  async function send() {
    setBusy(true);
    const { error } = await supabase.rpc('send_results', { p_class: cls.id, p_term: term.id, p_note: note, p_left: summary.unresolved });
    setBusy(false);
    if (error) return notify(error.message);
    notify(sub ? 'Results resent for review ✓' : 'Results sent for review ✓');
    onSent();
  }

  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label={action.verb}>
        <div className="grabber" />
        <div className="sheet-head"><h3>{action.verb}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="summary">
          <div><b>{summary.done} of {summary.of}</b><span>marked done</span></div>
          <div><b>{summary.unresolved}</b><span>with something left</span></div>
          <div><b>{summary.openIssues}</b><span>open review {summary.openIssues === 1 ? 'issue' : 'issues'}</span></div>
        </div>
        {action.issues === 0 ? (
          <p className="banner ok">Every child is marked done and nothing is left. ✓</p>
        ) : (
          <>
            <p className="banner warn">{action.issues} {action.issues === 1 ? 'issue is' : 'issues are'} unresolved. You can still send — say what is outstanding so the reviewer knows.</p>
            <div className="section-title">What is left</div>
            <div className="card">
              {summary.unresolvedIds.map((id) => {
                const l = left[id];
                const st = byId[id];
                return (
                  <button key={id} className="left-row" onClick={() => onOpen(st)}>
                    <b>{(fullName(st) || st.surname).toUpperCase()}</b>
                    <small>{[!l.done && 'not marked done', ...l.items.map((i) => i.label)].filter(Boolean).join(' · ')}</small>
                  </button>
                );
              })}
              {summary.classIssues.map((i) => (
                <div key={i.id} className="left-row"><b>Whole class</b><small>Reviewer: {i.note}</small></div>
              ))}
            </div>
          </>
        )}
        <label className="field"><span>Note for the reviewer{action.issues ? ' (what is outstanding, and why)' : ' (optional)'}</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={action.issues ? 'e.g. Two Maths exam marks are still with the subject teacher.' : 'e.g. All done, thank you.'} /></label>
        <button className={`btn ${action.issues ? 'btn-warn' : 'btn-primary'}`} disabled={busy} onClick={send}>{busy ? 'Sending…' : `📤 ${action.label}`}</button>
        <p className="note">The reviewer sees where each child stands. You can keep working on the results and resend at any time.</p>
      </div>
    </div>
  );
}

function ChildResult({ ctx, st, data, calc, term, busy, letters, left, issues, reviewOn, onIssues, onDownload, onClose, onSheet }) {
  const { notify, flashSaved, profile, isAdmin, full } = ctx;
  const p = calc.perStudent[st.id];
  const sh = data.sheets[st.id] || {};
  const [url, setUrl] = useState(null);
  const [issueNote, setIssueNote] = useState('');
  useEffect(() => { signedUrls([st.photo_path]).then((m) => setUrl(m[st.photo_path] || null)); }, [st.photo_path]);
  const l = left || { items: [], left: 0, done: false };
  const isDone = !!sh.done_at;
  const resolved = issues.filter((i) => i.resolved_at);

  /** Save and close; the first time, mark the result done (asking when something is still left). */
  async function markDone() {
    if (isDone) { await save({}); return onClose(); }
    if (l.left && !window.confirm(`Still left on ${fullName(st)}'s result:\n\n• ${l.items.map((i) => i.label).join('\n• ')}\n\nMark it done anyway?`)) return;
    if (await save({ done_at: new Date().toISOString(), done_by: profile.id })) onClose();
  }
  async function notDone() { await save({ done_at: null, done_by: null }); }

  async function save(patch) {
    onSheet(patch);
    const next = { ...sh, ...patch };
    const row = {
      student_id: st.id, term_id: term.id, days_absent: n(next.days_absent), traits: next.traits || {},
      comment: next.comment || null, teacher_name: next.teacher_name || null, updated_by: profile.id,
    };
    if ('done_at' in patch) Object.assign(row, { done_at: patch.done_at, done_by: patch.done_by });
    const { error } = await supabase.from('result_sheets').upsert(row, { onConflict: 'student_id,term_id' });
    if (error) { notify(error.message); return false; }
    flashSaved();
    return true;
  }

  async function rpc(fn, args, okMsg) {
    const { error } = await supabase.rpc(fn, args);
    if (error) return notify(error.message);
    notify(okMsg);
    onIssues();
  }
  async function raise() {
    if (!issueNote.trim()) return;
    await rpc('raise_result_issue', { p_class: ctx.cls.id, p_term: term.id, p_student: st.id, p_note: issueNote }, 'Issue raised — the result goes back to not done');
    onSheet({ done_at: null, done_by: null });
    setIssueNote('');
  }

  const doneLabel = isDone ? 'Save ✓' : 'Mark done ✓';
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label="Result">
        <div className="grabber" />
        <div className="sheet-head sticky">
          <h3>{fullName(st)}</h3>
          <button className="btn btn-primary btn-save" onClick={markDone}>{doneLabel}</button>
          <button className="x" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="row" style={{ cursor: 'default' }}>
          <div className="avatar" style={url ? { backgroundImage: `url(${url})` } : {}}>{!url && (st.first_name || '?').charAt(0)}</div>
          <div className="main">
            {letters ? <div className="name">Total grade {p.grade || '—'}</div> : <>
              <div className="name">{p.position ? `${ordinal(p.position)} of ${calc.ranked}` : 'Not ranked yet'}</div>
              <div className="sub">Total {fmt(p.total) || '—'} · Average {fmt(p.average) || '—'} · Grade {p.grade || '—'}</div>
            </>}
          </div>
        </div>

        <div className={`left-box ${isDone && !l.left ? 'ok' : l.left ? 'warn' : 'blue'}`}>
          <div className="left-head">
            <b>{isDone ? (l.left ? `Marked done · ${l.left} still left` : '✓ Marked done') : l.left ? `What's left (${l.left})` : 'Nothing left — ready to mark done'}</b>
            {isDone && full && <button className="link" onClick={notDone}>Not done yet</button>}
          </div>
          {l.left > 0 && (
            <ul>
              {l.items.map((i) => (
                <li key={i.key} className={i.issue ? 'issue' : ''}>
                  <span>{i.issue ? '⚠' : '○'} {i.label}</span>
                  {i.issue && full && <button className="link" onClick={() => rpc('resolve_result_issue', { p_issue: i.issue.id, p_resolved: true }, 'Marked fixed ✓')}>Mark fixed</button>}
                  {i.issue && isAdmin && <button className="link danger" onClick={async () => { const { error } = await supabase.from('result_issues').delete().eq('id', i.issue.id); if (error) notify(error.message); else onIssues(); }}>Remove</button>}
                </li>
              ))}
            </ul>
          )}
          {resolved.length > 0 && (
            <ul className="fixed">
              {resolved.map((i) => (
                <li key={i.id}><span>✓ Fixed: {i.note}</span>{full && <button className="link" onClick={() => rpc('resolve_result_issue', { p_issue: i.id, p_resolved: false }, 'Opened again')}>Reopen</button>}</li>
              ))}
            </ul>
          )}
        </div>
        {isAdmin && reviewOn && (
          <div className="raise">
            <input className="input" value={issueNote} onChange={(e) => setIssueNote(e.target.value)} placeholder="Raise an issue on this result (reviewer)" />
            <button className="btn btn-soft btn-save" disabled={!issueNote.trim()} onClick={raise}>Raise</button>
          </div>
        )}

        <div className="section-title">Marks</div>
        <table className="mini-table"><tbody>
          {data.subjects.map((s) => {
            const sc = data.scores[st.id]?.[s.id] || {};
            const missed = (sc.absent || []).length ? ` (absent: ${sc.absent.map((k) => ({ ca1: 'CA 1', ca2: 'CA 2', ca: 'CA', exam: 'exam' }[k])).join(', ')})` : '';
            if (letters) return <tr key={s.id}><td>{s.name}{missed}</td><td>{sc.ca_grade || '—'}</td><td><b>{sc.exam_grade || '—'}</b></td></tr>;
            return <tr key={s.id}><td>{s.name}{missed}</td><td>{fmt(p.subjectTotals[s.id]) || '—'}</td><td><b>{gradeOf(p.subjectTotals[s.id])}</b></td></tr>;
          })}
        </tbody></table>

        <div className="section-title">Behaviour (A = best)</div>
        <div className="traits">
          {TRAITS.map(([k, label]) => (
            <label key={k}>{label}
              <select value={sh.traits?.[k] || ''} onChange={(e) => save({ traits: { ...(sh.traits || {}), [k]: e.target.value } })}>
                <option value="">–</option>{TRAIT_RATINGS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
          ))}
        </div>

        <div className="section-title">Teacher's comment</div>
        <label className="field">
          <textarea value={sh.comment || ''}
            onChange={(e) => onSheet({ comment: e.target.value })} onBlur={(e) => save({ comment: e.target.value })} />
        </label>
        <div className="two">
          <label className="field"><span>Days absent</span>
            <input inputMode="numeric" value={sh.days_absent ?? ''} onChange={(e) => onSheet({ days_absent: e.target.value.replace(/\D/g, '') })} onBlur={(e) => save({ days_absent: e.target.value })} /></label>
          {data.teacherName ? (
            <div className="field"><span>Teacher on the sheet</span><b className="caps">{data.teacherName}</b></div>
          ) : (
            <label className="field"><span>Teacher's name (this class has no {leadTitle(ctx.cls).toLowerCase()} yet)</span>
              <input className="caps" value={sh.teacher_name ?? ''} onChange={(e) => onSheet({ teacher_name: e.target.value.toUpperCase() })} onBlur={(e) => save({ teacher_name: e.target.value.toUpperCase() })} /></label>
          )}
        </div>
        <div className="two" style={{ marginTop: 6 }}>
          <button className="btn btn-soft" disabled={!p.subjectsTaken || !!busy} onClick={() => onDownload(false)}>{busy || '👁 Preview result'}</button>
          <button className="btn btn-primary" onClick={markDone}>{doneLabel}</button>
        </div>
        {p.subjectsTaken > 0 && <p className="note"><button className="link" disabled={!!busy} onClick={() => onDownload(true)}>Word copy (.docx)</button></p>}
      </div>
    </div>
  );
}

/** Whose name prints as TEACHER, and where to change it. */
function TeacherLine({ ctx, name }) {
  const lead = leadTitle(ctx.cls).toLowerCase();
  if (!name) return <p className="note" style={{ textAlign: 'left' }}>{ctx.cls.name} has no approved {lead} yet, so type the teacher's name on each child's result. The admin assigns the {lead} under Admin.</p>;
  return (
    <p className="note" style={{ textAlign: 'left' }}>
      Result sheets are signed by the {lead}: <b>{name}</b>.{' '}
      {ctx.full && !ctx.isAdmin ? <>To change how your name is written, open <button className="link" onClick={() => ctx.go('profile')}>My profile</button>.</> : 'The teacher can change how their name is written in their profile.'}
    </p>
  );
}
