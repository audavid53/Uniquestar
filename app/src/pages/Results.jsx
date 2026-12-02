import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, fullName, signedUrls } from '../supabase.js';
import { TRAITS, TRAIT_RATINGS, ageOn, computeClass, gradeOf, ordinal, remarkOf } from '../lib/grading.js';
import { buildResultDocx, saveBlob, zipFiles } from '../lib/docx.js';
import TermPills from '../components/TermPills.jsx';

const TERM_WORD = { '1st Term': 'FIRST TERM', '2nd Term': 'SECOND TERM', '3rd Term': 'THIRD TERM' };
const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
const fmt = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 100) / 100));

export function suggestComment(first, average) {
  const who = first || 'This pupil';
  return {
    A: `${who} has produced an excellent result this term. Keep up the outstanding work!`,
    B2: `${who} has done very well this term. Keep aiming higher.`,
    B3: `${who} has put in a good performance. With more effort, an excellent result is within reach.`,
    C: `${who} has made average progress. More attention to studies will bring better results.`,
    D: `${who} has passed but needs to work harder and practise more at home.`,
    E: `${who} needs more support and dedication to improve next term.`,
    F: `${who} needs serious improvement. Parents are invited to discuss support with the teacher.`,
  }[gradeOf(average)] || '';
}

