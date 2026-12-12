import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childLeft, historyLine, listOf, reviewSummary, sendAction } from './resultReview.js';
import { TRAITS } from './grading.js';

const rated = Object.fromEntries(TRAITS.map(([k]) => [k, 'A']));
const jss = { id: 'c', section: 'jss', template_key: 'jss' };
const ss = { id: 'c', section: 'ss', template_key: 'ss' };
const pre = { id: 'c', section: 'pre_nursery', template_key: 'pre_nursery' };
const subjects = [{ id: 'm', name: 'MATHS' }, { id: 'e', name: 'ENGLISH' }, { id: 'b', name: 'BIOLOGY' }];
const kid = { surname: 'A', first_name: 'B', sex: 'Male', age: '9', reg_no: 'R1', photo_path: 'p', family_id: 'f', family: { mother_phone: '080' } };
const full = { comment: 'Good', traits: rated };

test('a finished child has nothing left', () => {
  const r = childLeft({ cls: jss, subjects, scores: { m: { exam: 50 }, e: { exam: 40 }, b: { absent: ['exam'] } }, sheet: { ...full, done_at: 't' }, kid });
  assert.deepEqual(r, { done: true, marks: [], items: [], left: 0 });
});

test('lists missing marks, comment, behaviour, details and reviewer issues', () => {
  const r = childLeft({
    cls: jss, subjects, scores: { m: { exam: 50 }, e: { ca1: 10 } },
    sheet: { traits: { t_neatness: 'A', t_honesty: 'B' } }, kid: { ...kid, photo_path: null, reg_no: '' },
    issues: [{ id: 'i1', note: 'Wrong age' }],
  });
  assert.equal(r.done, false);
  assert.deepEqual(r.marks, ['ENGLISH', 'BIOLOGY']);
  assert.deepEqual(r.items.map((i) => i.label), [
    'Marks: ENGLISH and BIOLOGY', "Teacher's comment", `Behaviour: 2 of ${TRAITS.length} rated`,
    "Child's details: reg. no, photo", 'Reviewer: Wrong age',
  ]);
  assert.equal(r.left, 5);
});

test('a subject the child does not offer, or an SS elective without marks, is not left', () => {
  assert.deepEqual(childLeft({ cls: jss, subjects, scores: { m: { exam: 1 }, e: { exam: 1 }, b: { not_offered: true } }, sheet: full }).marks, []);
  assert.deepEqual(childLeft({ cls: ss, subjects, scores: { m: { exam: 1 }, e: { ca1: 3 } }, sheet: full }).marks, ['ENGLISH']);
});

test('letter classes also need the subject comment', () => {
  const r = childLeft({ cls: pre, subjects: subjects.slice(0, 1), scores: { m: { exam_grade: 'A' } }, sheet: full });
  assert.deepEqual(r.marks, ['MATHS']);
  assert.equal(childLeft({ cls: pre, subjects: subjects.slice(0, 1), scores: { m: { exam_grade: 'A', note: 'Good' } }, sheet: full }).left, 0);
});

test('listOf keeps long lists short', () => {
  assert.equal(listOf(['A']), 'A');
  assert.equal(listOf(['A', 'B', 'C']), 'A, B and C');
  assert.equal(listOf(['A', 'B', 'C', 'D', 'E']), 'A, B, C and 2 more');
});

test('summary: done, unresolved and class-wide issues', () => {
  const left = { a: { done: true, left: 0 }, b: { done: true, left: 1 }, c: { done: false, left: 0 } };
  const s = reviewSummary(['a', 'b', 'c'], left, [{ id: 1, student_id: 'b' }, { id: 2, student_id: null }]);
  assert.equal(s.done, 2);
  assert.deepEqual(s.unresolvedIds, ['b', 'c']);
  assert.equal(s.readyToMark, 1);
  assert.equal(s.openIssues, 2);
  assert.equal(s.classIssues.length, 1);
  assert.equal(s.clean, false);
  assert.equal(reviewSummary(['a'], { a: { done: true, left: 0 } }, []).clean, true);
  assert.equal(reviewSummary([], {}, []).clean, false);
});

test('the send button: first send, resend after review, and sending with issues', () => {
  const clean = { unresolved: 0, classIssues: [] };
  assert.equal(sendAction(null, clean).label, 'Send results for review');
  assert.equal(sendAction({ status: 'returned' }, clean).label, 'Resend after review');
  assert.equal(sendAction({ status: 'sent' }, clean).label, 'Resend for review');
  assert.equal(sendAction(null, { unresolved: 2, classIssues: [] }).label, 'Send results with 2 issues unresolved');
  const back = sendAction({ status: 'returned' }, { unresolved: 0, classIssues: [{}] });
  assert.equal(back.label, 'Resend with 1 issue unresolved');
  assert.equal(back.issues, 1);
});

test('history lines', () => {
  const at = () => '12 Dec';
  assert.deepEqual(historyLine({ action: 'resent', name: 'MR B', at: 'x', round: 2, left: 1, issues: 2, note: 'Two pending' }, at),
    { title: 'Resent for review by MR B', sub: '12 Dec · round 2 · 1 child unresolved · 2 open issues', note: 'Two pending' });
  assert.equal(historyLine({ action: 'returned', at: 'x', round: 1, issues: 3 }, at).sub, '12 Dec · round 1 · 3 issues to fix');
});
