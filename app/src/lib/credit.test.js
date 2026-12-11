import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEIGHTS, actionAllowed, balanceDueOn, creditScore, currentTermValue, guidance, monthAfter, scoreAll, sortTerms, stageOn, termOutcome, termWithDates } from './credit.js';
import { creditNote, familyVars, paymentVars, renderTemplate } from './messages.js';
import { familyBill } from './fees.js';

// 1st Term 2026/2027 ended on 3 December; 2nd Term resumes on 6 January.
const first = { id: 't1', session: '2026/2027', name: '1st Term', starts_on: '2026-09-14', test_on: '2026-10-12', exam_on: '2026-11-23', ends_on: '2026-12-03' };
const second = { id: 't2', session: '2026/2027', name: '2nd Term', starts_on: '2027-01-06', test_on: '2027-02-08', exam_on: '2027-03-22', ends_on: '2027-04-01' };
const holiday = new Date('2026-12-10');
const row = (o) => ({ family_id: 'f', term_id: 't2', total_due: 100000, fees_after_discount: 100000, brought_forward: 0, paid: 0, balance: 100000, pct_paid: 0, outstanding_left: 0, ...o });
const paidAll = (on, extra = {}) => ({ current: row({ paid: 100000, balance: 0, pct_paid: 100, ...extra }), payments: [{ term_id: 't2', amount: 100000, paid_on: on }] });
const part = (s) => ({ points: Math.round(s.parts.find((p) => p.key === 'term').points) });

test('fee policy: 60% before resumption, the balance by the end of the first month', () => {
  assert.equal(monthAfter('2027-01-06'), '2027-02-06');
  assert.equal(monthAfter('2027-01-31'), '2027-02-28');
  assert.equal(monthAfter('2026-12-15'), '2027-01-15');
  assert.equal(balanceDueOn(second), '2027-02-06');
  assert.equal(balanceDueOn(second, '2027-01-06'), '2027-02-06'); // "clear balance by" on resumption day: the policy month still applies
  assert.equal(balanceDueOn(second, '2027-02-15'), '2027-02-15'); // a later "clear balance by" date wins
  assert.equal(termWithDates(second, { resumption_date: '2027-01-10' }, 't2').balance_due_on, '2027-02-10');
});

test('the earlier fees are paid in full, the higher the stage', () => {
  assert.equal(stageOn(second, '2027-01-05'), 'before_resumption');
  // on resumption day is no longer "before"; within the first month it depends on the 60%
  assert.equal(stageOn(second, '2027-01-06', 0.6), 'on_policy');
  assert.equal(stageOn(second, '2027-01-06'), 'by_first_month');
  assert.equal(stageOn(second, '2027-02-06', 0.7), 'on_policy'); // the last day of the first month still counts
  assert.equal(stageOn(second, '2027-02-07', 0.7), 'before_exam'); // outside the policy
  assert.equal(stageOn(second, '2027-03-01'), 'before_exam');
  assert.equal(stageOn(second, '2027-03-30'), 'after_exam');
  assert.equal(stageOn(second, '2027-04-01'), 'after_exam'); // the last day still counts
  assert.equal(stageOn(second, '2027-04-02'), 'late');
  assert.equal(stageOn({ starts_on: '2027-01-06' }, '2027-02-01', 0.6), 'on_policy');
  assert.equal(stageOn({ starts_on: '2027-01-06' }, '2027-03-01'), 'after_resumption');
  assert.equal(stageOn({}, '2027-02-01'), 'cleared');
});

