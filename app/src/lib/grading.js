// Grading scheme printed on the school's result sheets.
export const GRADES = [
  { min: 80, grade: 'A', remark: 'EXCELLENT' },
  { min: 70, grade: 'B2', remark: 'VERY GOOD' },
  { min: 60, grade: 'B3', remark: 'GOOD' },
  { min: 50, grade: 'C', remark: 'AVERAGE' },
  { min: 45, grade: 'D', remark: 'PASS' },
  { min: 40, grade: 'E', remark: 'LOW PASS' },
  { min: 0, grade: 'F', remark: 'FAIL' },
];

export const LIMITS = { ca1: 20, ca2: 20, exam: 60 };

export const TRAITS = [
  ['t_neatness', 'Neatness'], ['t_attentiveness', 'Attentiveness'], ['t_honesty', 'Honesty'],
  ['t_punctuality', 'Punctuality'], ['t_cooperation', 'Cooperation'], ['t_leadership', 'Leadership'],
  ['t_diligence', 'Diligence'], ['t_health', 'Health'], ['t_organization', 'Organization'],
  ['t_creative_writing', 'Creative writing'],
];
export const TRAIT_RATINGS = ['A', 'B', 'C', 'D', 'E'];

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

export function gradeOf(score) {
  const s = num(score);
  if (s === null || Number.isNaN(s)) return '';
  return GRADES.find((g) => s >= g.min).grade;
}

export function remarkOf(grade) {
  return GRADES.find((g) => g.grade === grade)?.remark ?? '';
}

/** Total of CA1 + CA2 + exam, or null when nothing has been entered. */
export function totalOf(score) {
  if (!score) return null;
  const parts = [score.ca1, score.ca2, score.exam].map(num);
  if (parts.every((p) => p === null)) return null;
  return parts.reduce((a, p) => a + (p ?? 0), 0);
}

export function ordinal(n) {
  if (!n) return '';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Competition ranking (1, 2, 2, 4) by value, highest first. */
export function rank(entries) {
  const sorted = [...entries].filter((e) => e.value !== null).sort((a, b) => b.value - a.value);
  const out = {};
  sorted.forEach((e, i) => {
    out[e.id] = i > 0 && e.value === sorted[i - 1].value ? out[sorted[i - 1].id] : i + 1;
  });
  return out;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Class-wide calculations.
 * scores: { [studentId]: { [subjectId]: {ca1, ca2, exam} } }
 * Returns per-student totals/averages/grades/positions, per-subject positions,
 * and the class average (mean of the students' average scores).
 */
export function computeClass(students, subjects, scores) {
  const perStudent = {};
  for (const st of students) {
    const rows = subjects.map((sub) => ({ sub, total: totalOf(scores[st.id]?.[sub.id]) }));
    const taken = rows.filter((r) => r.total !== null);
    const total = taken.reduce((a, r) => a + r.total, 0);
    const average = taken.length ? round2(total / taken.length) : null;
    perStudent[st.id] = {
      total: taken.length ? round2(total) : null,
      subjectsTaken: taken.length,
      average,
      grade: gradeOf(average),
      subjectTotals: Object.fromEntries(rows.map((r) => [r.sub.id, r.total])),
    };
  }
  const positions = rank(students.map((s) => ({ id: s.id, value: perStudent[s.id].average })));
  const subjectPositions = {};
  for (const sub of subjects) {
    subjectPositions[sub.id] = rank(students.map((s) => ({ id: s.id, value: perStudent[s.id].subjectTotals[sub.id] })));
  }
  for (const st of students) perStudent[st.id].position = positions[st.id] ?? null;
  const averages = students.map((s) => perStudent[s.id].average).filter((a) => a !== null);
  const classAverage = averages.length ? round2(averages.reduce((a, b) => a + b, 0) / averages.length) : null;
  return { perStudent, subjectPositions, classAverage, ranked: averages.length };
}

/** Age in whole years on a given date. */
export function ageOn(dob, on = new Date()) {
  if (!dob) return '';
  const d = new Date(dob);
  let age = on.getFullYear() - d.getFullYear();
  const m = on.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && on.getDate() < d.getDate())) age -= 1;
  return age >= 0 ? age : '';
}
