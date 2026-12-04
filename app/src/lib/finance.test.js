import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyBill, followUpOrder, neighbourTerm } from './fees.js';
import { familyVars, intlPhone, parentName, paymentVars, recipients, renderTemplate, unknownPlaceholders } from './messages.js';
import { parseLetter, letterHtml } from './letter.js';

const rates = { 'JSS 3': { total_fees: 168000, tuition: 110000 }, Primary: { total_fees: 74000, tuition: 50000 } };
const kids = [{ className: 'JSS 3', band: 'JSS 3' }, { className: 'Grade 2', band: 'Primary' }];

test('family bill follows the ledger: scheduled - discount + outstanding - paid', () => {
  const c = familyBill({ children: kids, rates, bill: { fees_after_discount: 232000, discount: 10000, brought_forward: 41000 }, paid: 50000 });
  assert.equal(c.scheduled, 242000);
  assert.equal(c.adjustment, 0);
  assert.equal(c.grandTotal, 273000);
  assert.equal(c.balance, 223000);
  assert.equal(c.outstandingLeft, 0); // the 50,000 cleared last term's 41,000 first
  assert.equal(c.currentLeft, 223000);
  assert.equal(c.combined, true);
  assert.equal(c.lines[0].label, 'First child');
});

test('a custom total in the ledger shows as an approved adjustment', () => {
  const c = familyBill({ children: [kids[1], kids[1]], rates, bill: { fees_after_discount: 120000, discount: 0 } });
  assert.equal(c.scheduled, 148000);
  assert.equal(c.adjustment, -28000);
});

test('payments go to last term first', () => {
  const c = familyBill({ children: [kids[1]], rates, bill: { fees_after_discount: 74000, brought_forward: 41000 }, paid: 30000 });
  assert.equal(c.outstandingLeft, 11000);
  assert.equal(c.currentLeft, 74000);
});

test('follow-up order: last term first, then below 60%, promised dates wait', () => {
  const now = new Date('2026-12-04T10:00:00');
  const rows = [
    { family_id: 'a', balance: 50000, pct_paid: 10, outstanding_left: 0 },
    { family_id: 'b', balance: 20000, pct_paid: 80, outstanding_left: 0 },
    { family_id: 'c', balance: 90000, pct_paid: 0, outstanding_left: 41000 },
    { family_id: 'd', balance: 90000, pct_paid: 0, outstanding_left: 60000, promised_on: '2026-12-10' },
    { family_id: 'e', balance: 0, pct_paid: 100, outstanding_left: 0 },
  ];
  assert.deepEqual(followUpOrder(rows, now).map((r) => r.family_id), ['c', 'a', 'b', 'd']);
});

test('neighbouring terms cross sessions', () => {
  const terms = [{ name: '1st Term', session: '2026/2027' }, { name: '2nd Term', session: '2026/2027' }];
  assert.equal(neighbourTerm(terms, terms[1], -1).name, '1st Term');
  assert.deepEqual(neighbourTerm(terms, { name: '3rd Term', session: '2026/2027' }, 1), { name: '1st Term', session: '2027/2028' });
});

test('templates drop lines whose value is empty and expand lists', () => {
  const out = renderTemplate('Dear {{parent_name}},\n\n{{fee_lines}}\nDiscount — {{discount}}\nBalance — {{balance}}\n\n\n\nBye', {
    parent_name: 'Mrs. Okafor', fee_lines: ['First child — ₦1', 'Second child — ₦2'], discount: '', balance: '₦3',
  });
  assert.equal(out, 'Dear Mrs. Okafor,\n\nFirst child — ₦1\nSecond child — ₦2\nBalance — ₦3\n\nBye');
  assert.deepEqual(unknownPlaceholders('{{parent_name}} {{shoe_size}}'), ['shoe_size']);
});

