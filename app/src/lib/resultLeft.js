// What is still left on a child's result before it is complete. Pure (unit-tested).
// Used by Parent messages → Results to show each child's status.
import { TRAITS } from './grading.js';
import { behaviourDone, commentDone, hasElectives, markDone, missingData, usesLetters } from './classProgress.js';

/**
 * What is still left on one child's result.
 * subjects: the class's subjects; scores: { [subject id]: score row } for this child;
 * sheet: the result_sheets row; kid: the student row with its family ({ father_phone, mother_phone }), or null.
 * Returns { marks: [subject names], items: [label], left } — left counts the items.
 */
export function childLeft({ cls, subjects, scores = {}, sheet, kid = null }) {
  const letters = usesLetters(cls);
  const electives = hasElectives(cls);
  const marks = subjects.filter((s) => {
    const r = scores?.[s.id];
    if (r?.not_offered) return false; // the child does not take this subject
    if (electives && !r) return false; // SS: a subject without a row is an elective the child does not take
    return !markDone(r, letters);
  }).map((s) => s.name);
  const items = [];
  if (marks.length) items.push(marks.length === subjects.length ? 'No marks yet' : `Marks: ${listOf(marks)}`);
  if (!commentDone(sheet)) items.push('Comment');
  if (!behaviourDone(sheet)) {
    const rated = TRAITS.filter(([k]) => sheet?.traits?.[k]).length;
    items.push(`Behaviour ${rated}/${TRAITS.length}`);
  }
  const details = kid ? missingData(kid) : [];
  if (details.length) items.push(`Details: ${details.join(', ')}`);
  return { marks, items, left: items.length };
}

/** "A, B and 3 more" */
export function listOf(names, max = 3) {
  if (names.length <= max) return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '';
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** The message that goes with a corrected result. */
export function resendText({ parent, child, className, termWord, session }) {
  return `Good day, ${parent}.

Please find ${child}'s updated ${termWord} ${session} result${className ? ` (${className})` : ''} attached. It replaces the one sent earlier.

Warm regards,
*Unique Star International School*`;
}
