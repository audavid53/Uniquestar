import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backoff, invalidField, isEmptyRow, isRetryable, mergeBoxes, rowKey, toRow } from './scoreDrafts.js';

const ids = { studentId: 's1', termId: 't1', subjectId: 'b1', userId: 'u1' };

test('toRow turns boxes into a row; all empty means remove', () => {
  const r = toRow({ ca1: '12', ca2: '', exam: '40.5' }, ids);
  assert.deepEqual(r, { student_id: 's1', term_id: 't1', subject_id: 'b1', ca1: 12, ca2: null, exam: 40.5, updated_by: 'u1' });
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
  assert.deepEqual(mergeBoxes(server, pending), {
    a: { ca1: '10', ca2: '5', exam: '30' },
    b: { ca1: '7', ca2: '15', exam: '44' },
    c: { ca1: '3', ca2: '', exam: '' },
  });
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
