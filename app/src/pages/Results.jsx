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
import { behaviourDone, commentDone } from '../lib/classProgress.js';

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

  const load = useCallback(async () => {
    try { setData(await loadResultData(cls, term)); } catch (e) { notify(e.message); }
  }, [cls.id, term.id, notify]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const calc = useMemo(() => data && computeResults(cls, data), [data]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const order = [...data.students].sort((a, b) => (calc.perStudent[a.id].position ?? 1e9) - (calc.perStudent[b.id].position ?? 1e9));

  return (
    <>
      <StageBar status={statusOf(ctx, live)} page="results" go={ctx.go} />
      <TermPills terms={terms} value={term.id} onChange={(id) => { setData(null); setTermId(id); }} />
      {calc && calc.ranked < data.students.length && <p className="hello">Some children still have no marks. <button className="link" onClick={() => ctx.go('scores')}>Go back to Enter scores</button></p>}
      <div className="summary">
        {!letters && <div><b>{calc.classAverage ?? '—'}</b><span>class average</span></div>}
        <div><b>{calc.ranked} of {data.students.length}</b><span>have marks</span></div>
      </div>
      <div className="card">
        {order.map((st) => {
          const p = calc.perStudent[st.id];
          return (
            <div key={st.id} className="row" onClick={() => setOpen(st)}>
              <div className="main">
                <div className="name">{(fullName(st) || st.surname).toUpperCase()}</div>
                <div className="sub">{p.subjectsTaken ? (letters ? `Grade ${p.grade || '—'} · ${p.subjectsTaken} of ${data.subjects.length} subjects` : `Average ${fmt(p.average)}`) : 'No marks yet'}</div>
                <div className="tags">
                  <span className={`tag ${commentDone(data.sheets[st.id]) ? 'ok' : 'warn'}`}>{commentDone(data.sheets[st.id]) ? '✓ Comment' : 'Comment to write'}</span>
                  <span className={`tag ${behaviourDone(data.sheets[st.id]) ? 'ok' : 'warn'}`}>{behaviourDone(data.sheets[st.id]) ? '✓ Behaviour' : 'Behaviour to rate'}</span>
                </div>
              </div>
              {p.position && <div className="end"><b>{ordinal(p.position)}</b><div><span className={`tag ${p.grade === 'F' ? 'bad' : p.grade === 'A' ? 'ok' : ''}`}>{p.grade}</span></div></div>}
              <span className="chev">›</span>
            </div>
          );
        })}
      </div>
      <p className="hello">Tap a child to write their comment and rate every behaviour; this step is done when every child has both.</p>
      <TeacherLine ctx={ctx} name={data.teacherName} />
      {busy && <p className="note">{busy}</p>}
      <button className="btn btn-primary fab" disabled={!!busy} onClick={downloadAll}>👁 Preview whole class (PDF)</button>
      {preview && (
        <PdfPreview title={preview.title} blob={preview.blob} busy={busy} onClose={() => setPreview(null)}
          actions={<button className="btn btn-primary" onClick={() => saveBlob(preview.blob, preview.file)}>⬇ Download PDF</button>} />
      )}

      {open && <ChildResult ctx={ctx} st={open} data={data} calc={calc} term={term} busy={busy} letters={letters}
        onDownload={(word) => downloadOne(open, word)} onClose={() => setOpen(null)}
        onSheet={(patch) => setData((d) => ({ ...d, sheets: { ...d.sheets, [open.id]: { ...(d.sheets[open.id] || {}), ...patch } } }))} />}
    </>
  );
}

function ChildResult({ ctx, st, data, calc, term, busy, letters, onDownload, onClose, onSheet }) {
  const { notify, flashSaved, profile } = ctx;
  const p = calc.perStudent[st.id];
  const sh = data.sheets[st.id] || {};
  const [url, setUrl] = useState(null);
  useEffect(() => { signedUrls([st.photo_path]).then((m) => setUrl(m[st.photo_path] || null)); }, [st.photo_path]);

  async function done() {
    await save({});
    onClose();
  }

  async function save(patch) {
    onSheet(patch);
    const next = { ...sh, ...patch };
    const { error } = await supabase.from('result_sheets').upsert({
      student_id: st.id, term_id: term.id, days_absent: n(next.days_absent), traits: next.traits || {},
      comment: next.comment || null, teacher_name: next.teacher_name || null, updated_by: profile.id,
    }, { onConflict: 'student_id,term_id' });
    if (error) notify(error.message); else flashSaved();
  }

  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label="Result">
        <div className="grabber" />
        <div className="sheet-head sticky">
          <h3>{fullName(st)}</h3>
          <button className="btn btn-primary btn-save" onClick={done}>Done ✓</button>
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
          <button className="btn btn-primary" onClick={done}>Done ✓</button>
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
