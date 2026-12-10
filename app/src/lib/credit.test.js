import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEIGHTS, actionAllowed, creditScore, currentTermValue, guidance, scoreAll, sortTerms, stageOn, termOutcome } from './credit.js';
import { creditNote, familyVars, paymentVars, renderTemplate } from './messages.js';
import { familyBill } from './fees.js';

// 1st Term 2026/2027 ended on 3 December; 2nd Term resumes on 6 January.
const first = { id: 't1', session: '2026/2027', name: '1st Term', starts_on: '2026-09-14', test_on: '2026-10-12', exam_on: '2026-11-23', ends_on: '2026-12-03' };
const second = { id: 't2', session: '2026/2027', name: '2nd Term', starts_on: '2027-01-06', test_on: '2027-02-08', exam_on: '2027-03-22', ends_on: '2027-04-01' };
const holiday = new Date('2026-12-10');
const row = (o) => ({ family_id: 'f', term_id: 't2', total_due: 100000, fees_after_discount: 100000, brought_forward: 0, paid: 0, balance: 100000, pct_paid: 0, outstanding_left: 0, ...o });
const paidAll = (on, extra = {}) => ({ current: row({ paid: 100000, balance: 0, pct_paid: 100, ...extra }), payments: [{ term_id: 't2', amount: 100000, paid_on: on }] });
const part = (s) => ({ points: Math.round(s.parts.find((p) => p.key === 'term').points) });

test('the earlier fees are paid in full, the higher the stage', () => {
  assert.equal(stageOn(second, '2027-01-05'), 'before_resumption');
  assert.equal(stageOn(second, '2027-01-06'), 'before_test'); // on resumption day is no longer "before"
  assert.equal(stageOn(second, '2027-03-01'), 'before_exam');
  assert.equal(stageOn(second, '2027-03-30'), 'after_exam');
  assert.equal(stageOn(second, '2027-04-01'), 'after_exam'); // the last day still counts
  assert.equal(stageOn(second, '2027-04-02'), 'late');
  assert.equal(stageOn({ starts_on: '2027-01-06' }, '2027-02-01'), 'after_resumption');
  assert.equal(stageOn({}, '2027-02-01'), 'cleared');
});

test('a finished term is judged by when it was paid in full', () => {
  const o = (pays) => termOutcome({ total_due: 100, paid: pays.reduce((a, p) => a + p.amount, 0) }, pays, first);
  assert.equal(o([{ amount: 100, paid_on: '2026-09-01' }]).stage, 'before_resumption');
  assert.equal(o([{ amount: 60, paid_on: '2026-09-01' }, { amount: 40, paid_on: '2026-10-01' }]).stage, 'before_test');
  assert.equal(o([{ amount: 60, paid_on: '2026-09-01' }, { amount: 40, paid_on: '2026-11-30' }]).stage, 'after_exam');
  assert.equal(o([{ amount: 100, paid_on: '2026-12-20' }]).stage, 'late');
  const half = o([{ amount: 50, paid_on: '2026-09-01' }]);
  assert.equal(half.stage, 'not_cleared');
  assert.equal(half.value, 0.15);
  assert.equal(termOutcome({ total_due: 0, paid: 0 }, [], first), null);
});

test('this term: paying earlier always scores more', () => {
  const at = (on) => creditScore({ ...paidAll(on), term: second, today: new Date('2027-04-10') });
  const pts = ['2027-01-05', '2027-02-01', '2027-03-01', '2027-03-30', '2027-04-05'].map((d) => at(d).score);
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i - 1] > pts[i], `${pts}`);
  // and before resumption brings the bonus
  assert.equal(at('2027-01-05').parts.find((p) => p.key === 'bonus').points, 5);
  assert.equal(at('2027-02-01').parts.find((p) => p.key === 'bonus').points, 0);
});

test('this term, not yet paid in full: every payment raises the score at once', () => {
  const v = (pct, today) => currentTermValue(row({ paid: pct * 1000, balance: 100000 - pct * 1000, pct_paid: pct }), [], second, new Date(today)).value;
  assert.ok(v(60, '2026-12-10') > v(0, '2026-12-10'));
  // before resumption nobody is late yet
  assert.equal(v(0, '2026-12-10'), 0.7);
  assert.equal(Math.round(v(60, '2026-12-10') * 100), 88);
  // the same 60% is worth less once resumption has passed, and less again later in the term
  assert.ok(v(60, '2027-01-20') < v(60, '2026-12-10'));
  assert.ok(v(60, '2027-03-01') < v(60, '2027-01-20'));
  assert.ok(v(0, '2027-01-20') < v(0, '2026-12-10'));
  assert.match(currentTermValue(row({ paid: 60000, pct_paid: 60 }), [], second, holiday).reason, /before resumption \(6 Jan\) scores highest, with bonus points/);
});

