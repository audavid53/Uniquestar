import { test } from 'node:test';
import assert from 'node:assert/strict';
import { behaviourDone, classProgress, classStatus, commentDone, examDone, fetchAll, markDone, missingData, pageForClass, recordedSubjects } from './classProgress.js';
import { TRAITS } from './grading.js';

const rated = Object.fromEntries(TRAITS.map(([k]) => [k, 'A']));
const sheet = (comment, traits = rated) => ({ comment, traits });

const subjects = [{ id: 'bio', class_id: 'ss1' }, { id: 'chem', class_id: 'ss1' }, { id: 'x', class_id: 'other' }];
const kids = ['k1', 'k2'];
const done = { reviewed: true, surname: 'A', first_name: 'B', sex: 'Male', age: '5', reg_no: 'R', photo_path: 'p', family_id: 'f', family: { father_phone: '080' } };
const kidRows = kids.map((id) => ({ id, ...done }));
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
  assert.equal(classProgress(a, kidRows, subjects, [ex('k1', 'bio'), ex('k2', 'bio'), ex('k1', 'chem')], {}).label, 'Scores 1/2');
  const all = [ex('k1', 'bio'), ex('k2', 'bio'), ex('k1', 'chem'), ex('k2', 'chem')];
  const p = classProgress(a, kidRows, subjects, all, { k1: sheet('Good'), k2: sheet('Good', {}) });
  assert.equal(p.label, 'Comments 1/2'); // k2 has no behaviour ratings
  assert.equal(p.done, false);
  const d = classProgress(a, kidRows, subjects, all, { k1: sheet('Good'), k2: sheet('Fine') });
  assert.equal(d.label, 'Results done');
  assert.equal(d.done, true);
});

test('subject teacher: done when their subjects have every exam mark', () => {
  const a = { cls: jss1, full: false, subjectIds: ['bio'] };
  assert.equal(classProgress(a, kidRows, subjects, [ex('k1', 'bio'), ex('k1', 'chem'), ex('k2', 'chem')], {}).label, 'Scores 0/1');
  const p = classProgress(a, kidRows, subjects, [ex('k1', 'bio'), ex('k2', 'bio')], {});
  assert.equal(p.label, 'Scores done');
  assert.equal(p.done, true);
});

test('marks from other classes are ignored', () => {
  const a = { cls: jss1, full: false, subjectIds: ['bio'] };
  assert.equal(classProgress(a, kidRows, subjects, [ex('k1', 'bio'), ex('k2', 'chem'), ex('zz', 'bio')], {}).label, 'Scores 0/1');
});

