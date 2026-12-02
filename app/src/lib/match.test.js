import test from 'node:test';
import assert from 'node:assert/strict';
import { matchFiles, tokens, suggestNames } from './match.js';

const kids = [
  { id: 1, surname: 'Mkinebari', first_name: 'Victor', other_names: 'Leelee' },
  { id: 2, surname: 'Morrison', first_name: 'Eti-Ini', other_names: 'Sunday' },
  { id: 3, surname: 'Ifezuwa', first_name: 'Chideziri', other_names: '' },
  { id: 4, surname: 'Okongko', first_name: '', other_names: '' },
  { id: 5, surname: 'Chibueze', first_name: '', other_names: '' },
  { id: 6, surname: 'Chibueze', first_name: '', other_names: '' },
  { id: 7, surname: 'Levi', first_name: 'Blossom', other_names: 'Chinweotito' },
  { id: 8, surname: 'Levi', first_name: 'Delight', other_names: '' },
];
const f = (name) => ({ name });

test('tokens drop extensions and camera noise', () => {
  assert.deepEqual(tokens('IMG_2041 Victor LEELEE (copy).JPEG'), ['victor', 'leelee']);
});

test('spelling slips, word order and commas still match', () => {
  const r = matchFiles([f('mknebari victor.jpg'), f('Eti-Ini Sunday Morisson.jpeg'), f('Chideziri Ifezua.png'), f('MKINEBARI, VICTOR LEELEE.jpeg')], kids);
  assert.equal(r[1].child.id, 2);
  assert.equal(r[2].child.id, 3);
  // the full name wins Victor; the shorter file is left for a person to place
  assert.equal(r[3].child.id, 1);
  assert.equal(r[0].child, null);
});

test('siblings in one class are told apart by first name', () => {
  const r = matchFiles([f('Delight Levi.jpg'), f('Levi Blossom.jpg')], kids);
  assert.equal(r[0].child.id, 8);
  assert.equal(r[1].child.id, 7);
});

test('unnamed child matches on surname and gets names from the file', () => {
  const r = matchFiles([f('Okongko Daniel Tamuno.jpg')], kids);
  assert.equal(r[0].child.id, 4);
  assert.deepEqual(r[0].names, { first_name: 'Daniel', other_names: 'Tamuno' });
});

test('two unnamed siblings: ambiguous, left for a person to choose', () => {
  const r = matchFiles([f('Chibueze Ada.jpg')], kids);
  assert.equal(r[0].child, null);
  assert.equal(r[0].tie, true);
});

test('camera names do not match anyone', () => {
  const r = matchFiles([f('IMG-20261201-WA0012.jpg')], kids);
  assert.equal(r[0].child, null);
});

test('suggestNames ignores named children', () => {
  assert.equal(suggestNames('Levi Blossom.jpg', kids[6]), null);
});
