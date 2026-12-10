import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backoff, invalidField, isEmptyRow, isRetryable, mergeBoxes, rowKey, toRow } from './scoreDrafts.js';

const ids = { studentId: 's1', termId: 't1', subjectId: 'b1', userId: 'u1' };

test('toRow turns boxes into a row; all empty means remove', () => {
  const r = toRow({ ca1: '12', ca2: '', exam: '40.5' }, ids);
  assert.deepEqual(r, { student_id: 's1', term_id: 't1', subject_id: 'b1', ca1: 12, ca2: null, exam: 40.5, absent: [], ca_grade: null, exam_grade: null, note: null, updated_by: 'u1' });
  assert.equal(isEmptyRow(r), false);
  assert.equal(isEmptyRow(toRow({ ca1: '', ca2: '', exam: '' }, ids)), true);
  assert.equal(rowKey(r), 's1|t1|b1');
});

test('invalidField catches marks above the limit or not numbers', () => {
  assert.equal(invalidField({ ca1: '20', ca2: '0', exam: '60' }), null);
  assert.equal(invalidField({ ca1: '21' }), 'ca1');
  assert.equal(invalidField({ exam: '61' }), 'exam');
  assert.equal(invalidField({ ca2: '1.2.3' }), 'ca2');
  assert.equal(invalidField(undefined), null);
});

test('marks still on the phone win over the server copy', () => {
  const server = [{ student_id: 'a', ca1: 10, ca2: 5, exam: 30 }, { student_id: 'b', ca1: 7, ca2: null, exam: null }];
  const pending = [{ student_id: 'b', ca1: 7, ca2: 15, exam: 44 }, { student_id: 'c', ca1: 3, ca2: null, exam: null }];
  const box = (ca1, ca2, exam) => ({ ca1, ca2, exam, absent: [], ca_grade: '', exam_grade: '', note: '' });
  assert.deepEqual(mergeBoxes(server, pending), { a: box('10', '5', '30'), b: box('7', '15', '44'), c: box('3', '', '') });
  // offline: the server could not be read, so only the phone's copy shows
  assert.deepEqual(Object.keys(mergeBoxes([], pending)), ['b', 'c']);
});

test('only connection problems are retried', () => {
  assert.equal(isRetryable({ message: 'TypeError: Failed to fetch', code: '' }), true);
  assert.equal(isRetryable({ message: 'JWT expired', code: 'PGRST301' }), true);
  assert.equal(isRetryable({ message: 'timeout', code: '57014' }), true);
  assert.equal(isRetryable({ message: 'new row violates row-level security policy', code: '42501' }), false);
  assert.equal(isRetryable({ message: 'check constraint', code: '23514' }), false);
  assert.equal(isRetryable(null), false);
});

test('retries back off up to a minute', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(backoff), [3000, 6000, 12000, 24000, 48000, 60000, 60000]);
});

test('a missed CA or exam is kept, sent empty, and not checked against the limit', () => {
  const r = toRow({ ca1: '-', ca2: '10', exam: '99', absent: ['ca1', 'exam'] }, ids);
  assert.equal(r.ca1, null);
  assert.equal(r.exam, null);
  assert.deepEqual(r.absent, ['ca1', 'exam']);
  assert.equal(isEmptyRow(r), false);
  assert.equal(invalidField({ exam: '99', absent: ['exam'] }), null);
  assert.equal(isEmptyRow(toRow({ absent: ['exam'] }, ids)), false);
});

test('pre-nursery letters and the subject comment are sent', () => {
  const r = toRow({ ca_grade: 'A', exam_grade: 'B', note: '  Can count to 10. ' }, ids);
  assert.equal(r.ca_grade, 'A');
  assert.equal(r.exam_grade, 'B');
  assert.equal(r.note, 'Can count to 10.');
  assert.equal(toRow({ exam_grade: 'B', absent: ['exam'] }, ids).exam_grade, null);
});

test('a mark queued before the new fields existed keeps the school copy of them', () => {
  const server = [{ student_id: 'a', ca1: 10, ca2: 5, exam: null, absent: ['exam'], note: 'x' }];
  const pending = [{ student_id: 'a', ca1: 12, ca2: 5, exam: null }];
  assert.deepEqual(mergeBoxes(server, pending).a.absent, ['exam']);
});

test('not offering: the row is sent with no marks; undoing it sends not_offered false', async () => {
  const { toRow, isEmptyRow, mergeBoxes } = await import('./scoreDrafts.js');
  const ids2 = { studentId: 's1', termId: 't1', subjectId: 'b1', userId: 'u1' };
  const off = toRow({ ca1: '12', exam: '40', not_offered: true }, ids2);
  assert.equal(off.not_offered, true);
  assert.equal(off.ca1, null);
  assert.equal(off.exam, null);
  assert.equal(isEmptyRow(off), false);
  assert.equal(toRow({ ca1: '12', not_offered: false }, ids2).not_offered, false);
  // typing marks normally never sends the field
  assert.equal('not_offered' in toRow({ ca1: '12' }, ids2), false);
  assert.equal(mergeBoxes([{ student_id: 's1', not_offered: true }], []).s1.not_offered, true);
  assert.equal(mergeBoxes([{ student_id: 's1', not_offered: true }], [{ student_id: 's1', ca1: 5, not_offered: false, absent: [] }]).s1.not_offered, false);
});
