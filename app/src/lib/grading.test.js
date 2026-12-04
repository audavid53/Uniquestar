import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeOf, totalOf, computeClass, computeLetters, letterAverage, ordinal, ageOn, remarkOf } from './grading.js';

test('grade boundaries match the school scheme', () => {
  assert.equal(gradeOf(100), 'A');
  assert.equal(gradeOf(80), 'A');
  assert.equal(gradeOf(79.99), 'B2');
  assert.equal(gradeOf(70), 'B2');
  assert.equal(gradeOf(60), 'B3');
  assert.equal(gradeOf(50), 'C');
  assert.equal(gradeOf(45), 'D');
  assert.equal(gradeOf(40), 'E');
  assert.equal(gradeOf(39), 'F');
  assert.equal(gradeOf(null), '');
  assert.equal(remarkOf('B3'), 'GOOD');
});

test('total adds CA1 + CA2 + exam and is null when empty', () => {
  assert.equal(totalOf({ ca1: 15, ca2: 18, exam: 50 }), 83);
  assert.equal(totalOf({ ca1: '10', ca2: null, exam: '' }), 10);
  assert.equal(totalOf({ ca1: null, ca2: null, exam: null }), null);
  assert.equal(totalOf(undefined), null);
});

test('class average, positions and ties', () => {
  const students = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const subjects = [{ id: 'm' }, { id: 'e' }];
  const scores = {
    a: { m: { ca1: 20, ca2: 20, exam: 60 }, e: { ca1: 10, ca2: 10, exam: 40 } }, // 100, 60 -> avg 80
    b: { m: { ca1: 10, ca2: 10, exam: 30 }, e: { ca1: 10, ca2: 10, exam: 30 } }, // 50, 50 -> avg 50
    c: { m: { ca1: 20, ca2: 20, exam: 60 }, e: { ca1: 10, ca2: 10, exam: 40 } }, // avg 80 (tie)
    d: {},                                                                     // no scores
  };
  const r = computeClass(students, subjects, scores);
  assert.equal(r.perStudent.a.total, 160);
  assert.equal(r.perStudent.a.average, 80);
  assert.equal(r.perStudent.a.grade, 'A');
  assert.equal(r.perStudent.a.position, 1);
  assert.equal(r.perStudent.c.position, 1);
  assert.equal(r.perStudent.b.position, 3);
  assert.equal(r.perStudent.d.position, null);
  assert.equal(r.classAverage, 70); // (80 + 50 + 80) / 3
  assert.equal(r.subjectPositions.m.b, 3);
});

test('ordinal and age', () => {
  assert.equal(ordinal(1), '1st');
  assert.equal(ordinal(2), '2nd');
  assert.equal(ordinal(3), '3rd');
  assert.equal(ordinal(11), '11th');
  assert.equal(ordinal(22), '22nd');
  assert.equal(ageOn('2020-05-10', new Date('2026-12-02')), 6);
  assert.equal(ageOn('2020-12-03', new Date('2026-12-02')), 5);
});

test('a missed box counts as 0 and the subject still has a total', () => {
  assert.equal(totalOf({ ca1: null, ca2: 5, exam: 50, absent: ['ca1'] }), 55);
  assert.equal(totalOf({ ca1: null, ca2: null, exam: null, absent: ['exam'] }), 0);
});

test('pre-nursery total grade is the average letter', () => {
  assert.equal(letterAverage(['A', 'A', 'A', 'A', 'A', 'A', 'A', 'B', 'B']), 'A');
  assert.equal(letterAverage(['C', 'C', 'A', 'B', 'B', 'B', 'C', 'B', 'C']), 'B');
  assert.equal(letterAverage(['C', 'C', 'B', 'B', 'C', 'B', 'C', 'B', 'C']), 'C');
  assert.equal(letterAverage([]), '');
  const r = computeLetters([{ id: 's' }], [{ id: 'x' }, { id: 'y' }], { s: { x: { ca_grade: 'A', exam_grade: 'A' }, y: { note: 'Good', absent: ['exam'] } } });
  assert.equal(r.perStudent.s.grade, 'A');
  assert.equal(r.perStudent.s.subjectsTaken, 2);
});
