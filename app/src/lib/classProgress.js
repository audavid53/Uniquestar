// Progress of a class through the three steps (check children, enter scores, results).
// Pure (unit-tested); the pages fetch the rows.
import { TRAITS } from './grading.js';

/** Every row of a query, past PostgREST's 1,000-row cap. make() builds the query afresh (ordered). */
export async function fetchAll(make, size = 1000) {
  const out = [];
  for (;;) {
    const { data, error } = await make().range(out.length, out.length + size - 1);
    if (error) return { data: null, error };
    // an empty page ends it (a short page might only be a smaller server cap)
    if (!data.length) return { data: out, error: null };
    out.push(...data);
  }
}

const has = (v) => v !== null && v !== undefined && v !== '';
/** The exam is done for this child in this subject: a mark, a letter, or marked absent. */
export const examDone = (r) => !!r && (has(r.exam) || !!r.exam_grade || !!r.absent?.includes('exam'));

/** Senior classes have electives: a child takes a subject when it has marks in it. */
export const hasElectives = (cls) => cls?.section === 'ss';

/** Pre-Nursery to Grade 5: the class teacher records every subject. */
export const recordsAllSubjects = (cls) => ['creche', 'pre_nursery', 'nursery', 'primary'].includes(cls?.section);

/** The items a child needs before Check children is done, in the order they are listed. */
export const DATA_ITEMS = ['surname', 'first name', 'boy/girl', 'age', 'reg. no', 'photo', 'family', 'WhatsApp'];

/**
 * What a child still needs before Check children is done: names, boy/girl, age, reg. no,
 * passport photo, a family and at least one parent's WhatsApp number.
 * st.family: { father_phone, mother_phone } (from families) or null.
 */
export function missingData(st) {
  const out = [];
  if (!st.surname?.trim()) out.push('surname');
  if (!st.first_name?.trim()) out.push('first name');
  if (!st.sex) out.push('boy/girl');
  if (!has(st.age) && !st.date_of_birth) out.push('age');
  if (!st.reg_no?.trim()) out.push('reg. no');
  if (!st.photo_path) out.push('photo');
  if (!st.family_id && !st.family) out.push('family');
  if (!st.family?.father_phone?.trim() && !st.family?.mother_phone?.trim()) out.push('WhatsApp');
  return out;
}

/** Step 3 for one child: the class teacher's comment is written. sh: the result_sheets row. */
export const commentDone = (sh) => !!sh?.comment?.trim();
/** Step 3 for one child: every behaviour (personality) rating is given. */
export const behaviourDone = (sh) => TRAITS.every(([k]) => !!sh?.traits?.[k]);

/**
 * Which subjects are recorded in a class.
 * kids: student ids; subjects: the subjects to look at; rows: this term's score rows
 * ({ student_id, subject_id, exam, exam_grade, absent }).
 *
 * - A child with no marks in any subject, once at least half of the class's subjects (classSubjects) have
 *   marks, is left out and listed in `unmarked`: usually a child who has left or not resumed. It gets no
 *   result sheet either. (Before that, a class part-way through its first subjects is simply not done.)
 * - electives (SS): a subject is for the children who have marks in it, so 3 of 3 in Literature is done.
 * A subject is recorded when every child who takes it has an exam mark (or is marked absent).
 */
export function recordedSubjects({ kids, subjects, rows, electives = false, classSubjects = subjects.length }) {
  const inClass = new Set(kids);
  const row = new Map();
  const started = new Set();
  const marked = new Set();
  for (const r of rows) {
    if (!inClass.has(r.student_id)) continue;
    row.set(`${r.student_id}|${r.subject_id}`, r);
    started.add(r.subject_id);
    marked.add(r.student_id);
  }
  const leaveOut = started.size > 0 && started.size * 2 >= classSubjects;
  const assessed = leaveOut ? kids.filter((k) => marked.has(k)) : kids;
  const unmarked = leaveOut ? kids.filter((k) => !marked.has(k)) : [];
  const takers = {};
  const perSubject = subjects.map((s) => {
    let t = assessed;
    if (electives) {
      const own = assessed.filter((k) => row.has(`${k}|${s.id}`));
      if (own.length) t = own;
    }
    takers[s.id] = new Set(t);
    const done = t.filter((k) => examDone(row.get(`${k}|${s.id}`))).length;
    return { id: s.id, name: s.name, done, of: t.length, complete: t.length > 0 && done === t.length, notTaking: assessed.length - t.length };
  });
  const hasAll = (k) => marked.has(k) && subjects.every((s) => !takers[s.id].has(k) || examDone(row.get(`${k}|${s.id}`)));
  return { perSubject, recorded: perSubject.filter((s) => s.complete).length, assessed, unmarked, hasAll };
}

