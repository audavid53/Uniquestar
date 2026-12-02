import React, { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';

/** The teacher's landing page: three steps with progress, one button each. */
export default function ClassHome({ ctx }) {
  const { cls, full, subjectIds, subjects: allSubjects, currentTerm, profile, go, notify } = ctx;
  const subjects = allSubjects.filter((s) => s.class_id === cls.id && (full || subjectIds?.includes(s.id)));
  const [p, setP] = useState(null);

  useEffect(() => {
    (async () => {
      const { data: kids, error } = await supabase.from('students').select('id, reviewed').eq('class_id', cls.id).eq('active', true);
      if (error) return notify(error.message);
      const ids = kids.map((k) => k.id);
      const [sc, sh] = ids.length ? await Promise.all([
        supabase.from('scores').select('student_id, subject_id, exam').eq('term_id', currentTerm.id).in('student_id', ids),
        full ? supabase.from('result_sheets').select('student_id, comment, traits').eq('term_id', currentTerm.id).in('student_id', ids) : { data: [] },
      ]) : [{ data: [] }, { data: [] }];
      const doneSubjects = subjects.filter((s) => ids.length && ids.every((id) => (sc.data || []).some((r) => r.student_id === id && r.subject_id === s.id && r.exam !== null))).length;
      setP({
        kids: kids.length,
        checked: kids.filter((k) => k.reviewed).length,
        doneSubjects,
        commented: (sh.data || []).filter((r) => r.comment).length,
      });
    })();
  }, [cls.id, currentTerm.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return <div className="loading">Loading…</div>;
  const first = profile?.full_name?.trim();
  const steps = [
    full && { key: 'children', n: 1, title: 'Check your class', text: 'Make sure each child\'s name, boy/girl, birthday and parents\' numbers are right.', done: p.checked, of: p.kids, unit: 'children checked' },
    { key: 'scores', n: full ? 2 : 1, title: 'Enter scores', text: 'Type CA 1, CA 2 and Exam for each subject. Totals and grades work themselves out.', done: p.doneSubjects, of: subjects.length, unit: 'subjects complete' },
    full && { key: 'results', n: 3, title: 'Results & comments', text: 'See each child\'s result, write a comment and rate behaviour, then download.', done: p.commented, of: p.kids, unit: 'comments written' },
  ].filter(Boolean);
  const next = steps.find((s) => s.done < s.of) || steps[steps.length - 1];

  return (
    <>
      <p className="hello">Hello{first ? ` ${first}` : ''} 👋 {full ? <>You are the class teacher of <b>{cls.name}</b>.</> : <>You teach <b>{subjects.map((s) => s.name.toLowerCase()).join(', ')}</b> in {cls.name}.</>}</p>
      {steps.map((s) => (
        <div key={s.key} className="card pad step" onClick={() => go(s.key)}>
          <div className="step-n">{s.done >= s.of && s.of > 0 ? '✓' : s.n}</div>
          <div className="main">
            <h3>{s.title}</h3>
            <p className="sub">{s.text}</p>
            <div className="progress"><i style={{ width: `${s.of ? (100 * s.done) / s.of : 0}%` }} /></div>
            <p className="sub" style={{ marginTop: 6 }}><b>{s.done} of {s.of}</b> {s.unit}</p>
          </div>
        </div>
      ))}
      <button className="btn btn-primary fab" onClick={() => go(next.key)}>
        {next.done ? 'Continue' : 'Start'}: {next.title} →
      </button>
    </>
  );
}
