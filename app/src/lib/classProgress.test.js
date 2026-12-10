import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classProgress, classStatus, examDone, fetchAll, missingData, pageForClass, recordedSubjects } from './classProgress.js';

const subjects = [{ id: 'bio', class_id: 'ss1' }, { id: 'chem', class_id: 'ss1' }, { id: 'x', class_id: 'other' }];
const kids = ['k1', 'k2'];
const ex = (student_id, subject_id, extra = { exam: 40 }) => ({ student_id, subject_id, ...extra });
const ss1 = { id: 'ss1', section: 'ss' };
const jss1 = { id: 'ss1', section: 'jss' };

test('an exam is done with a mark, a letter or "absent"; a CA alone is not', () => {
  assert.equal(examDone({ exam: 0 }), true);
  assert.equal(examDone({ exam: '' }), false);
  assert.equal(examDone({ exam_grade: 'B' }), true);
  assert.equal(examDone({ absent: ['exam'] }), true);
  assert.equal(examDone({ ca1: 15, exam: null, absent: ['ca2'] }), false);
});

test('class teacher: scores first, then comments, then done', () => {
  const a = { cls: jss1, full: true, subjectIds: null };
  assert.equal(classProgress(a, kids, subjects, [ex('k1', 'bio'), ex('k2', 'bio'), ex('k1', 'chem')], new Set()).label, 'Scores 1/2');
  const all = [ex('k1', 'bio'), ex('k2', 'bio'), ex('k1', 'chem'), ex('k2', 'chem')];
  const p = classProgress(a, kids, subjects, all, new Set(['k1']));
  assert.equal(p.label, 'Comments 1/2');
  assert.equal(p.done, false);
  const d = classProgress(a, kids, subjects, all, new Set(['k1', 'k2']));
  assert.equal(d.label, 'Results done');
  assert.equal(d.done, true);
});

test('subject teacher: done when their subjects have every exam mark', () => {
  const a = { cls: jss1, full: false, subjectIds: ['bio'] };
  assert.equal(classProgress(a, kids, subjects, [ex('k1', 'bio'), ex('k1', 'chem'), ex('k2', 'chem')], new Set()).label, 'Scores 0/1');
  const p = classProgress(a, kids, subjects, [ex('k1', 'bio'), ex('k2', 'bio')], new Set());
  assert.equal(p.label, 'Scores done');
  assert.equal(p.done, true);
});

test('marks from other classes are ignored', () => {
  const a = { cls: jss1, full: false, subjectIds: ['bio'] };
  assert.equal(classProgress(a, kids, subjects, [ex('k1', 'bio'), ex('k2', 'chem'), ex('zz', 'bio')], new Set()).label, 'Scores 0/1');
});

test('an empty class is never "done"', () => {
  const a = { cls: jss1, full: true, subjectIds: null };
  assert.equal(classProgress(a, [], subjects, [], new Set()).done, false);
});

test('SS electives: a subject is for the children with marks in it', () => {
  const subs = [{ id: 'eng' }, { id: 'lit' }];
  const rows = [ex('k1', 'eng'), ex('k2', 'eng'), ex('k3', 'eng'), ex('k1', 'lit')];
  const r = recordedSubjects({ kids: ['k1', 'k2', 'k3'], subjects: subs, rows, electives: true });
  assert.deepEqual(r.perSubject.map((s) => [s.id, s.done, s.of, s.complete, s.notTaking]), [['eng', 3, 3, true, 0], ['lit', 1, 1, true, 2]]);
  assert.equal(r.hasAll('k2'), true);
  // a taker without the exam keeps it open
  const open = recordedSubjects({ kids: ['k1', 'k2'], subjects: subs, rows: [ex('k1', 'eng'), ex('k2', 'eng'), ex('k1', 'lit'), ex('k2', 'lit', { ca1: 10 })], electives: true });
  assert.equal(open.perSubject[1].complete, false);
  // no marks at all in a subject: everyone still owes it
  const none = recordedSubjects({ kids: ['k1', 'k2'], subjects: [...subs, { id: 'gov' }], rows, electives: true });
  assert.deepEqual(none.perSubject.map((s) => s.complete), [true, true, false]);
});

test('below SS every child takes every subject', () => {
  const r = recordedSubjects({ kids: ['k1', 'k2'], subjects: [{ id: 'm' }, { id: 'e' }], rows: [ex('k1', 'm'), ex('k2', 'm'), ex('k1', 'e')] });
  assert.deepEqual(r.perSubject.map((s) => [s.done, s.of, s.complete]), [[2, 2, true], [1, 2, false]]);
});