test('a family that pays on time with a small balance is never a fee-drive case', () => {
  // the case that started this: a minor balance from a family that always pays
  const c = creditScore({
    current: row({ paid: 85000, balance: 15000, pct_paid: 85 }), term: second, today: new Date('2027-02-20'),
    past: [{ term: first, outcome: { stage: 'before_resumption', value: 1, share: 1 } }],
  });
  assert.equal(c.band.key, 'good'); // Excellent needs two terms on record
  assert.ok(c.score >= 75);
  assert.equal(actionAllowed('fee_drive', c), false);
  assert.equal(actionAllowed('withhold_privileges', c), false);
  assert.equal(actionAllowed('final_notice', c), false);
  assert.equal(actionAllowed('reminder', c), true);
  assert.match(c.severeBlockedBecause.join(' '), /minor balance/);
  assert.match(guidance(c, 15000), /No serious measures/);
});

test('paid last term and this term before resumption: Excellent with bonus points', () => {
  const c = creditScore({
    ...paidAll('2026-12-15'), term: second, today: holiday,
    past: [{ term: first, outcome: { stage: 'before_resumption', value: 1, share: 1 } }],
  });
  assert.equal(c.score, 100);
  assert.equal(c.bonus, 10);
  assert.equal(c.band.key, 'excellent');
});

test('the score is only about when fees are paid: history, this term and the early bonus', () => {
  assert.deepEqual(WEIGHTS, { history: 50, term: 50 });
  const none = creditScore({ current: row(), term: second, today: holiday });
  assert.deepEqual(none.parts.map((p) => p.key), ['history', 'term', 'bonus']);
  assert.equal(none.parts[0].points, 35);
  assert.equal(none.score, 70); // 35 + 35: nobody is late before resumption
  assert.equal(none.band.key, 'good');
  // after resumption, still unpaid: the score drops
  assert.equal(creditScore({ current: row(), term: second, today: new Date('2027-01-20') }).band.key, 'fair');
  const paid = creditScore({ ...paidAll('2026-12-15'), term: second, today: holiday });
  assert.equal(paid.score, 90); // 35 + 50 + 5
  assert.equal(paid.band.key, 'good'); // one term on record: Excellent needs two
  assert.equal(paid.capped, true);
});

test('serious and persistent default needs Poor, a big balance and two signs', () => {
  const owing = { current: row({ total_due: 160000, fees_after_discount: 100000, brought_forward: 60000, paid: 10000, balance: 150000, pct_paid: 6.25, outstanding_left: 50000 }),
    term: second, past: [{ term: first, outcome: { stage: 'not_cleared', value: 0.12, share: 0.4 } }] };
  // in the holiday: only one sign (last term's debt) - not yet
  const before = creditScore({ ...owing, today: holiday });
  assert.equal(before.band.key, 'poor');
  assert.equal(before.severeAllowed, false);
  assert.match(before.severeBlockedBecause.join(' '), /a pattern needs two/);
  // after resumption, still below 60%: two signs
  const after = creditScore({ ...owing, today: new Date('2027-01-20') });
  assert.equal(after.severeAllowed, true);
  assert.deepEqual(after.persistent, ["last term's fees still unpaid", 'below 60% after resumption']);
  assert.equal(actionAllowed('fee_drive', after), true);
});

test('scoreAll starts from the credit start term and reads 1st term from what is still owed', () => {
  const terms = [second, first, { id: 't0', session: '2025/2026', name: '3rd Term' }];
  assert.deepEqual(sortTerms(terms).map((t) => t.id), ['t0', 't1', 't2']);
  const settings = { credit_start_term_id: 't1', resumption_date: '2027-01-06' };
  const out = scoreAll({
    terms, termId: 't2', settings, today: holiday,
    currentRows: [
      row({ family_id: 'clear' }),
      row({ family_id: 'owe', brought_forward: 40000, total_due: 140000, balance: 140000, outstanding_left: 40000 }),
      row({ family_id: 'told' }),
    ],
    statusRows: [{ family_id: 'clear', term_id: 't0', total_due: 90000, paid: 0 }], // before the start term: ignored
    records: [{ family_id: 'told', term_id: 't1', stage: 'before_resumption' }],
  });
  assert.equal(out.clear.history.length, 1);
  assert.equal(out.clear.history[0].outcome.stage, 'cleared');
  assert.equal(out.clear.history[0].source, 'inferred');
  assert.equal(out.owe.history[0].outcome.stage, 'not_cleared');
  assert.equal(out.owe.history[0].outcome.share, 0.6);
  assert.equal(out.told.history[0].source, 'record');
  assert.equal(out.told.bonus, 5);
  assert.ok(out.told.score > out.clear.score && out.clear.score > out.owe.score);
});

