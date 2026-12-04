import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateInWords, nextSerial, numberWords, tcDefaults, tcRows, tcStatement } from './docTemplates.js';

test('dates and numbers in words', () => {
  assert.equal(dateInWords('2012-08-01'), 'First of August, Two Thousand and Twelve');
  assert.equal(dateInWords('2016-12-23'), 'Twenty-Third of December, Two Thousand and Sixteen');
  assert.equal(dateInWords('2020-05-30'), 'Thirtieth of May, Two Thousand and Twenty');
  assert.equal(numberWords(1998), 'one thousand nine hundred and ninety-eight');
  assert.equal(dateInWords(''), '');
});

test('certificate numbers run per year', () => {
  assert.equal(nextSerial([], 2026), 'TC/2026/001');
  assert.equal(nextSerial(['TC/2026/001', 'TC/2026/007', 'TC/2025/020', null], 2026), 'TC/2026/008');
});

test('transfer certificate fills in from the records', () => {
  const d = tcDefaults({
    student: { id: 's', first_name: 'ADA', other_names: '', surname: 'OKORO', sex: 'Female', date_of_birth: '2016-08-01', reg_no: 'R1', photo_path: null },
    family: { surname: 'OKORO' }, cls: { name: 'Grade 3', print_label: 'GRADE 3', next_class: 'Grade 4' },
    term: { name: '1st Term', session: '2026/2027' }, balance: 0, settings: { proprietress_name: 'Mrs. P' }, serial: 'TC/2026/001', today: '2026-12-04',
  });
  assert.equal(d.pupil_name, 'ADA OKORO');
  assert.equal(d.parent, 'Mr. & Mrs. Okoro');
  assert.equal(d.last_class, 'Grade 3');
  assert.equal(d.last_term, 'First Term, 2026/2027 session');
  assert.equal(d.promoted_to, 'Grade 4');
  assert.equal(d.fees, 'All school fees paid');
  assert.equal(tcDefaults({ student: { id: 's', surname: 'X' }, balance: 25000 }).fees, 'Outstanding balance of ₦25,000');
  const text = tcStatement(d).map((r) => r.text).join('');
  assert.match(text, /ADA OKORO, daughter of Mr\. & Mrs\. Okoro, was a bona fide pupil .* until 4 December 2026\. Her particulars/);
  const rows = tcRows(d);
  assert.ok(!rows.some((r) => r.label === 'Remarks' || r.label === 'Date of admission'), 'empty rows are left out');
  assert.equal(rows.find((r) => r.label === 'Date of birth').words, 'First of August, Two Thousand and Sixteen');
});
