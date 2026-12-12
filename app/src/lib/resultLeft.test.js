import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childLeft, listOf, resendText } from './resultLeft.js';
import { TRAITS } from './grading.js';

const rated = Object.fromEntries(TRAITS.map(([k]) => [k, 'A']));
const jss = { id: 'c', section: 'jss', template_key: 'jss' };
const ss = { id: 'c', section: 'ss', template_key: 'ss' };
const pre = { id: 'c', section: 'pre_nursery', template_key: 'pre_nursery' };
const subjects = [{ id: 'm', name: 'MATHS' }, { id: 'e', name: 'ENGLISH' }, { id: 'b', name: 'BIOLOGY' }];
const kid = { surname: 'A', first_name: 'B', sex: 'Male', age: '9', reg_no: 'R1', photo_path: 'p', family_id: 'f', family: { mother_phone: '080' } };
const full = { comment: 'Good', traits: rated };

test('a complete result has nothing left', () => {
  assert.deepEqual(childLeft({ cls: jss, subjects, scores: { m: { exam: 50 }, e: { exam: 40 }, b: { absent: ['exam'] } }, sheet: full, kid }),
    { marks: [], items: [], left: 0 });
});

test('lists missing marks, comment, behaviour and details', () => {
  const r = childLeft({ cls: jss, subjects, scores: { m: { exam: 50 }, e: { ca1: 10 } },
    sheet: { traits: { t_neatness: 'A', t_honesty: 'B' } }, kid: { ...kid, photo_path: null, reg_no: '' } });
  assert.deepEqual(r.marks, ['ENGLISH', 'BIOLOGY']);
  assert.deepEqual(r.items, ['Marks: ENGLISH and BIOLOGY', 'Comment', `Behaviour 2/${TRAITS.length}`, 'Details: reg. no, photo']);
  assert.equal(r.left, 4);
  assert.equal(childLeft({ cls: jss, subjects, scores: {}, sheet: full }).items[0], 'No marks yet');
});

test('a subject the child does not offer, or an SS elective without marks, is not left', () => {
  assert.deepEqual(childLeft({ cls: jss, subjects, scores: { m: { exam: 1 }, e: { exam: 1 }, b: { not_offered: true } }, sheet: full }).marks, []);
  assert.deepEqual(childLeft({ cls: ss, subjects, scores: { m: { exam: 1 }, e: { ca1: 3 } }, sheet: full }).marks, ['ENGLISH']);
});

test('letter classes also need the subject comment', () => {
  assert.deepEqual(childLeft({ cls: pre, subjects: subjects.slice(0, 1), scores: { m: { exam_grade: 'A' } }, sheet: full }).marks, ['MATHS']);
  assert.equal(childLeft({ cls: pre, subjects: subjects.slice(0, 1), scores: { m: { exam_grade: 'A', note: 'Good' } }, sheet: full }).left, 0);
});

test('listOf keeps long lists short', () => {
  assert.equal(listOf(['A']), 'A');
  assert.equal(listOf(['A', 'B', 'C']), 'A, B and C');
  assert.equal(listOf(['A', 'B', 'C', 'D', 'E']), 'A, B, C and 2 more');
});

test('resend message names the child, class and term', () => {
  const t = resendText({ parent: 'Mrs. Bello', child: 'Amina', className: 'JSS 1', termWord: 'First Term', session: '2026/2027' });
  assert.match(t, /^Good day, Mrs\. Bello\./);
  assert.match(t, /Amina's updated First Term 2026\/2027 result \(JSS 1\) attached/);
});