test('messages mention the credit score gently', () => {
  const r = '2027-01-06';
  assert.match(creditNote({ balance: 0, resumption: r, on: holiday, wards: 'wards' }), /^Thank you for paying before resumption\. This commitment helps us plan better and attracts bonus points to your credit score, so should you ever fall short in future, your wards will be given more grace\.$/);
  assert.match(creditNote({ balance: 5000, resumption: r, on: holiday }), /^Paying in full before resumption on Wednesday, 6 January 2027 helps us plan better/);
  assert.match(creditNote({ balance: 5000, resumption: r, term: second, on: new Date('2027-01-20') }), /before the first test on Monday, 8 February 2027 to maintain a good credit score/);
  assert.match(creditNote({ balance: 5000, resumption: r, term: second, on: new Date('2027-03-25') }), /as soon as possible to maintain a good credit score/);
  assert.match(creditNote({ balance: 0, resumption: r, on: new Date('2027-02-01') }), /keeps your credit score in good standing/);

  const calc = familyBill({ children: [], rates: {}, bill: { fees_after_discount: 100000 }, paid: 100000 });
  const v = familyVars({ family: { surname: 'OKAFOR', mother_phone: '1' }, children: [{ first_name: 'ADA' }, { first_name: 'OBI' }], calc, term: second, settings: { resumption_date: r }, today: holiday });
  assert.match(renderTemplate('Hi\n\n{{credit_note}}', v), /your wards will be given more grace/);

  const before = familyBill({ bill: { fees_after_discount: 100000 }, paid: 0 });
  const after = familyBill({ bill: { fees_after_discount: 100000 }, paid: 60000 });
  const pv = paymentVars({ child_word: 'child' }, { amount: 60000, after, before, paidOn: '2026-12-12', resumption: r });
  assert.match(pv.credit_note, /^Completing your payment before resumption on Wednesday, 6 January 2027 .* your ward will be given more grace\.$/);
});

test('results message: credit intro once, thanks without the score, nudge by date', async () => {
  const { resultCreditVars, renderTemplate, randomPause } = await import('./messages.js');
  const good = { score: 90, bonus: 5, band: { key: 'excellent' } };
  const feesTerm = { first_test_on: '2027-02-01', exams_on: '2027-03-20' };
  const before = resultCreditVars({ credit: good, balance: 0, feesTerm, resumption: '2027-01-10', termName: 'Second Term', today: new Date('2026-12-15') });
  assert.match(before.credit_thanks, /paying your fees before resumption.*good credit score/);
  assert.doesNotMatch(Object.values(before).join(' '), /90/);
  assert.match(before.credit_intro, /grace during fee drives/);
  assert.equal(before.credit_nudge, ''); // paid in full
  const owing = resultCreditVars({ credit: { score: 60, bonus: 0, band: { key: 'fair' } }, balance: 5000, feesTerm, resumption: '2027-01-10', termName: 'Second Term', today: new Date('2026-12-15') });
  assert.equal(owing.credit_thanks, '');
  assert.match(owing.credit_nudge, /^Second Term fees: paying in full before resumption on .*January.* will keep your credit score high\.$/);
  const later = resultCreditVars({ credit: null, balance: 5000, feesTerm: {}, resumption: '2027-01-10', today: new Date('2027-04-01') });
  assert.match(later.credit_nudge, /as soon as possible/);
  // the second child's message in the same family carries none of it, and the empty lines collapse
  const none = resultCreditVars({ credit: good, balance: 0, first: false });
  const text = renderTemplate('Hi.\n\n{{credit_thanks}}\n\n{{credit_intro}}\n\n{{credit_nudge}}\n\nThanks.', none);
  assert.equal(text, 'Hi.\n\nThanks.');
  assert.equal(randomPause(10, 20, () => 0), 10000);
  assert.equal(randomPause(10, 20, () => 0.5), 15000);
});
