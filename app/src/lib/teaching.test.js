import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignmentsFrom, groupByClass, holders, lineKey, normalise, parseKey, summary } from './teaching.js';

const classes = [{ id: 'ss1', name: 'SS 1', sort_order: 2 }, { id: 'jss1', name: 'JSS 1', sort_order: 1 }];
const subjects = [
  { id: 'bio', class_id: 'ss1', name: 'BIOLOGY', sort_order: 2 },
  { id: 'chem', class_id: 'ss1', name: 'CHEMISTRY', sort_order: 1 },
  { id: 'jsci', class_id: 'jss1', name: 'INTERMEDIATE SCIENCE', sort_order: 1 },
];
const rows = [
  { id: 1, class_id: 'ss1', subject_id: 'bio', approved: true },
  { id: 2, class_id: 'ss1', subject_id: 'chem', approved: true },
  { id: 3, class_id: 'jss1', subject_id: null, approved: true },
  { id: 4, class_id: 'ss1', subject_id: null, approved: false },
];

test('keys round-trip', () => {
  assert.deepEqual(parseKey(lineKey('ss1', 'bio')), { class_id: 'ss1', subject_id: 'bio' });
  assert.deepEqual(parseKey(lineKey('ss1', null)), { class_id: 'ss1', subject_id: null });
});

test('approved lines become one entry per class, in school order', () => {
  const a = assignmentsFrom(rows, classes);
  assert.deepEqual(a.map((x) => [x.cls.id, x.full, x.subjectIds]), [['jss1', true, null], ['ss1', false, ['bio', 'chem']]]);
});

test('grouping puts class teacher first, then subjects in order', () => {
  const g = groupByClass(rows, classes, subjects);
  assert.deepEqual(g.map((x) => [x.cls.id, x.lines.map((l) => l.label)]), [
    ['jss1', ['Class teacher (all subjects)']],
    ['ss1', ['Class teacher (all subjects)', 'CHEMISTRY', 'BIOLOGY']],
  ]);
});

test('summary reads naturally', () => {
  assert.equal(summary(rows.filter((r) => r.approved), classes, subjects), 'JSS 1 class teacher · Chemistry (SS 1) · Biology (SS 1)');
});

test('class teacher covers that class subjects', () => {
  const out = normalise(new Set([lineKey('ss1', null), lineKey('ss1', 'bio'), lineKey('jss1', 'jsci')]));
  assert.deepEqual([...out].sort(), [lineKey('jss1', 'jsci'), lineKey('ss1', null)].sort());
});

test('holders lists approved teachers of one line', () => {
  const r = [{ teacher_id: 'a', class_id: 'ss1', subject_id: 'bio', approved: true }, { teacher_id: 'b', class_id: 'ss1', subject_id: 'bio', approved: false }, { teacher_id: 'c', class_id: 'ss1', subject_id: null, approved: true }];
  assert.deepEqual(holders(r, 'ss1', 'bio'), ['a']);
  assert.deepEqual(holders(r, 'ss1', null), ['c']);
});