/**
 * The class dock: is this class done? a: { cls, full, subjectIds } (one of the teacher's classes).
 * kids: active student ids in that class; subjects: all subjects; rows: this term's score rows;
 * sheets: { [student id]: result_sheets row ({ comment, traits }) } for this term.
 */
export function classProgress(a, kids, subjects, rows, sheets) {
  const all = subjects.filter((s) => s.class_id === a.cls.id);
  const mine = all.filter((s) => a.full || a.subjectIds?.includes(s.id));
  const rec = recordedSubjects({ kids, subjects: mine, rows, electives: hasElectives(a.cls), classSubjects: all.length });
  const scoresDone = kids.length > 0 && mine.length > 0 && rec.recorded === mine.length;
  const written = (k) => commentDone(sheets[k]) && behaviourDone(sheets[k]);
  const results = rec.assessed.filter((k) => rec.hasAll(k) && written(k)).length;
  const comments = rec.assessed.filter(written).length;
  const resultsDone = scoresDone && rec.assessed.length > 0 && results === rec.assessed.length;
  // the step the class is on: scores until every subject is recorded, then comments
  const scoresLabel = scoresDone ? 'Scores done' : `Scores ${rec.recorded}/${mine.length}`;
  return {
    kids: kids.length,
    subjects: mine.length,
    subjectsDone: rec.recorded,
    results,
    // class teachers finish with result sheets; subject teachers finish with their scores
    done: a.full ? resultsDone : scoresDone,
    label: !a.full ? scoresLabel
      : !scoresDone ? scoresLabel
      : resultsDone ? 'Results done' : `Comments ${comments}/${rec.assessed.length}`,
  };
}

/** Where to land in another class: the same page if that class allows it, else its scores page. */
export function pageForClass(page, full, fullOnlyPages) {
  if (!full && fullOnlyPages.includes(page)) return 'scores';
  return page;
}

/**
 * Everything the class pages show about the three steps.
 * kids: student rows ({ id, reviewed, surname, first_name, sex, age, date_of_birth, reg_no, photo_path, family_id, family });
 * mine: the subjects this teacher sees; classSubjects: how many subjects the class has;
 * rows: this term's score rows; sheets: { [student id]: result_sheets row ({ comment, traits }) }.
 *
 * Step 1 is done when every child is checked and has all its data; step 2 when every subject is
 * recorded; step 3 when every child has a comment and behaviour ratings (whatever step 2 says).
 */
export function classStatus({ cls, full, kids, mine, classSubjects = mine.length, rows, sheets = {} }) {
  const ids = kids.map((k) => k.id);
  const rec = recordedSubjects({ kids: ids, subjects: mine, rows, electives: hasElectives(cls), classSubjects });
  const missing = Object.fromEntries(kids.map((k) => [k.id, missingData(k)]));
  const gaps = {};
  for (const m of Object.values(missing)) for (const x of m) gaps[x] = (gaps[x] || 0) + 1;
  const of = rec.assessed.length;
  const written = (k) => commentDone(sheets[k]) && behaviourDone(sheets[k]);
  const complete = rec.assessed.filter((k) => rec.hasAll(k) && (!full || written(k))).length;
  const scoresDone = mine.length > 0 && rec.recorded === mine.length;
  const checked = kids.filter((k) => k.reviewed).length;
  const dataComplete = kids.filter((k) => !missing[k.id].length).length;
  const ready = kids.filter((k) => k.reviewed && !missing[k.id].length).length; // checked and complete
  const comments = rec.assessed.filter((k) => commentDone(sheets[k])).length;
  const behaviour = rec.assessed.filter((k) => behaviourDone(sheets[k])).length;
  const writtenAll = rec.assessed.filter(written).length;
  return {
    kids: kids.length,
    of, // children who get a result sheet (those with marks)
    unmarked: rec.unmarked,
    complete,
    percent: of ? Math.round((100 * complete) / of) : 0,
    allDone: of > 0 && scoresDone && complete === of,
    perSubject: rec.perSubject,
    subjectsComplete: rec.recorded,
    subjects: mine.length,
    scoresDone,
    checked,
    dataComplete,
    missing, // per child: what its result sheet still needs
    gaps, // how many children miss each item
    comments,
    behaviour,
    written: writtenAll,
    ready,
    marksMissing: rec.assessed.filter((k) => !rec.hasAll(k)).length,
    stages: [
      { key: 'children', label: 'Check children', done: ready, of: kids.length, ok: kids.length > 0 && ready === kids.length,
        detail: `${checked}/${kids.length} checked · ${dataComplete}/${kids.length} data complete` },
      { key: 'scores', label: 'Enter scores', done: rec.recorded, of: mine.length, ok: scoresDone,
        detail: `${rec.recorded}/${mine.length} subjects recorded` },
      { key: 'results', label: 'Comments & behaviour', done: writtenAll, of, ok: of > 0 && writtenAll === of,
        detail: `${comments}/${of} comments · ${behaviour}/${of} behaviour` },
    ],
  };
}