test('a child with no marks at all is left out once half the subjects have marks', () => {
  const subs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const kidsX = ['k1', 'k2', 'gone'];
  // only one subject of four started: the class is part-way, nobody is left out
  const early = recordedSubjects({ kids: kidsX, subjects: subs, rows: [ex('k1', 'a'), ex('k2', 'a')] });
  assert.deepEqual(early.unmarked, []);
  assert.equal(early.perSubject[0].complete, false);
  // every subject recorded for the children who are here
  const rows = subs.flatMap((s) => [ex('k1', s.id), ex('k2', s.id)]);
  const late = recordedSubjects({ kids: kidsX, subjects: subs, rows });
  assert.deepEqual(late.unmarked, ['gone']);
  assert.equal(late.recorded, 4);
  // a subject teacher's one subject is judged against the whole class's subjects
  const one = recordedSubjects({ kids: kidsX, subjects: [subs[0]], rows: [ex('k1', 'a'), ex('k2', 'a')], classSubjects: 4 });
  assert.equal(one.perSubject[0].complete, false);
});

test('switching class keeps the page unless that class does not offer it', () => {
  assert.equal(pageForClass('results', true, ['children', 'results']), 'results');
  assert.equal(pageForClass('results', false, ['children', 'results']), 'scores');
  assert.equal(pageForClass('home', false, ['children', 'results']), 'home');
});

test('result data: names, boy/girl, age (or date of birth) and photo; reg. no is optional', () => {
  assert.deepEqual(missingData({ surname: 'OKON', first_name: 'ADA', sex: 'Female', age: '4', photo_path: 'p.jpg' }), []);
  assert.deepEqual(missingData({ surname: 'OKON', first_name: '', sex: null, date_of_birth: '2020-01-01' }), ['first name', 'boy/girl', 'photo']);
  assert.deepEqual(missingData({ surname: ' ' }), ['surname', 'first name', 'boy/girl', 'age', 'photo']);
});

test('class status: the three steps', () => {
  const full = { surname: 'A', first_name: 'B', sex: 'Male', age: '5', photo_path: 'x' };
  const kidsS = [{ id: 'k1', reviewed: true, ...full }, { id: 'k2', reviewed: false, ...full, photo_path: null }, { id: 'k3', reviewed: true, ...full }];
  const mine = [{ id: 'bio', name: 'BIOLOGY' }, { id: 'chem', name: 'CHEMISTRY' }];
  const rows = [ex('k1', 'bio'), ex('k1', 'chem'), ex('k2', 'bio'), ex('k2', 'chem'), ex('k3', 'bio')];
  const d = classStatus({ cls: jss1, full: true, kids: kidsS, mine, rows, commented: new Set(['k1', 'k3']) });
  assert.equal(d.complete, 1); // k1 only: k2 has no comment, k3 misses chemistry
  assert.equal(d.percent, 33);
  assert.deepEqual(d.perSubject.map((s) => [s.name, s.done, s.complete]), [['BIOLOGY', 3, true], ['CHEMISTRY', 2, false]]);
  assert.equal(d.subjectsComplete, 1);
  assert.equal(d.checked, 2);
  assert.equal(d.dataComplete, 2);
  assert.deepEqual(d.gaps, { photo: 1 });
  assert.equal(d.comments, 2);
  assert.equal(d.marksMissing, 1);
  assert.deepEqual(d.stages.map((s) => [s.key, s.done, s.of, s.ok]), [['children', 2, 3, false], ['scores', 1, 2, false], ['results', 1, 3, false]]);
  // subject teacher: comments don't count
  assert.equal(classStatus({ cls: jss1, full: false, kids: kidsS, mine, rows, commented: new Set() }).complete, 2);
});

test('fetchAll reads every page', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => i);
  const make = () => ({ range: async (a, b) => ({ data: all.slice(a, b + 1), error: null }) });
  assert.equal((await fetchAll(make)).data.length, 2500);
  // a server that caps answers lower than asked still gets read to the end
  const capped = () => ({ range: async (a) => ({ data: all.slice(a, a + 300), error: null }) });
  assert.equal((await fetchAll(capped)).data.length, 2500);
  const bad = () => ({ range: async () => ({ data: null, error: { message: 'x' } }) });
  assert.equal((await fetchAll(bad)).error.message, 'x');
});

test('SS class in the dock: an elective with its own few takers counts as recorded', () => {
  const a = { cls: ss1, full: false, subjectIds: ['bio', 'chem'] };
  const p = classProgress(a, kids, subjects, [ex('k1', 'bio'), ex('k2', 'bio'), ex('k2', 'chem')], new Set());
  assert.equal(p.label, 'Scores done');
});
