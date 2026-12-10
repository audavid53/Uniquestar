import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { classStatus, fetchAll } from '../lib/classProgress.js';

export const SCORE_FIELDS = 'id, student_id, subject_id, exam, exam_grade, absent, note, not_offered';
export const KID_FIELDS = 'id, reviewed, surname, first_name, other_names, sex, age, date_of_birth, reg_no, photo_path, family_id, family:families(father_phone, mother_phone)';

/** The class's rows for this term: children, score rows and (class teacher) comments. */
export function useClassRows(ctx) {
  const { cls, full, currentTerm, notify } = ctx;
  const [rows, setRows] = useState(null);
  const load = useCallback(async () => {
    const { data: kids, error } = await supabase.from('students').select(KID_FIELDS).eq('class_id', cls.id).eq('active', true);
    if (error) return notify(error.message);
    const ids = kids.map((k) => k.id);
    const [sc, sh] = ids.length ? await Promise.all([
      fetchAll(() => supabase.from('scores').select(SCORE_FIELDS)
        .eq('term_id', currentTerm.id).in('student_id', ids).order('id')),
      full ? fetchAll(() => supabase.from('result_sheets').select('id, student_id, comment, traits')
        .eq('term_id', currentTerm.id).in('student_id', ids).order('id')) : { data: [] },
    ]) : [{ data: [] }, { data: [] }];
    if (sc.error || sh.error) return notify((sc.error || sh.error).message);
    setRows({
      classId: cls.id,
      kids,
      scores: sc.data,
      sheets: Object.fromEntries(sh.data.map((r) => [r.student_id, r])),
    });
  }, [cls.id, full, currentTerm.id, notify]);
  useEffect(() => { setRows(null); load(); }, [load]);
  return [rows && rows.classId === cls.id ? rows : null, load];
}

/** The subjects this teacher sees in the class. */
export const mySubjects = (ctx) => ctx.subjects.filter((s) => s.class_id === ctx.cls.id && (ctx.full || ctx.subjectIds?.includes(s.id)));

export function statusOf(ctx, rows, scores = rows?.scores) {
  if (!rows) return null;
  return classStatus({
    cls: ctx.cls, full: ctx.full, kids: rows.kids, mine: mySubjects(ctx),
    classSubjects: ctx.subjects.filter((s) => s.class_id === ctx.cls.id).length, rows: scores, sheets: rows.sheets,
  });
}

/** The three steps for the class / form teacher, at the top of each step's page. */
export function StageBar({ status, page, go }) {
  if (!status) return <div className="stages loading-stages" aria-hidden="true"><i /><i /><i /></div>;
  return (
    <nav className="stages" aria-label="Steps to prepare the results">
      {status.stages.map((s, i) => (
        <button key={s.key} className={`stage ${s.ok ? 'ok' : s.done ? 'warn' : ''} ${page === s.key ? 'on' : ''}`}
          aria-current={page === s.key ? 'step' : undefined} onClick={() => page !== s.key && go(s.key)}>
          <small>Step {i + 1}</small>
          <b>{s.ok ? '✓' : `${s.done}/${s.of}`}</b>
          <span>{s.label}</span>
        </button>
      ))}
    </nav>
  );
}