test('a finished term is judged by when it was paid in full', () => {
  const o = (pays) => termOutcome({ total_due: 100, paid: pays.reduce((a, p) => a + p.amount, 0) }, pays, first);
  assert.equal(o([{ amount: 100, paid_on: '2026-09-01' }]).stage, 'before_resumption');
  assert.equal(o([{ amount: 60, paid_on: '2026-09-01' }, { amount: 40, paid_on: '2026-10-01' }]).stage, 'on_policy');
  assert.equal(o([{ amount: 50, paid_on: '2026-09-01' }, { amount: 50, paid_on: '2026-10-01' }]).stage, 'by_first_month');
  assert.equal(o([{ amount: 60, paid_on: '2026-09-01' }, { amount: 40, paid_on: '2026-10-20' }]).stage, 'before_exam');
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
  // on policy (60% before resumption, the rest in the first month) beats missing the 60%
  const split = (pre) => creditScore({ current: row({ paid: 100000, balance: 0, pct_paid: 100 }), term: second, today: new Date('2027-04-10'),
    payments: [{ term_id: 't2', amount: pre, paid_on: '2027-01-02' }, { term_id: 't2', amount: 100000 - pre, paid_on: '2027-02-01' }] });
  assert.equal(split(60000).thisTerm.stage, 'on_policy');
  assert.equal(split(30000).thisTerm.stage, 'by_first_month');
  assert.ok(split(60000).score > split(30000).score);
  assert.ok(split(30000).score > at('2027-03-01').score);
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
  // after resumption: 60% paid before it keeps the "on policy" stage within reach
  const pre = [{ amount: 60000, paid_on: '2027-01-02' }];
  assert.ok(currentTermValue(row({ paid: 60000, pct_paid: 60 }), pre, second, new Date('2027-01-20')).value
    > currentTermValue(row({ paid: 60000, pct_paid: 60 }), [{ amount: 60000, paid_on: '2027-01-10' }], second, new Date('2027-01-20')).value);
  assert.match(currentTermValue(row({ paid: 60000, pct_paid: 60 }), pre, second, new Date('2027-01-20')).reason, /due by 6 Feb \(end of the first month\)$/);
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
  // after the first month, an unpaid balance is one more sign
  assert.ok(creditScore({ ...owing, today: new Date('2027-02-10') }).persistent.includes('balance not paid by the end of the first month'));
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
  assert.equal(creditNote({ balance: 5000, resumption: r, term: second, on: new Date('2027-01-20') }), 'Please pay the balance by Saturday, 6 February 2027, as our fee policy requires, to maintain a good credit score.');
  assert.equal(creditNote({ balance: 5000, resumption: r, term: second, on: new Date('2027-03-25') }), 'The balance was due by Saturday, 6 February 2027. Please pay it as soon as possible to maintain a good credit score.');
  assert.match(creditNote({ balance: 0, resumption: r, on: new Date('2027-02-01') }), /keeps your credit score in good standing/);

  const calc = familyBill({ children: [], rates: {}, bill: { fees_after_discount: 100000 }, paid: 100000 });
  const v = familyVars({ family: { surname: 'OKAFOR', mother_phone: '1' }, children: [{ first_name: 'ADA' }, { first_name: 'OBI' }], calc, term: second, settings: { resumption_date: r }, today: holiday });
  assert.match(renderTemplate('Hi\n\n{{credit_note}}', v), /your wards will be given more grace/);

  const before = familyBill({ bill: { fees_after_discount: 100000 }, paid: 0 });
  const after = familyBill({ bill: { fees_after_discount: 100000 }, paid: 60000 });
  const pv = paymentVars({ child_word: 'child' }, { amount: 60000, after, before, paidOn: '2026-12-12', resumption: r });
  assert.match(pv.credit_note, /^Completing your payment before resumption on Wednesday, 6 January 2027 .* your ward will be given more grace\.$/);
});

