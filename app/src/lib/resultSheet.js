// One class's result sheets for a term: loading the rows and building what each sheet prints.
// Used by Results & comments (class teacher) and by the Results-ready messages (finance).
import { supabase, fullName } from '../supabase.js';
import { ABSENT, GRADES, TRAITS, ageOn, computeClass, computeLetters, gradeOf, hasLetterMarks, ordinal, remarkOf } from './grading.js';
import { blobToDataUrl, resultSheetsPdf } from './pdf.js';

export const TERM_WORD = { '1st Term': 'FIRST TERM', '2nd Term': 'SECOND TERM', '3rd Term': 'THIRD TERM' };
const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
export const fmt = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 100) / 100));
/** Crèche and Pre-Nursery: letters and a comment per subject, no numbers or positions. */
export const lettersFor = (cls) => cls.template_key === 'pre_nursery';

/** Subjects, children, marks and result sheets of one class for a term. Throws on error. */
export async function loadResultData(cls, term) {
  const [subs, studs, lead] = await Promise.all([
    supabase.from('subjects').select('*').eq('class_id', cls.id).order('sort_order'),
    supabase.from('students').select('*').eq('class_id', cls.id).eq('active', true).order('surname').order('first_name'),
    supabase.rpc('class_teacher_name', { p_class: cls.id }),
  ]);
  if (subs.error || studs.error) throw subs.error || studs.error;
  const ids = studs.data.map((s) => s.id);
  const [sc, sh] = ids.length ? await Promise.all([
    supabase.from('scores').select('*').eq('term_id', term.id).in('student_id', ids),
    supabase.from('result_sheets').select('*').eq('term_id', term.id).in('student_id', ids),
  ]) : [{ data: [] }, { data: [] }];
  if (sc.error || sh.error) throw sc.error || sh.error;
  const scores = {};
  for (const r of sc.data || []) {
    (scores[r.student_id] ||= {})[r.subject_id] = { ca1: r.ca1, ca2: r.ca2, exam: r.exam, absent: r.absent || [], ca_grade: r.ca_grade, exam_grade: r.exam_grade, note: r.note, not_offered: !!r.not_offered };
  }
  return { teacherName: (lead.data || '').trim(), subjects: subs.data, students: studs.data, scores, sheets: Object.fromEntries((sh.data || []).map((r) => [r.student_id, r])) };
}

/** Totals, averages, positions (or letter grades) for the whole class. */
export const computeResults = (cls, data) => (lettersFor(cls) ? computeLetters : computeClass)(data.students, data.subjects, data.scores);

/** Everything printed on one child's result sheet (with the passport photo as a blob, or null). */
export async function sheetFor({ cls, term, data, calc, st }) {
  const letters = lettersFor(cls);
  const sum = calc.perStudent[st.id];
  const sh = data.sheets[st.id] || {};
  // a CA or exam the child missed prints as "-"
  const mark = (sc, k, v) => (sc.absent?.includes(k) ? ABSENT : v);
  const rows = letters
    ? data.subjects.filter((sub) => hasLetterMarks(data.scores[st.id]?.[sub.id])).map((sub) => {
      const sc = data.scores[st.id][sub.id];
      return { subject: sub.name, ca: mark(sc, 'ca', sc.ca_grade || ''), exam: mark(sc, 'exam', sc.exam_grade || ''), note: sc.note || '' };
    })
    : data.subjects.filter((sub) => sum.subjectTotals[sub.id] !== null).map((sub) => {
      const sc = data.scores[st.id][sub.id];
      const total = sum.subjectTotals[sub.id];
      const grade = gradeOf(total);
      return {
        subject: sub.name, ca1: mark(sc, 'ca1', fmt(sc.ca1)), ca2: mark(sc, 'ca2', fmt(sc.ca2)), exam: mark(sc, 'exam', fmt(sc.exam)),
        total: fmt(total), grade, remark: remarkOf(grade), pos: ordinal(calc.subjectPositions[sub.id][st.id]),
      };
    });
  const fields = {
    name: fullName(st).toUpperCase(), class: cls.print_label, term: TERM_WORD[term.name] || term.name.toUpperCase(),
    session: term.session, reg_no: st.reg_no || '', days_absent: fmt(n(sh.days_absent)), school_days: term.school_days ?? '',
    age: st.age || ageOn(st.date_of_birth, term.ends_on ? new Date(term.ends_on) : new Date()), sex: (st.sex || '').charAt(0),
    total_score: fmt(sum.total), average: fmt(sum.average), class_average: fmt(calc.classAverage),
    overall_grade: sum.grade,
    comment: sh.comment || '',
    // the class's own class/form teacher, as named in their profile; a typed name only when the class has none
    teacher: (data.teacherName || sh.teacher_name || '').toUpperCase(),
    ...Object.fromEntries(TRAITS.map(([k]) => [k, sh.traits?.[k] || ''])),
  };
  let photo = null;
  if (st.photo_path) photo = (await supabase.storage.from('photos').download(st.photo_path)).data || null;
  return { templateKey: cls.template_key, fields, rows, photo };
}

/** One PDF of these sheets, a page per child. */
export async function resultsPdf(sheets, title) {
  return resultSheetsPdf(
    await Promise.all(sheets.map(async (x) => ({ ...x, photo: x.photo ? await blobToDataUrl(x.photo) : null }))),
    { grades: GRADES, traits: TRAITS, title });
}

/** "OKON ADA - Nursery 2 - First Term result.pdf" */
export const resultFileName = (cls, term, st) =>
  `${fullName(st).toUpperCase()} - ${cls.name} - ${(TERM_WORD[term.name] || term.name).toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} result.pdf`.replace(/[\\/:*?"<>|]/g, '');
