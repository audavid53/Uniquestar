import React, { useCallback, useEffect, useState } from 'react';
import { supabase, fullName } from '../supabase.js';
import { LIMITS, gradeOf, totalOf } from '../lib/grading.js';
import TermPills from '../components/TermPills.jsx';

const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
const fmt = (v) => (v === null || v === undefined ? '' : String(Math.round(Number(v) * 100) / 100));
const LABEL = { ca1: 'CA 1 (20)', ca2: 'CA 2 (20)', exam: 'Exam (60)' };

export default function Scores({ ctx }) {
  const { cls, full, subjectIds, subjects: allSubjects, terms, notify, flashSaved, profile } = ctx;
  const [termId, setTermId] = useState(ctx.currentTerm.id);
  const currentTerm = terms.find((t) => t.id === termId) || ctx.currentTerm;
  const subjects = allSubjects.filter((s) => s.class_id === cls.id && (full || subjectIds?.includes(s.id)));
  const [subjectId, setSubjectId] = useState(() => subjects[0]?.id);
  const [students, setStudents] = useState(null);
  const [scores, setScores] = useState({});

  useEffect(() => {
    supabase.from('students').select('id, surname, first_name, other_names').eq('class_id', cls.id).eq('active', true)
      .order('surname').order('first_name').then(({ data, error }) => (error ? notify(error.message) : setStudents(data)));
  }, [cls.id, notify]);

  const loadScores = useCallback(async () => {
    if (!subjectId || !students?.length) return;
    const { data, error } = await supabase.from('scores').select('student_id, ca1, ca2, exam')
      .eq('term_id', currentTerm.id).eq('subject_id', subjectId).in('student_id', students.map((s) => s.id));
    if (error) return notify(error.message);
    setScores(Object.fromEntries(data.map((r) => [r.student_id, { ca1: fmt(r.ca1), ca2: fmt(r.ca2), exam: fmt(r.exam) }])));
  }, [subjectId, students, currentTerm.id, notify]);
  useEffect(() => { setScores({}); loadScores(); }, [loadScores]);

  const set = (sid, k, v) => setScores((p) => ({ ...p, [sid]: { ...p[sid], [k]: v.replace(/[^\d.]/g, '') } }));

  async function save(sid) {
    const sc = scores[sid] || {};
    for (const k of ['ca1', 'ca2', 'exam']) {
      const v = n(sc[k]);
      if (v !== null && (Number.isNaN(v) || v > LIMITS[k])) return notify(`${LABEL[k]}: the highest mark is ${LIMITS[k]}.`);
    }
    const row = { student_id: sid, term_id: currentTerm.id, subject_id: subjectId, ca1: n(sc.ca1), ca2: n(sc.ca2), exam: n(sc.exam), updated_by: profile.id };
    const empty = row.ca1 === null && row.ca2 === null && row.exam === null;
    const { error } = empty
      ? await supabase.from('scores').delete().match({ student_id: sid, term_id: currentTerm.id, subject_id: subjectId })
      : await supabase.from('scores').upsert(row, { onConflict: 'student_id,term_id,subject_id' });
    if (error) notify(error.message); else flashSaved();
  }

  if (!subjects.length) return <div className="empty">No subjects set for {cls.name} yet.</div>;
  if (!students) return <div className="loading">Loading…</div>;
  if (!students.length) return <div className="empty">No children in {cls.name} yet.</div>;
  const done = students.filter((s) => totalOf(scores[s.id]) !== null && n(scores[s.id]?.exam) !== null).length;

  return (
    <>
      {full && <div className="stepbar"><b>Step 2 of 3</b> · Enter scores</div>}
      <TermPills terms={terms} value={currentTerm.id} onChange={setTermId} />
      <div className="pills">
        {subjects.map((s) => (
          <button key={s.id} className={`pill ${s.id === subjectId ? 'on' : ''}`} onClick={() => setSubjectId(s.id)}>{s.name}</button>
        ))}
      </div>
      <div className="summary"><div>
        <b>{done} of {students.length}</b><span>children have exam marks in this subject</span>
        <div className="progress"><i style={{ width: `${(100 * done) / students.length}%` }} /></div>
      </div></div>
      <div className="card">
        {students.map((st) => {
          const sc = scores[st.id] || {};
          const total = totalOf(sc);
          const g = gradeOf(total);
          return (
            <div key={st.id} className="score-card">
              <div className="score-top">
                <span className="name">{fullName(st) || st.surname}</span>
                {total !== null && <span className="result">{fmt(total)}<span className={`g g-${g}`}>{g}</span></span>}
              </div>
              <div className="boxes">
                {['ca1', 'ca2', 'exam'].map((k) => {
                  const v = n(sc[k]);
                  return (
                    <label key={k}><span>{LABEL[k]}</span>
                      <input inputMode="decimal" enterKeyHint="next" value={sc[k] ?? ''} className={v !== null && v > LIMITS[k] ? 'bad' : ''}
                        onChange={(e) => set(st.id, k, e.target.value)} onBlur={() => save(st.id)} aria-label={`${LABEL[k]} for ${st.first_name || st.surname}`} />
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <p className="note">Marks save by themselves as you move to the next box.</p>
      {(() => {
        const i = subjects.findIndex((x) => x.id === subjectId);
        if (i < subjects.length - 1) return <button className="btn btn-primary fab" onClick={() => { setSubjectId(subjects[i + 1].id); window.scrollTo(0, 0); }}>Next subject: {subjects[i + 1].name.toLowerCase()} →</button>;
        return full ? <button className="btn btn-primary fab" onClick={() => ctx.go('results')}>Next: Results & comments →</button> : null;
      })()}
    </>
  );
}
