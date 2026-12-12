// Results review: what is left on each child's result, and where the class's results stand
// (marked done, sent for review, sent back, approved). Pure (unit-tested); the page fetches the rows.
import { TRAITS } from './grading.js';
import { behaviourDone, commentDone, hasElectives, markDone, missingData, usesLetters } from './classProgress.js';

/**
 * What is still left on one child's result.
 * scores: { [subject id]: score row } for this child (data.scores[child id]); sheet: the result_sheets row;
 * kid: the student row with its family ({ father_phone, mother_phone }) for the child's details, or null;
 * issues: the reviewer's open issues on this child.
 * Returns { done, marks: [subject names], items: [{ key, label }], left } — left counts the items.
 */
export function childLeft({ cls, subjects, scores = {}, sheet, kid = null, issues = [] }) {
  const letters = usesLetters(cls);
  const electives = hasElectives(cls);
  const marks = subjects.filter((s) => {
    const r = scores?.[s.id];
    if (r?.not_offered) return false; // the child does not take this subject
    if (electives && !r) return false; // SS: a subject without a row is an elective the child does not take
    return !markDone(r, letters);
  }).map((s) => s.name);
  const items = [];
  if (marks.length) items.push({ key: 'marks', label: `Marks: ${listOf(marks)}` });
  if (!commentDone(sheet)) items.push({ key: 'comment', label: "Teacher's comment" });
  if (!behaviourDone(sheet)) {
    const rated = TRAITS.filter(([k]) => sheet?.traits?.[k]).length;
    items.push({ key: 'behaviour', label: `Behaviour: ${rated} of ${TRAITS.length} rated` });
  }
  const details = kid ? missingData(kid) : [];
  if (details.length) items.push({ key: 'details', label: `Child's details: ${details.join(', ')}` });
  for (const i of issues) items.push({ key: `issue:${i.id}`, label: `Reviewer: ${i.note}`, issue: i });
  return { done: !!sheet?.done_at, marks, items, left: items.length };
}

/** "A, B and 3 more" */
export function listOf(names, max = 3) {
  if (names.length <= max) return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '';
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/**
 * The class at a glance. left: { [child id]: childLeft(...) }; issues: every open issue (child and class-wide).
 * A child is unresolved when it is not marked done or still has something left.
 */
export function reviewSummary(ids, left, issues = []) {
  const done = ids.filter((id) => left[id]?.done).length;
  const unresolvedIds = ids.filter((id) => !left[id]?.done || left[id]?.left > 0);
  const classIssues = issues.filter((i) => !i.student_id);
  return {
    of: ids.length,
    done,
    unresolvedIds,
    unresolved: unresolvedIds.length,
    readyToMark: ids.filter((id) => !left[id]?.done && left[id]?.left === 0).length,
    openIssues: issues.length,
    classIssues,
    clean: ids.length > 0 && unresolvedIds.length === 0 && issues.length === 0,
  };
}

/**
 * The main button on Results for the class / form teacher.
 * sub: the result_submissions row (or null); summary: reviewSummary(...).
 */
export function sendAction(sub, summary) {
  const n = summary.unresolved + summary.classIssues.length;
  const verb = !sub ? 'Send results for review' : sub.status === 'returned' ? 'Resend after review' : 'Resend for review';
  return {
    label: n ? `${verb.replace(/ for review| after review/, '')} with ${n} ${n === 1 ? 'issue' : 'issues'} unresolved` : verb,
    verb,
    issues: n,
  };
}

/** One line for a history entry: "Sent back by MRS ADE · 12 Dec, 14:05". */
export const ACTION_WORD = { sent: 'Sent for review', resent: 'Resent for review', returned: 'Sent back', approved: 'Approved' };
export function historyLine(h, when = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) {
  const extra = [];
  if (h.action === 'sent' || h.action === 'resent') {
    if (h.left) extra.push(`${h.left} ${h.left === 1 ? 'child' : 'children'} unresolved`);
    if (h.issues) extra.push(`${h.issues} open ${h.issues === 1 ? 'issue' : 'issues'}`);
  } else if (h.action === 'returned' && h.issues) {
    extra.push(`${h.issues} ${h.issues === 1 ? 'issue' : 'issues'} to fix`);
  }
  return {
    title: `${ACTION_WORD[h.action] || h.action}${h.name ? ` by ${h.name}` : ''}`,
    sub: [when(h.at), h.round ? `round ${h.round}` : '', ...extra].filter(Boolean).join(' · '),
    note: h.note || '',
  };
}
