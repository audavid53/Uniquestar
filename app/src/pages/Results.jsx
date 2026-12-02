import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, fullName, signedUrls } from '../supabase.js';
import { LIMITS, TRAITS, TRAIT_RATINGS, ageOn, computeClass, gradeOf, ordinal, remarkOf, totalOf } from '../lib/grading.js';
import { buildResultDocx, saveBlob, zipFiles } from '../lib/docx.js';

const TERM_WORD = { '1st Term': 'FIRST TERM', '2nd Term': 'SECOND TERM', '3rd Term': 'THIRD TERM' };
const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
const fmt = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 100) / 100));

export function suggestComment(first, average) {
  const who = first || 'This pupil';
  const g = gradeOf(average);
  return {
    A: `${who} has produced an excellent result this term. Keep up the outstanding work!`,
    B2: `${who} has done very well this term. Keep aiming higher.`,
    B3: `${who} has put in a good performance. With more effort, an excellent result is within reach.`,
    C: `${who} has made average progress. More attention to studies will bring better results.`,
    D: `${who} has passed but needs to work harder and practise more at home.`,
    E: `${who} needs more support and dedication to improve next term.`,
    F: `${who} needs serious improvement. Parents are invited to discuss support with the teacher.`,
  }[g] || '';
}

export default function Results({ ctx }) {
  const { cls, terms, currentTerm, notify, profile } = ctx;
  const [termId, setTermId] = useState(currentTerm?.id);
  const [data, setData] = useState(null);
  const [mode, setMode] = useState('child');
  const [studentId, setStudentId] = useState(null);
  const [subjectId, setSubjectId] = useState(null);
  const [busy, setBusy] = useState('');
  const [editSubjects, setEditSubjects] = useState(false);
  const term = terms.find((t) => t.id === termId);

  const load = useCallback(async () => {
    const [subs, studs] = await Promise.all([
      supabase.from('subjects').select('*').eq('class_id', cls.id).order('sort_order'),
      supabase.from('students').select('*').eq('class_id', cls.id).eq('active', true).order('surname').order('first_name'),
    ]);
    if (subs.error || studs.error) return notify((subs.error || studs.error).message);
    const ids = studs.data.map((s) => s.id);
    const [sc, sh] = ids.length ? await Promise.all([
      supabase.from('scores').select('*').eq('term_id', termId).in('student_id', ids),
      supabase.from('result_sheets').select('*').eq('term_id', termId).in('student_id', ids),
    ]) : [{ data: [] }, { data: [] }];
    const scores = {};
    for (const r of sc.data || []) (scores[r.student_id] ||= {})[r.subject_id] = { ca1: fmt(r.ca1), ca2: fmt(r.ca2), exam: fmt(r.exam) };
    const sheets = Object.fromEntries((sh.data || []).map((r) => [r.student_id, r]));
    setData({ subjects: subs.data, students: studs.data, scores, sheets });
    setStudentId((cur) => cur && ids.includes(cur) ? cur : ids[0]);
    setSubjectId((cur) => cur && subs.data.some((x) => x.id === cur) ? cur : subs.data[0]?.id);
  }, [cls.id, termId, notify]);
  useEffect(() => { load(); }, [load]);

  const calc = useMemo(() => data && computeClass(data.students, data.subjects, data.scores), [data]);

  const setScore = (sid, subId, field, value) => setData((d) => ({
    ...d, scores: { ...d.scores, [sid]: { ...d.scores[sid], [subId]: { ...(d.scores[sid]?.[subId] || {}), [field]: value } } },
  }));

  async function saveScore(sid, subId) {
    const sc = data.scores[sid]?.[subId] || {};
    for (const k of ['ca1', 'ca2', 'exam']) {
      const v = n(sc[k]);
      if (v !== null && (Number.isNaN(v) || v < 0 || v > LIMITS[k])) return notify(`${k.toUpperCase()} must be between 0 and ${LIMITS[k]}.`);
    }
    const row = { student_id: sid, term_id: termId, subject_id: subId, ca1: n(sc.ca1), ca2: n(sc.ca2), exam: n(sc.exam), updated_by: profile.id };
    const { error } = row.ca1 === null && row.ca2 === null && row.exam === null
      ? await supabase.from('scores').delete().match({ student_id: sid, term_id: termId, subject_id: subId })
      : await supabase.from('scores').upsert(row, { onConflict: 'student_id,term_id,subject_id' });
    if (error) notify(error.message);
  }

  const setSheet = (sid, patch) => setData((d) => ({ ...d, sheets: { ...d.sheets, [sid]: { ...(d.sheets[sid] || {}), ...patch } } }));
  async function saveSheet(sid, patch = {}) {
    const sh = { ...(data.sheets[sid] || {}), ...patch };
    const { error } = await supabase.from('result_sheets').upsert({
      student_id: sid, term_id: termId, days_absent: n(sh.days_absent), traits: sh.traits || {},
      comment: sh.comment || null, teacher_name: sh.teacher_name || null, updated_by: profile.id,
    }, { onConflict: 'student_id,term_id' });
    if (error) notify(error.message);
  }

  async function buildFor(st, photoBlob) {
    const sum = calc.perStudent[st.id];
    const sh = data.sheets[st.id] || {};
    const rows = data.subjects.filter((sub) => sum.subjectTotals[sub.id] !== null).map((sub) => {
      const sc = data.scores[st.id][sub.id];
      const total = sum.subjectTotals[sub.id];
      const grade = gradeOf(total);
      return {
        subject: sub.name, ca1: fmt(sc.ca1), ca2: fmt(sc.ca2), ca: fmt((n(sc.ca1) || 0) + (n(sc.ca2) || 0)),
        exam: fmt(sc.exam), total: fmt(total), grade, remark: remarkOf(grade), pos: ordinal(calc.subjectPositions[sub.id][st.id]),
      };
    });
    const fields = {
      name: fullName(st).toUpperCase(), class: cls.print_label, term: TERM_WORD[term.name] || term.name.toUpperCase(),
      session: term.session, reg_no: st.reg_no || '', days_absent: fmt(sh.days_absent), school_days: term.school_days ?? '',
      age: ageOn(st.date_of_birth, term.ends_on ? new Date(term.ends_on) : new Date()), sex: (st.sex || '').charAt(0), // M / F fits the narrow SEX cell
      total_score: fmt(sum.total), average: fmt(sum.average), class_average: fmt(calc.classAverage),
      overall_grade: cls.template_key === 'pre_nursery' && sum.grade ? `${sum.grade} - ${remarkOf(sum.grade)}` : sum.grade,
      comment: sh.comment || suggestComment(st.first_name, sum.average),
      teacher: sh.teacher_name || profile.full_name || '',
      ...Object.fromEntries(TRAITS.map(([k]) => [k, sh.traits?.[k] || ''])),
    };
    return buildResultDocx({ templateKey: cls.template_key, fields, rows, photo: photoBlob });
  }

  async function photoOf(st) {
    if (!st.photo_path) return null;
    const { data: blob } = await supabase.storage.from('photos').download(st.photo_path);
    return blob || null;
  }
  const fileName = (st) => `${cls.name} - ${fullName(st) || st.id}.docx`.replace(/[\\/:*?"<>|]/g, '');

  async function downloadOne(st) {
    if (!calc.perStudent[st.id].subjectsTaken) return notify('Enter some scores first.');
    setBusy('Preparing result…');
    try { saveBlob(await buildFor(st, await photoOf(st)), fileName(st)); } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function downloadAll() {
    const ready = data.students.filter((s) => calc.perStudent[s.id].subjectsTaken);
    if (!ready.length) return notify('No scores entered yet.');
    const files = [];
    for (const [i, st] of ready.entries()) {
      setBusy(`Preparing ${i + 1} of ${ready.length}…`);
      files.push({ name: fileName(st), blob: await buildFor(st, await photoOf(st)) });
    }
    saveBlob(await zipFiles(files), `${cls.name} results - ${term.name} ${term.session}.zip`.replace(/\//g, '-'));
    setBusy('');
  }

  if (!data) return <div className="loading">Loading results…</div>;
  if (!data.students.length) return <div className="empty">No children in {cls.name} yet. Add them in Manage class.</div>;

  return (
    <>
      <div className="toolbar">
        <select value={termId} onChange={(e) => setTermId(e.target.value)} aria-label="Term">
          {terms.map((t) => <option key={t.id} value={t.id}>{t.name} {t.session}</option>)}
        </select>
        <div className="seg">
          {[['child', 'By child'], ['subject', 'By subject'], ['sheet', 'Broadsheet']].map(([k, l]) =>
            <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}
        </div>
      </div>
      <div className="stats">
        <div className="stat"><div className="k">Class average</div><div className="v">{calc.classAverage ?? '—'}</div></div>
        <div className="stat"><div className="k">Results ready</div><div className="v">{calc.ranked}/{data.students.length}</div></div>
        <div className="stat"><div className="k">Subjects</div><div className="v">{data.subjects.length}</div>
          <button className="linkish muted" onClick={() => setEditSubjects(true)}>Edit subjects</button></div>
      </div>
      <div className="toolbar">
        <button className="btn btn-primary btn-small" onClick={downloadAll} disabled={!!busy}>Download all results (.zip)</button>
        {busy && <span className="muted">{busy}</span>}
      </div>

      {mode === 'child' && (
        <ChildEntry data={data} calc={calc} studentId={studentId} setStudentId={setStudentId} setScore={setScore}
          saveScore={saveScore} setSheet={setSheet} saveSheet={saveSheet} onDownload={downloadOne} profile={profile} />
      )}
      {mode === 'subject' && (
        <SubjectEntry data={data} calc={calc} subjectId={subjectId} setSubjectId={setSubjectId} setScore={setScore} saveScore={saveScore} />
      )}
      {mode === 'sheet' && <Broadsheet data={data} calc={calc} onDownload={downloadOne} />}
      {editSubjects && <SubjectEditor cls={cls} subjects={data.subjects} notify={notify} onClose={() => { setEditSubjects(false); load(); }} />}
    </>
  );
}

function ScoreInputs({ sc, onChange, onBlur }) {
  return ['ca1', 'ca2', 'exam'].map((k) => {
    const v = n(sc?.[k]);
    const bad = v !== null && (Number.isNaN(v) || v < 0 || v > LIMITS[k]);
    return (
      <td key={k}>
        <input inputMode="decimal" value={sc?.[k] ?? ''} className={bad ? 'bad' : ''} aria-label={k}
          onChange={(e) => onChange(k, e.target.value.replace(/[^\d.]/g, ''))} onBlur={onBlur} />
      </td>
    );
  });
}

function ChildEntry({ data, calc, studentId, setStudentId, setScore, saveScore, setSheet, saveSheet, onDownload, profile }) {
  const idx = data.students.findIndex((s) => s.id === studentId);
  const st = data.students[idx] || data.students[0];
  const [url, setUrl] = useState(null);
  useEffect(() => { signedUrls([st.photo_path]).then((m) => setUrl(m[st.photo_path] || null)); }, [st.photo_path]);
  const sum = calc.perStudent[st.id];
  const sh = data.sheets[st.id] || {};

  return (
    <div className="card">
      <div className="toolbar">
        <button className="btn btn-ghost btn-small" disabled={idx <= 0} onClick={() => setStudentId(data.students[idx - 1].id)}>‹ Prev</button>
        <select value={st.id} onChange={(e) => setStudentId(e.target.value)} aria-label="Child">
          {data.students.map((s) => <option key={s.id} value={s.id}>{fullName(s) || s.surname}{calc.perStudent[s.id].subjectsTaken ? ' ✓' : ''}</option>)}
        </select>
        <button className="btn btn-ghost btn-small" disabled={idx >= data.students.length - 1} onClick={() => setStudentId(data.students[idx + 1].id)}>Next ›</button>
      </div>
      <div className="list-item" style={{ cursor: 'default' }}>
        <div className="thumb" style={url ? { backgroundImage: `url(${url})` } : {}}>{!url && '👤'}</div>
        <div className="main">
          <div className="title">{fullName(st)}</div>
          <div className="meta">Total {fmt(sum.total) || '—'} · Average {fmt(sum.average) || '—'} · Grade <b>{sum.grade || '—'}</b> · Position {ordinal(sum.position) || '—'}</div>
        </div>
        <button className="btn btn-primary btn-small" onClick={() => onDownload(st)}>Result .docx</button>
      </div>
      <div className="scroll-x">
        <table className="score-table">
          <thead><tr><th>Subject</th><th>CA1 /20</th><th>CA2 /20</th><th>Exam /60</th><th>Total</th><th>Grade</th><th>Pos</th></tr></thead>
          <tbody>
            {data.subjects.map((sub) => {
              const t = sum.subjectTotals[sub.id];
              const g = gradeOf(t);
              return (
                <tr key={sub.id}>
                  <td className="sub">{sub.name}</td>
                  <ScoreInputs sc={data.scores[st.id]?.[sub.id]} onChange={(k, v) => setScore(st.id, sub.id, k, v)} onBlur={() => saveScore(st.id, sub.id)} />
                  <td className="num">{fmt(t)}</td>
                  <td className={`grade grade-${g}`}>{g}</td>
                  <td className="num">{ordinal(calc.subjectPositions[sub.id][st.id])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3 style={{ marginTop: 16 }}>Personality profile</h3>
      <div className="traits">
        {TRAITS.map(([k, label]) => (
          <label key={k}>{label}
            <select value={sh.traits?.[k] || ''} onChange={(e) => {
              const traits = { ...(sh.traits || {}), [k]: e.target.value };
              setSheet(st.id, { traits }); saveSheet(st.id, { traits });
            }}>
              <option value="">—</option>{TRAIT_RATINGS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className="grid2" style={{ marginTop: 14 }}>
        <label className="field"><span>Days absent</span>
          <input inputMode="numeric" value={sh.days_absent ?? ''} onChange={(e) => setSheet(st.id, { days_absent: e.target.value.replace(/\D/g, '') })} onBlur={() => saveSheet(st.id)} /></label>
        <label className="field"><span>Teacher</span>
          <input value={sh.teacher_name ?? profile.full_name ?? ''} onChange={(e) => setSheet(st.id, { teacher_name: e.target.value })} onBlur={() => saveSheet(st.id)} /></label>
      </div>
      <label className="field"><span>Comment <button className="linkish" onClick={() => { const comment = suggestComment(st.first_name, sum.average); setSheet(st.id, { comment }); saveSheet(st.id, { comment }); }}>Suggest</button></span>
        <textarea value={sh.comment || ''} placeholder={suggestComment(st.first_name, sum.average)}
          onChange={(e) => setSheet(st.id, { comment: e.target.value })} onBlur={() => saveSheet(st.id)} /></label>
    </div>
  );
}

function SubjectEntry({ data, calc, subjectId, setSubjectId, setScore, saveScore }) {
  return (
    <div className="card">
      <div className="toolbar">
        <select value={subjectId || ''} onChange={(e) => setSubjectId(e.target.value)} aria-label="Subject">
          {data.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div className="scroll-x">
        <table className="score-table">
          <thead><tr><th>Child</th><th>CA1 /20</th><th>CA2 /20</th><th>Exam /60</th><th>Total</th><th>Grade</th><th>Pos</th></tr></thead>
          <tbody>
            {data.students.map((st) => {
              const t = calc.perStudent[st.id].subjectTotals[subjectId];
              const g = gradeOf(t);
              return (
                <tr key={st.id}>
                  <td className="sub">{fullName(st) || st.surname}</td>
                  <ScoreInputs sc={data.scores[st.id]?.[subjectId]} onChange={(k, v) => setScore(st.id, subjectId, k, v)} onBlur={() => saveScore(st.id, subjectId)} />
                  <td className="num">{fmt(t)}</td>
                  <td className={`grade grade-${g}`}>{g}</td>
                  <td className="num">{ordinal(calc.subjectPositions[subjectId]?.[st.id])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Broadsheet({ data, calc, onDownload }) {
  const order = [...data.students].sort((a, b) => (calc.perStudent[a.id].position ?? 1e9) - (calc.perStudent[b.id].position ?? 1e9));
  return (
    <div className="card scroll-x">
      <table className="broadsheet">
        <thead>
          <tr><th>Child</th>{data.subjects.map((s) => <th key={s.id} title={s.name}>{s.name.slice(0, 10)}</th>)}<th>Total</th><th>Avg</th><th>Grade</th><th>Pos</th><th /></tr>
        </thead>
        <tbody>
          {order.map((st) => {
            const p = calc.perStudent[st.id];
            return (
              <tr key={st.id}>
                <td>{fullName(st) || st.surname}</td>
                {data.subjects.map((s) => <td key={s.id} className="num">{fmt(p.subjectTotals[s.id])}</td>)}
                <td className="num"><b>{fmt(p.total)}</b></td>
                <td className="num">{fmt(p.average)}</td>
                <td className={`grade grade-${p.grade}`}>{p.grade}</td>
                <td className="num">{ordinal(p.position)}</td>
                <td>{p.subjectsTaken > 0 && <button className="linkish" onClick={() => onDownload(st)}>.docx</button>}</td>
              </tr>
            );
          })}
          <tr><td><b>Class average</b></td>{data.subjects.map((s) => {
            const vals = data.students.map((st) => calc.perStudent[st.id].subjectTotals[s.id]).filter((v) => v !== null);
            return <td key={s.id} className="num">{vals.length ? fmt(vals.reduce((a, b) => a + b, 0) / vals.length) : ''}</td>;
          })}<td /><td className="num"><b>{fmt(calc.classAverage)}</b></td><td /><td /><td /></tr>
        </tbody>
      </table>
    </div>
  );
}

function SubjectEditor({ cls, subjects, notify, onClose }) {
  const [name, setName] = useState('');
  async function add() {
    if (!name.trim()) return;
    const { error } = await supabase.from('subjects').insert({ class_id: cls.id, name: name.trim().toUpperCase(), sort_order: subjects.length + 1 });
    if (error) return notify(error.message);
    setName(''); onClose();
  }
  async function remove(s) {
    if (!window.confirm(`Remove ${s.name}? Scores entered for it will be deleted.`)) return;
    const { error } = await supabase.from('subjects').delete().eq('id', s.id);
    if (error) return notify(error.message);
    onClose();
  }
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="sheet-head"><h3>Subjects for {cls.name}</h3><button className="close" onClick={onClose}>✕</button></div>
        {subjects.map((s) => (
          <div key={s.id} className="list-item" style={{ cursor: 'default' }}>
            <div className="main"><div className="title">{s.name}</div></div>
            <button className="linkish" onClick={() => remove(s)}>Remove</button>
          </div>
        ))}
        <div className="toolbar" style={{ marginTop: 12 }}>
          <input type="search" placeholder="New subject" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-primary btn-small" onClick={add}>Add</button>
        </div>
        <p className="muted">Only subjects with scores are printed on a child's result, so electives can stay in the list.</p>
      </div>
    </div>
  );
}
