// Per-class progress for the class dock: are scores and results done in each class?
// Pure (unit-tested); the app shell fetches the rows.

/**
 * a: { cls, full, subjectIds } (one of the teacher's classes)
 * kids: active student ids in that class; subjects: that class's subjects
 * exams: Set of `${student_id}|${subject_id}` that have an exam mark this term
 * commented: Set of student ids with a result comment this term
 */
export function classProgress(a, kids, subjects, exams, commented) {
  const mine = subjects.filter((s) => s.class_id === a.cls.id && (a.full || a.subjectIds?.includes(s.id)));
  const subjectsDone = kids.length ? mine.filter((s) => kids.every((k) => exams.has(`${k}|${s.id}`))).length : 0;
  // a complete result: every subject has an exam mark and the class teacher's comment is written
  const results = kids.filter((k) => commented.has(k) && mine.every((s) => exams.has(`${k}|${s.id}`))).length;
  const scoresDone = mine.length > 0 && subjectsDone === mine.length;
  const resultsDone = kids.length > 0 && results === kids.length;
  return {
    kids: kids.length,
    subjects: mine.length,
    subjectsDone,
    results,
    // class teachers finish with result sheets; subject teachers finish with their scores
    done: a.full ? resultsDone && scoresDone : scoresDone,
    label: a.full
      ? (resultsDone ? 'Results done' : `Results ${results}/${kids.length}`)
      : (scoresDone ? 'Scores done' : `Scores ${subjectsDone}/${mine.length}`),
  };
}

/** Where to land in another class: the same page if that class allows it, else its scores page. */
export function pageForClass(page, full, fullOnlyPages) {
  if (!full && fullOnlyPages.includes(page)) return 'scores';
  return page;
}

/**
 * The My class dashboard for one class.
 * kids: [{ id, reviewed }]; mine: the subjects this teacher sees in the class;
 * exams / commented: as for classProgress.
 * A child's result is complete when every subject has an exam mark and (class teacher) a comment.
 */
export function classDashboard({ full, kids, mine, exams, commented }) {
  const hasAll = (k) => mine.every((s) => exams.has(`${k.id}|${s.id}`));
  const perSubject = mine.map((s) => {
    const done = kids.filter((k) => exams.has(`${k.id}|${s.id}`)).length;
    return { id: s.id, name: s.name, done, of: kids.length, complete: kids.length > 0 && done === kids.length };
  });
  const complete = kids.filter((k) => hasAll(k) && (!full || commented.has(k.id))).length;
  return {
    kids: kids.length,
    complete,
    percent: kids.length ? Math.round((100 * complete) / kids.length) : 0,
    allDone: kids.length > 0 && complete === kids.length,
    perSubject,
    subjectsComplete: perSubject.filter((s) => s.complete).length,
    checked: kids.filter((k) => k.reviewed).length,
    comments: kids.filter((k) => commented.has(k.id)).length,
    marksMissing: kids.filter((k) => !hasAll(k)).length,
  };
}