test('parent title follows who receives the message', () => {
  const fam = { surname: 'OKAFOR', mother_phone: '0803', father_phone: '0805' };
  assert.equal(parentName(fam, 'mother'), 'Mrs. Okafor');
  assert.equal(parentName(fam), 'Mr. and Mrs. Okafor');
  assert.equal(parentName({ surname: 'ABU', father_phone: '1' }), 'Mr. Abu');
  assert.deepEqual(recipients(fam, 'both').map((r) => r.to), ['mother', 'father']);
  assert.deepEqual(recipients({ father_phone: '1' }).map((r) => r.to), ['father']);
});

test('phone numbers become international digits', () => {
  assert.equal(intlPhone('0801 234 5678'), '2348012345678');
  assert.equal(intlPhone('=+234 903 184 2822'), '2349031842822');
  assert.equal(intlPhone('8012345678'), '2348012345678');
});

test('fees packet values', () => {
  const calc = familyBill({ children: kids, rates, bill: { fees_after_discount: 242000, discount: 0, brought_forward: 0 } });
  const v = familyVars({ family: { surname: 'OKAFOR', mother_phone: '1' }, to: 'mother', children: [{ first_name: 'ADA', className: 'JSS 3' }], calc,
    term: { name: '2nd Term', session: '2026/2027' }, previousTerm: { name: '1st Term' }, settings: { resumption_date: '2027-01-06' }, attachments: ['Newsletter', 'Schedule'] });
  assert.equal(v.parent_name, 'Mrs. Okafor');
  assert.equal(v.fee_lines[0], 'First child *JSS 3* (Second and Third Term) — ₦168,000');
  assert.equal(v.discount, '');
  assert.equal(v.balance_after_payments, '');
  assert.equal(v.resumption_date, 'Wednesday, 6 January 2027');
  assert.equal(v.previous_term, 'First Term');
  assert.deepEqual(v.attachment_list, ['1. Newsletter', '2. Schedule']);
});

test('payment confirmation wording follows the balance', () => {
  const base = { term_name: 'Second Term', previous_term: 'First Term', payoff_date: 'Wednesday, 6 January 2027', resumption_date: 'Wednesday, 6 January 2027' };
  const bill = { fees_after_discount: 74000, brought_forward: 41000 };
  const before = familyBill({ children: [kids[1]], rates, bill, paid: 0 });
  const part = familyBill({ children: [kids[1]], rates, bill, paid: 50000 });
  const full = familyBill({ children: [kids[1]], rates, bill, paid: 115000 });
  assert.match(paymentVars(base, { amount: 50000, after: part, before }).balance_paragraph, /clearing your First Term balance\. Your updated balance is ₦65,000/);
  assert.match(paymentVars(base, { amount: 115000, after: full, before }).balance_paragraph, /fully paid/);
  assert.match(paymentVars(base, { amount: 50000, after: part, before, carryForward: true, nextTerm: 'Third Term' }).balance_paragraph, /moved the remaining balance of ₦65,000 to your Third Term fees/);
  const small = familyBill({ children: [kids[1]], rates, bill, paid: 10000 });
  assert.equal(paymentVars(base, { amount: 10000, after: small, before }).balance_paragraph,
    'Your updated balance is ₦105,000. Please clear this balance by Wednesday, 6 January 2027.');
});

test('letter text: paragraphs, bold, bullets, numbers and tables', () => {
  const b = parseLetter('Dear **Parents**,\nline two\n\n- one\n- two\n\n1. first\n2. second\n\n| A | B |\n|---|---|\n| 1 | 2 |');
  assert.deepEqual(b.map((x) => x.type), ['p', 'ul', 'ol', 'table']);
  assert.deepEqual(b[0].lines[0], [{ text: 'Dear ' }, { text: 'Parents', bold: true }, { text: ',' }]);
  assert.equal(b[3].rows.length, 2);
  assert.match(letterHtml(b), /<b>Parents<\/b>/);
  assert.doesNotMatch(letterHtml(parseLetter('<script>')), /<script>/);
});
