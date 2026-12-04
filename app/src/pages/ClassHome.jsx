import React, { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { EXAM_DONE } from '../lib/scoreDrafts.js';
import { classDashboard } from '../lib/classProgress.js';

/** My class: how far this class's results are, at a glance, and the one thing to do next. */
export default function ClassHome({ ctx }) {
  const { cls, full, subjectIds, subjects: allSubjects, currentTerm, go, notify } = ctx;
  const mine = allSubjects.filter((s) => s.class_id === cls.id && (full || subjectIds?.includes(s.id)));
  const [d, setD] = useState(null);

  useEffect(() => {
    let live = true;
    setD(null);
    (async () => {
      const { data: kids, error } = await supabase.from('students').select('id, reviewed').eq('class_id', cls.id).eq('active', true);
      if (error) return notify(error.message);
      const ids = kids.map((k) => k.id);
      const [sc, sh] = ids.length ? await Promise.all([
        supabase.from('scores').select('student_id, subject_id').eq('term_id', currentTerm.id).or(EXAM_DONE).in('student_id', ids),
        full ? supabase.from('result_sheets').select('student_id, comment').eq('term_id', currentTerm.id).in('student_id', ids) : { data: [] },
      ]) : [{ data: [] }, { data: [] }];
      if (!live) return;
      setD(classDashboard({
        full,
        kids,
        mine,
        exams: new Set((sc.data || []).map((r) => `${r.student_id}|${r.subject_id}`)),
        commented: new Set((sh.data || []).filter((r) => r.comment?.trim()).map((r) => r.student_id)),
      }));
    })();
    return () => { live = false; };
  }, [cls.id, currentTerm.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return <div className="loading">Loading…</div>;
  if (!d.kids) return <div className="empty">No children in {cls.name} yet.</div>;

  const next = full && d.checked < d.kids ? { key: 'children', label: 'Check children' }
    : d.subjectsComplete < mine.length ? { key: 'scores', label: 'Enter scores' }
    : full && !d.allDone ? { key: 'results', label: 'Write comments' }
    : full ? { key: 'results', label: 'Download results' } : { key: 'scores', label: 'Review scores' };

  return (
    <>
      <div className={`dash ${d.allDone ? 'done' : ''}`}>
        <div className="ring" style={{ '--p': d.percent }}><b>{d.percent}%</b></div>
        <div className="main">
          <h3>{d.allDone ? (full ? 'All results ready' : 'All scores in') : full ? 'Results' : 'Your scores'}</h3>
          <p><b>{d.complete} of {d.kids}</b> {full ? 'children have a complete result' : 'children have every mark'}</p>
          <p className="sub">{cls.name} · {currentTerm.name}</p>
        </div>
      </div>

      <div className="stats">
        {full && <Stat label="Checked" done={d.checked} of={d.kids} onClick={() => go('children')} />}
        <Stat label={full ? 'Subjects done' : 'My subjects done'} done={d.subjectsComplete} of={mine.length} onClick={() => go('scores')} />
        {full && <Stat label="Comments" done={d.comments} of={d.kids} onClick={() => go('results')} />}
      </div>

      <div className="section-title">Marks by subject</div>
      <div className="card">
        {d.perSubject.length === 0 && <div className="empty">No subjects set for {cls.name} yet.</div>}
        {d.perSubject.map((s) => (
          <div key={s.id} className="row subj" onClick={() => go('scores')}>
            <div className="main">
              <div className="name">{s.name}</div>
              <div className="progress"><i className={s.complete ? 'ok' : ''} style={{ width: `${s.of ? (100 * s.done) / s.of : 0}%` }} /></div>
            </div>
            <span className={`tag ${s.complete ? 'ok' : s.done ? 'warn' : ''}`}>{s.complete ? '✓ Done' : `${s.done}/${s.of}`}</span>
          </div>
        ))}
      </div>

      <button className="btn btn-primary fab" onClick={() => go(next.key)}>{next.label} →</button>
    </>
  );
}

function Stat({ label, done, of, onClick }) {
  const ok = of > 0 && done >= of;
  return (
    <button className={`stat ${ok ? 'ok' : ''}`} onClick={onClick}>
      <b>{ok ? '✓' : `${done}/${of}`}</b>
      <span>{label}</span>
    </button>
  );
}
