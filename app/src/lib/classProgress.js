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
/**
 * A child's subject is recorded: the exam is done; for letter classes (Crèche, Pre-Nursery) the
 * subject comment is written too.
 */
export const markDone = (r, letters = false) => examDone(r) && (!letters || !!r.note?.trim());
/** Crèche and Pre-Nursery mark with letters and a comment per subject. */
export const usesLetters = (cls) => cls?.template_key === 'pre_nursery';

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
 * ({ student_id, subject_id, exam, exam_grade, absent, note, not_offered }).
 *
 * - A child marked "not offering" a subject does not take it: it needs no mark and is left off the sheet.
 * - A child with no marks in any subject, once at least half of the class's subjects (classSubjects) have
 *   marks, is left out and listed in `unmarked`: usually a child who has left or not resumed. It gets no
 *   result sheet either. (Before that, a class part-way through its first subjects is simply not done.)
 * - electives (SS): a subject is for the children who have marks in it, so 3 of 3 in Literature is done.
 * A subject is recorded when every child who takes it has an exam mark (or is marked absent), and in
 * letter classes a comment for the subject.
 */
export function recordedSubjects({ kids, subjects, rows, electives = false, letters = false, classSubjects = subjects.length }) {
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
    const get = (k) => row.get(`${k}|${s.id}`);
    const offering = assessed.filter((k) => !get(k)?.not_offered);
    let t = offering;
    if (electives) {
      const own = offering.filter((k) => get(k));
      if (own.length) t = own;
    }
    takers[s.id] = new Set(t);
    const done = t.filter((k) => markDone(get(k), letters)).length;
    const notTaking = assessed.length - t.length;
    // every child marked "not offering": nothing is left to record
    const complete = t.length > 0 ? done === t.length : assessed.length > 0 && notTaking === assessed.length;
    return { id: s.id, name: s.name, done, of: t.length, complete, notTaking };
  });
  const hasAll = (k) => marked.has(k) && subjects.every((s) => !takers[s.id].has(k) || markDone(row.get(`${k}|${s.id}`), letters));
  return { perSubject, recorded: perSubject.filter((s) => s.complete).length, assessed, unmarked, hasAll };
}

/**
 * The class dock: is this class done? a: { cls, full, subjectIds } (one of the teacher's classes).
 * kids: active student rows of that class (as for classStatus); subjects: all subjects;
 * rows: this term's score rows; sheets: { [student id]: result_sheets row ({ comment, traits }) }.
 * Class teachers: done only when all three steps are; the label names the first step left.
 * Subject teachers: done when their subjects are recorded.
 */
export function classProgress(a, kids, subjects, rows, sheets = {}) {
  const all = subjects.filter((s) => s.class_id === a.cls.id);
  const mine = all.filter((s) => a.full || a.subjectIds?.includes(s.id));
  const st = classStatus({ cls: a.cls, full: a.full, kids, mine, classSubjects: all.length, rows, sheets });
  const [children, scores, results] = st.stages;
  const scoresLabel = scores.ok ? 'Scores done' : `Scores ${scores.done}/${scores.of}`;
  const left = st.stages.find((x) => !x.ok);
  const short = { children: 'Children', scores: 'Scores', results: 'Comments' };
  return {
    kids: kids.length,
    subjects: mine.length,
    subjectsDone: scores.done,
    results: st.complete,
    done: a.full ? st.allDone : kids.length > 0 && scores.ok,
    label: !a.full ? scoresLabel
      : !left ? 'Results done' : `${short[left.key]} ${left.done}/${left.of}`,
    steps: a.full ? [children, scores, results].map((x) => x.ok) : null,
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
  const rec = recordedSubjects({ kids: ids, subjects: mine, rows, electives: hasElectives(cls), letters: usesLetters(cls), classSubjects });
  const missing = Object.fromEntries(kids.map((k) => [k.id, missingData(k)]));
  const gaps = {};
  for (const m of Object.values(missing)) for (const x of m) gaps[x] = (gaps[x] || 0) + 1;
  const of = rec.assessed.length;
  const written = (k) => commentDone(sheets[k]) && behaviourDone(sheets[k]);
  const details = (k) => !missing[k]?.length;
  // a result ready to print: every mark, and (class teacher) the child's details, comment and behaviour
  const complete = rec.assessed.filter((k) => rec.hasAll(k) && (!full || (written(k) && details(k)))).length;
  const scoresDone = mine.length > 0 && rec.recorded === mine.length;
  const checked = kids.filter((k) => k.reviewed).length;
  const dataComplete = kids.filter((k) => !missing[k.id].length).length;
  const ready = kids.filter((k) => k.reviewed && !missing[k.id].length).length; // checked and complete
  const comments = rec.assessed.filter((k) => commentDone(sheets[k])).length;
  const behaviour = rec.assessed.filter((k) => behaviourDone(sheets[k])).length;
  const writtenAll = rec.assessed.filter(written).length;
  const stages = [
    { key: 'children', label: 'Check children', done: ready, of: kids.length, ok: kids.length > 0 && ready === kids.length,
      detail: `${checked}/${kids.length} checked · ${dataComplete}/${kids.length} data complete` },
    { key: 'scores', label: 'Enter scores', done: rec.recorded, of: mine.length, ok: scoresDone,
      detail: `${rec.recorded}/${mine.length} subjects recorded` },
    { key: 'results', label: 'Comments & behaviour', done: writtenAll, of, ok: of > 0 && writtenAll === of,
      detail: `${comments}/${of} comments · ${behaviour}/${of} behaviour` },
  ];
  return {
    kids: kids.length,
    of, // children who get a result sheet (those with marks)
    unmarked: rec.unmarked,
    complete,
    percent: of ? Math.round((100 * complete) / of) : 0,
    // class teacher: all three steps; subject teacher: their marks
    allDone: of > 0 && complete === of && (full ? stages.every((x) => x.ok) : scoresDone),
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
    // children whose result is ready to print (and, for a class teacher, to send)
    readyIds: rec.assessed.filter((k) => rec.hasAll(k) && (!full || (written(k) && details(k)))),
    stages,
  };
}