test('results message: credit intro once, fee policy, thanks without the score, nudge by policy', async () => {
  const { resultCreditVars, resultsVars, renderTemplate, randomPause } = await import('./messages.js');
  const good = { score: 90, bonus: 5, band: { key: 'excellent' } };
  const feesTerm = { exam_on: '2027-03-20' };
  const r = '2027-01-06';
  const before = resultCreditVars({ credit: good, balance: 0, feesTerm, resumption: r, termName: 'Second Term', today: new Date('2026-12-15') });
  assert.match(before.credit_thanks, /paying your fees before resumption.*good credit score/);
  assert.doesNotMatch(Object.values(before).flat().join(' '), /90/);
  const intro = before.credit_intro.join('\n');
  assert.match(intro, /at least 60% before resumption and the balance by Saturday, 6 February 2027, as our fee policy requires, keeps a good score/);
  assert.match(intro, /outside the fee policy lowers the score/);
  assert.doesNotMatch(intro, /exam/i); // nothing that reads as if paying in the exam period were allowed
  assert.deepEqual(before.looking_ahead, ['*Looking ahead to Second Term*', '- *Resumption date:* Wednesday, 6 January 2027',
    '- *Fee policy:* at least 60% of the fees before resumption, and the balance by Saturday, 6 February 2027.']);
  assert.equal(before.credit_nudge, ''); // paid in full
  const fair = { score: 60, bonus: 0, band: { key: 'fair' } };
  const owing = resultCreditVars({ credit: fair, balance: 5000, pct: 20, feesTerm, resumption: r, termName: 'Second Term', today: new Date('2026-12-15') });
  assert.equal(owing.credit_thanks, '');
  assert.equal(owing.credit_nudge, 'Your Second Term fees: please pay at least 60% before resumption on Wednesday, 6 January 2027 and the balance by Saturday, 6 February 2027. Paying in full before resumption keeps your score at its highest.');
  const sixty = resultCreditVars({ credit: fair, balance: 5000, pct: 70, feesTerm, resumption: r, termName: 'Second Term', today: new Date('2026-12-15') });
  assert.match(sixty.credit_nudge, /^Thank you for the payment towards your Second Term fees\. Please pay the balance by Saturday, 6 February 2027/);
  const month1 = resultCreditVars({ credit: null, balance: 5000, feesTerm, resumption: r, today: new Date('2027-01-20') });
  assert.match(month1.credit_nudge, /^Please complete your fees by Saturday, 6 February 2027, as our fee policy requires/);
  const later = resultCreditVars({ credit: null, balance: 5000, feesTerm: {}, resumption: r, today: new Date('2027-04-01') });
  assert.match(later.credit_nudge, /was due by Saturday, 6 February 2027\. Please complete it as soon as possible/);
  // a later message to the same family carries none of it, and the empty lines collapse
  const none = resultCreditVars({ credit: good, balance: 0, first: false });
  const text = renderTemplate('Hi.\n\n{{credit_thanks}}\n\n{{looking_ahead}}\n\n{{credit_intro}}\n\n{{credit_nudge}}\n\nThanks.', none);
  assert.equal(text, 'Hi.\n\nThanks.');
  assert.equal(randomPause(10, 20, () => 0), 10000);
  assert.equal(randomPause(10, 20, () => 0.5), 15000);
});

test('results message: one per family, every ready child, and word about the rest', async () => {
  const { resultsVars, renderTemplate } = await import('./messages.js');
  const body = 'We are pleased to share the {{result_term}} {{result_word}} of {{children_results}}. Please find the {{sheet_word}} attached.\n\n{{pending_note}}\n\nThanks.';
  const one = resultsVars([{ name: 'EMMANUEL CHIDI', className: 'Nursery 2' }]);
  assert.equal(renderTemplate(body, { ...one, result_term: 'First Term' }),
    'We are pleased to share the First Term result of Emmanuel (Nursery 2). Please find the result sheet attached.\n\nThanks.');
  const two = resultsVars([{ name: 'emmanuel', className: 'Nursery 2' }, { name: 'ADA', className: 'Primary 3' }], [{ name: 'OBI' }]);
  assert.equal(renderTemplate(body, { ...two, result_term: 'First Term' }),
    'We are pleased to share the First Term results of Emmanuel (Nursery 2) and Ada (Primary 3). Please find the result sheets attached.\n\n'
    + "Obi's result is not ready yet. We will send it to you as soon as it is ready.\n\nThanks.");
  assert.equal(resultsVars([{ name: 'Ada' }], [{ name: 'Obi' }, { name: 'Ife' }]).pending_note,
    "Obi and Ife's results are not ready yet. We will send them to you as soon as they are ready.");
});