export default function Results({ ctx }) {
  const { cls, terms, currentTerm, notify, profile } = ctx;
  const [termId, setTermId] = useState(currentTerm.id);
  const term = terms.find((t) => t.id === termId) || currentTerm;
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState('');
  const [editSubjects, setEditSubjects] = useState(false);

  const load = useCallback(async () => {
    const [subs, studs] = await Promise.all([
      supabase.from('subjects').select('*').eq('class_id', cls.id).order('sort_order'),
      supabase.from('students').select('*').eq('class_id', cls.id).eq('active', true).order('surname').order('first_name'),
    ]);
    if (subs.error || studs.error) return notify((subs.error || studs.error).message);
    const ids = studs.data.map((s) => s.id);
    const [sc, sh] = ids.length ? await Promise.all([
      supabase.from('scores').select('*').eq('term_id', term.id).in('student_id', ids),
      supabase.from('result_sheets').select('*').eq('term_id', term.id).in('student_id', ids),
    ]) : [{ data: [] }, { data: [] }];
    const scores = {};
    for (const r of sc.data || []) (scores[r.student_id] ||= {})[r.subject_id] = { ca1: r.ca1, ca2: r.ca2, exam: r.exam };
    setData({ subjects: subs.data, students: studs.data, scores, sheets: Object.fromEntries((sh.data || []).map((r) => [r.student_id, r])) });
  }, [cls.id, term.id, notify]);
  useEffect(() => { load(); }, [load]);

  const calc = useMemo(() => data && computeClass(data.students, data.subjects, data.scores), [data]);

  async function build(st) {
    const sum = calc.perStudent[st.id];
    const sh = data.sheets[st.id] || {};
    const rows = data.subjects.filter((sub) => sum.subjectTotals[sub.id] !== null).map((sub) => {
      const sc = data.scores[st.id][sub.id];
      const total = sum.subjectTotals[sub.id];
      const grade = gradeOf(total);
      return {
        subject: sub.name, ca1: fmt(sc.ca1), ca2: fmt(sc.ca2), ca: fmt((n(sc.ca1) || 0) + (n(sc.ca2) || 0)), exam: fmt(sc.exam),
        total: fmt(total), grade, remark: remarkOf(grade), pos: ordinal(calc.subjectPositions[sub.id][st.id]),
      };
    });
    const fields = {
      name: fullName(st).toUpperCase(), class: cls.print_label, term: TERM_WORD[term.name] || term.name.toUpperCase(),
      session: term.session, reg_no: st.reg_no || '', days_absent: fmt(sh.days_absent), school_days: term.school_days ?? '',
      age: ageOn(st.date_of_birth, term.ends_on ? new Date(term.ends_on) : new Date()), sex: (st.sex || '').charAt(0),
      total_score: fmt(sum.total), average: fmt(sum.average), class_average: fmt(calc.classAverage),
      overall_grade: cls.template_key === 'pre_nursery' && sum.grade ? `${sum.grade} - ${remarkOf(sum.grade)}` : sum.grade,
      comment: sh.comment || suggestComment(st.first_name, sum.average),
      teacher: sh.teacher_name || profile.full_name || '',
      ...Object.fromEntries(TRAITS.map(([k]) => [k, sh.traits?.[k] || ''])),
    };
    let photo = null;
    if (st.photo_path) photo = (await supabase.storage.from('photos').download(st.photo_path)).data || null;
    return buildResultDocx({ templateKey: cls.template_key, fields, rows, photo });
  }
  const fileName = (st) => `${cls.name} - ${fullName(st)}.docx`.replace(/[\\/:*?"<>|]/g, '');

  async function downloadOne(st) {
    setBusy('Preparing…');
    try { saveBlob(await build(st), fileName(st)); } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function downloadAll() {
    const ready = data.students.filter((s) => calc.perStudent[s.id].subjectsTaken);
    if (!ready.length) return notify('No marks have been entered yet.');
    try {
      const files = [];
      for (const [i, st] of ready.entries()) {
        setBusy(`Preparing ${i + 1} of ${ready.length}…`);
        files.push({ name: fileName(st), blob: await build(st) });
      }
      saveBlob(await zipFiles(files), `${cls.name} results ${term.name} ${term.session}.zip`.replace(/\//g, '-'));
    } catch (e) { notify(e.message); }
    setBusy('');
  }

  if (!data) return <div className="loading">Loading…</div>;
  if (!data.students.length) return <div className="empty">No children in {cls.name} yet.</div>;
  const order = [...data.students].sort((a, b) => (calc.perStudent[a.id].position ?? 1e9) - (calc.perStudent[b.id].position ?? 1e9));

  return (
    <>
      <TermPills terms={terms} value={term.id} onChange={(id) => { setData(null); setTermId(id); }} />
      <div className="summary">
        <div><b>{calc.classAverage ?? '—'}</b><span>class average</span></div>
        <div><b>{calc.ranked} of {data.students.length}</b><span>have marks</span></div>
      </div>
      <div className="card">
        {order.map((st) => {
          const p = calc.perStudent[st.id];
          return (
            <div key={st.id} className="row" onClick={() => setOpen(st)}>
              <div className="main">
                <div className="name">{fullName(st) || st.surname}</div>
                <div className="sub">{p.subjectsTaken ? `${p.subjectsTaken} of ${data.subjects.length} subjects · average ${fmt(p.average)}` : 'No marks yet'}</div>
              </div>
              {p.position && <div className="end"><b>{ordinal(p.position)}</b><div><span className={`tag ${p.grade === 'F' ? 'bad' : p.grade === 'A' ? 'ok' : ''}`}>{p.grade}</span></div></div>}
              <span className="chev">›</span>
            </div>
          );
        })}
      </div>
      <p className="note"><button className="link" onClick={() => setEditSubjects(true)}>Change the subject list</button></p>
      {busy && <p className="note">{busy}</p>}
      <button className="btn btn-primary fab" disabled={!!busy} onClick={downloadAll}>⬇ Download whole class</button>

      {open && <ChildResult ctx={ctx} st={open} data={data} calc={calc} term={term} busy={busy}
        onDownload={() => downloadOne(open)} onClose={() => setOpen(null)}
        onSheet={(patch) => setData((d) => ({ ...d, sheets: { ...d.sheets, [open.id]: { ...(d.sheets[open.id] || {}), ...patch } } }))} />}
      {editSubjects && <SubjectEditor ctx={ctx} subjects={data.subjects} onClose={() => { setEditSubjects(false); load(); ctx.reload(); }} />}
    </>
  );
}

function ChildResult({ ctx, st, data, calc, term, busy, onDownload, onClose, onSheet }) {
  const { notify, flashSaved, profile } = ctx;
  const p = calc.perStudent[st.id];
  const sh = data.sheets[st.id] || {};
  const [url, setUrl] = useState(null);
  useEffect(() => { signedUrls([st.photo_path]).then((m) => setUrl(m[st.photo_path] || null)); }, [st.photo_path]);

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
        <div className="sheet-head"><h3>{fullName(st)}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="row" style={{ cursor: 'default' }}>
          <div className="avatar" style={url ? { backgroundImage: `url(${url})` } : {}}>{!url && (st.first_name || '?').charAt(0)}</div>
          <div className="main">
            <div className="name">{p.position ? `${ordinal(p.position)} of ${calc.ranked}` : 'Not ranked yet'}</div>
            <div className="sub">Total {fmt(p.total) || '—'} · Average {fmt(p.average) || '—'} · Grade {p.grade || '—'}</div>
          </div>
        </div>

        <div className="section-title">Marks</div>
        <table className="mini-table"><tbody>
          {data.subjects.map((s) => (
            <tr key={s.id}><td>{s.name}</td><td>{fmt(p.subjectTotals[s.id]) || '—'}</td><td><b>{gradeOf(p.subjectTotals[s.id])}</b></td></tr>
          ))}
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
          <textarea value={sh.comment || ''} placeholder={suggestComment(st.first_name, p.average)}
            onChange={(e) => onSheet({ comment: e.target.value })} onBlur={(e) => save({ comment: e.target.value })} />
        </label>
        {!sh.comment && p.average !== null && <p className="note" style={{ textAlign: 'left', marginTop: -8 }}>Leave empty to use the suggested comment.</p>}
        <div className="two">
          <label className="field"><span>Days absent</span>
            <input inputMode="numeric" value={sh.days_absent ?? ''} onChange={(e) => onSheet({ days_absent: e.target.value.replace(/\D/g, '') })} onBlur={(e) => save({ days_absent: e.target.value })} /></label>
          <label className="field"><span>Teacher's name</span>
            <input value={sh.teacher_name ?? profile.full_name ?? ''} onChange={(e) => onSheet({ teacher_name: e.target.value })} onBlur={(e) => save({ teacher_name: e.target.value })} /></label>
        </div>
        <button className="btn btn-primary" disabled={!p.subjectsTaken || !!busy} onClick={onDownload}>{busy || '⬇ Download result'}</button>
      </div>
    </div>
  );
}

function SubjectEditor({ ctx, subjects, onClose }) {
  const { cls, notify } = ctx;
  const [name, setName] = useState('');
  async function add() {
    if (!name.trim()) return;
    const { error } = await supabase.from('subjects').insert({ class_id: cls.id, name: name.trim().toUpperCase(), sort_order: subjects.length + 1 });
    if (error) return notify(error.message);
    setName(''); onClose();
  }
  async function remove(s) {
    if (!window.confirm(`Remove ${s.name}? Any marks for it will be deleted.`)) return;
    const { error } = await supabase.from('subjects').delete().eq('id', s.id);
    if (error) return notify(error.message);
    onClose();
  }
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head"><h3>Subjects in {cls.name}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="card" style={{ boxShadow: 'none', padding: 0 }}>
          {subjects.map((s) => (
            <div key={s.id} className="row" style={{ cursor: 'default', minHeight: 48 }}>
              <div className="main"><div className="name" style={{ fontSize: 15 }}>{s.name}</div></div>
              <button className="link danger" onClick={() => remove(s)}>Remove</button>
            </div>
          ))}
        </div>
        <label className="field" style={{ marginTop: 12 }}><span>Add a subject</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. FRENCH" /></label>
        <button className="btn btn-primary" onClick={add}>Add subject</button>
        <p className="note">Only subjects with marks are printed on a child's result.</p>
      </div>
    </div>
  );
}