test('an empty class is never "done"', () => {
  const a = { cls: jss1, full: true, subjectIds: null };
  assert.equal(classProgress(a, [], subjects, [], {}).done, false);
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

test('child data: names, boy/girl, age, reg. no, photo, family and a WhatsApp number', () => {
  const ok = { surname: 'OKON', first_name: 'ADA', sex: 'Female', age: '4', reg_no: 'US/001', photo_path: 'p.jpg', family_id: 'f1', family: { father_phone: '', mother_phone: '0803' } };
  assert.deepEqual(missingData(ok), []);
  assert.deepEqual(missingData({ ...ok, reg_no: ' ' }), ['reg. no']);
  assert.deepEqual(missingData({ ...ok, family: { father_phone: null, mother_phone: '' } }), ['WhatsApp']);
  assert.deepEqual(missingData({ ...ok, family_id: null, family: null }), ['family', 'WhatsApp']);
  assert.deepEqual(missingData({ surname: 'OKON', first_name: '', sex: null, date_of_birth: '2020-01-01' }), ['first name', 'boy/girl', 'reg. no', 'photo', 'family', 'WhatsApp']);
});

test('step 3: a comment and every behaviour rating', () => {
  assert.equal(commentDone(sheet(' ')), false);
  assert.equal(commentDone(sheet('Good')), true);
  assert.equal(behaviourDone(sheet('Good', { ...rated, t_health: '' })), false);
  assert.equal(behaviourDone(sheet('Good')), true);
  assert.equal(behaviourDone(undefined), false);
});

test('class status: the three steps', () => {
  const full = { surname: 'A', first_name: 'B', sex: 'Male', age: '5', reg_no: 'R1', photo_path: 'x', family_id: 'f', family: { father_phone: '080' } };
  const kidsS = [{ id: 'k1', reviewed: true, ...full }, { id: 'k2', reviewed: false, ...full, photo_path: null }, { id: 'k3', reviewed: true, ...full }];
  const mine = [{ id: 'bio', name: 'BIOLOGY' }, { id: 'chem', name: 'CHEMISTRY' }];
  const rows = [ex('k1', 'bio'), ex('k1', 'chem'), ex('k2', 'bio'), ex('k2', 'chem'), ex('k3', 'bio')];
  const sheets = { k1: sheet('Good'), k2: sheet('', rated), k3: sheet('Fine') };
  const d = classStatus({ cls: jss1, full: true, kids: kidsS, mine, rows, sheets });
  assert.equal(d.complete, 1); // k1 only: k2 has no comment, k3 misses chemistry
  assert.equal(d.percent, 33);
  assert.deepEqual(d.perSubject.map((s) => [s.name, s.done, s.complete]), [['BIOLOGY', 3, true], ['CHEMISTRY', 2, false]]);
  assert.equal(d.subjectsComplete, 1);
  assert.equal(d.checked, 2);
  assert.equal(d.dataComplete, 2);
  assert.deepEqual(d.gaps, { photo: 1 });
  assert.equal(d.comments, 2);
  assert.equal(d.behaviour, 3);
  assert.equal(d.marksMissing, 1);
  // step 1 counts children checked AND complete (k2 has no photo); step 3 counts comment + behaviour
  assert.deepEqual(d.stages.map((s) => [s.key, s.done, s.of, s.ok]), [['children', 2, 3, false], ['scores', 1, 2, false], ['results', 2, 3, false]]);
  // step 3 is done with every comment and behaviour, even while scores are still missing
  const all = classStatus({ cls: jss1, full: true, kids: kidsS, mine, rows, sheets: { ...sheets, k2: sheet('Ok') } });
  assert.equal(all.stages[2].ok, true);
  assert.equal(all.stages[1].ok, false);
  assert.equal(all.allDone, false);
  // checked everyone, but a reg. no is missing: step 1 is not done
  const noReg = kidsS.map((k) => ({ ...k, reviewed: true, photo_path: 'x', reg_no: k.id === 'k3' ? '' : 'R' }));
  assert.equal(classStatus({ cls: jss1, full: true, kids: noReg, mine, rows, sheets }).stages[0].ok, false);
  assert.equal(classStatus({ cls: jss1, full: true, kids: noReg.map((k) => ({ ...k, reg_no: 'R' })), mine, rows, sheets }).stages[0].ok, true);
  // subject teacher: comments don't count
  assert.equal(classStatus({ cls: jss1, full: false, kids: kidsS, mine, rows }).complete, 2);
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
  const p = classProgress(a, kidRows, subjects, [ex('k1', 'bio'), ex('k2', 'bio'), ex('k2', 'chem')], {});
  assert.equal(p.label, 'Scores done');
});

test('class list: "Results done" only when all three steps are done; the label names the first step left', () => {
  const a = { cls: jss1, full: true, subjectIds: null };
  const all = [ex('k1', 'bio'), ex('k2', 'bio'), ex('k1', 'chem'), ex('k2', 'chem')];
  const sheets = { k1: sheet('Good'), k2: sheet('Fine') };
  assert.equal(classProgress(a, kidRows, subjects, all, sheets).label, 'Results done');
  // a missing photo keeps it open, whatever the other steps say
  const noPhoto = [{ ...kidRows[0], photo_path: null }, kidRows[1]];
  const p = classProgress(a, noPhoto, subjects, all, sheets);
  assert.equal(p.done, false);
  assert.equal(p.label, 'Children 1/2');
  assert.deepEqual(p.steps, [false, true, true]);
  // a missing comment, too
  const q = classProgress(a, kidRows, subjects, all, { k1: sheet('Good') });
  assert.equal(q.label, 'Comments 1/2');
  assert.equal(q.done, false);
});

test('not offering: the child is not waited for in that subject', () => {
  const subs = [{ id: 'm' }, { id: 'f' }];
  const rows = [ex('k1', 'm'), ex('k2', 'm'), ex('k1', 'f'), { student_id: 'k2', subject_id: 'f', not_offered: true }];
  const r = recordedSubjects({ kids: ['k1', 'k2'], subjects: subs, rows });
  assert.deepEqual(r.perSubject.map((s) => [s.done, s.of, s.complete, s.notTaking]), [[2, 2, true, 0], [1, 1, true, 1]]);
  assert.equal(r.hasAll('k2'), true);
  // nobody offers it: nothing to wait for
  const none = recordedSubjects({ kids: ['k1'], subjects: subs, rows: [ex('k1', 'm'), { student_id: 'k1', subject_id: 'f', not_offered: true }] });
  assert.equal(none.perSubject[1].complete, true);
});

test('Pre-Nursery: a subject needs the exam letter and the subject comment', () => {
  assert.equal(markDone({ exam_grade: 'A' }, true), false);
  assert.equal(markDone({ exam_grade: 'A', note: 'Can count to 10' }, true), true);
  assert.equal(markDone({ absent: ['exam'], note: 'Was ill' }, true), true);
  assert.equal(markDone({ exam: 40 }), true);
  const pre = { id: 'pn', section: 'pre_nursery', template_key: 'pre_nursery' };
  const kidsS = [{ id: 'k1', ...done }];
  const st = classStatus({ cls: pre, full: true, kids: kidsS, mine: [{ id: 'lang' }], rows: [{ student_id: 'k1', subject_id: 'lang', exam_grade: 'B' }], sheets: { k1: sheet('Good') } });
  assert.equal(st.scoresDone, false);
  assert.equal(st.allDone, false);
});

test('readyIds: every mark, details, comment and behaviour', () => {
  const cls = { id: 'j', section: 'jss' };
  const mine = [{ id: 'm', class_id: 'j' }];
  const kidsHere = [{ id: 'a', ...done }, { id: 'b', ...done }, { id: 'c', ...done, photo_path: null }, { id: 'd', ...done }];
  const rows = ['a', 'b', 'c', 'd'].map((k) => ex(k, 'm'));
  const sheets = { a: sheet('Good'), b: sheet('Good', {}), c: sheet('Good') }; // b: no behaviour, c: no photo, d: no comment
  const st = classStatus({ cls, full: true, kids: kidsHere, mine, rows, sheets });
  assert.deepEqual(st.readyIds, ['a']);
  // a subject teacher's view only needs the marks
  assert.deepEqual(classStatus({ cls, full: false, kids: kidsHere, mine, rows, sheets }).readyIds, ['a', 'b', 'c', 'd']);
});
