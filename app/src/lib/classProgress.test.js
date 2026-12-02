import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classProgress, pageForClass } from './classProgress.js';

const subjects = [{ id: 'bio', class_id: 'ss1' }, { id: 'chem', class_id: 'ss1' }, { id: 'x', class_id: 'other' }];
const kids = ['k1', 'k2'];

test('class teacher: done only when every child has a comment and every subject is complete', () => {
  const a = { cls: { id: 'ss1' }, full: true, subjectIds: null };
  const exams = new Set(['k1|bio', 'k2|bio', 'k1|chem', 'k2|chem']);
  assert.deepEqual(classProgress(a, kids, subjects, exams, new Set(['k1'])), { kids: 2, subjects: 2, subjectsDone: 2, results: 1, done: false, label: 'Results 1/2' });
  assert.equal(classProgress(a, kids, subjects, exams, new Set(['k1', 'k2'])).done, true);
  assert.equal(classProgress(a, kids, subjects, new Set(['k1|bio']), new Set(['k1', 'k2'])).done, false);
});

test('subject teacher: done when their subjects have every exam mark', () => {
  const a = { cls: { id: 'ss1' }, full: false, subjectIds: ['bio'] };
  assert.equal(classProgress(a, kids, subjects, new Set(['k1|bio']), new Set()).label, 'Scores 0/1');
  const p = classProgress(a, kids, subjects, new Set(['k1|bio', 'k2|bio']), new Set());
  assert.equal(p.label, 'Scores done');
  assert.equal(p.done, true);
});

test('an empty class is never "done"', () => {
  const a = { cls: { id: 'ss1' }, full: true, subjectIds: null };
  assert.equal(classProgress(a, [], subjects, new Set(), new Set()).done, false);
});

test('switching class keeps the page unless that class does not offer it', () => {
  assert.equal(pageForClass('results', true, ['children', 'results']), 'results');
  assert.equal(pageForClass('results', false, ['children', 'results']), 'scores');
  assert.equal(pageForClass('home', false, ['children', 'results']), 'home');
});
