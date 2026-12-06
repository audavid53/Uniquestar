import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionAllowed, creditScore, guidance, promiseStatus, scoreAll, sortTerms, termOutcome } from './credit.js';

const today = new Date('2026-12-06');
const row = (o) => ({ total_due: 100000, fees_after_discount: 100000, brought_forward: 0, paid: 0, balance: 100000, pct_paid: 0, outstanding_left: 0, ...o });

test('a past term: on time, late, part-paid or unpaid', () => {
  const term = { ends_on: '2026-07-20' };
  assert.equal(termOutcome({ total_due: 100, paid: 100 }, [{ amount: 100, paid_on: '2026-07-01' }], term), 'on_time');
  assert.equal(termOutcome({ total_due: 100, paid: 100 }, [{ amount: 60, paid_on: '2026-07-01' }, { amount: 40, paid_on: '2026-08-02' }], term), 'late');
  assert.equal(termOutcome({ total_due: 100, paid: 100 }, [], {}), 'on_time'); // no last day set
  assert.equal(termOutcome({ total_due: 100, paid: 70 }, [], term), 'partial');
  assert.equal(termOutcome({ total_due: 100, paid: 10 }, [], term), 'unpaid');
  assert.equal(termOutcome({ total_due: 0, paid: 0 }, [], term), null);
});

test('promises are kept, broken or not yet due', () => {
  const p = { created_at: '2026-11-01', promised_on: '2026-11-20', promised_amount: 50000 };
  assert.equal(promiseStatus(p, [{ amount: 50000, paid_on: '2026-11-22' }], { today }), 'kept'); // within 3 days' grace
  assert.equal(promiseStatus(p, [{ amount: 20000, paid_on: '2026-11-10' }], { today }), 'broken');
  assert.equal(promiseStatus(p, [{ amount: 50000, paid_on: '2026-10-01' }], { today }), 'broken'); // paid before it was made
  assert.equal(promiseStatus(p, [], { today: new Date('2026-11-21') }), 'pending');
  assert.equal(promiseStatus({ ...p, promised_amount: null }, [{ amount: 1, paid_on: '2026-11-05' }], { today }), 'kept');
  assert.equal(promiseStatus({ note: 'no date' }, [], { today }), null);
});

test('a family with a record of paying on time is Excellent even with a small balance', () => {
  // the case that started this: a minor balance from a family that always pays
  const c = creditScore({
    current: row({ paid: 85000, balance: 15000, pct_paid: 85 }),
    prior: { prior_on_time: 6 }, today,
  });
  assert.equal(c.band.key, 'excellent');
  assert.ok(c.score >= 90);
  assert.equal(actionAllowed('fee_drive', c), false);
  assert.equal(actionAllowed('withhold_privileges', c), false);
  assert.equal(actionAllowed('final_notice', c), false);
  assert.equal(actionAllowed('reminder', c), true);
  assert.match(c.severeBlockedBecause.join(' '), /Excellent/);
  assert.match(c.severeBlockedBecause.join(' '), /minor balance/);
  assert.match(guidance(c, 15000), /never withhold/);
});

test('a new family gets the benefit of the doubt', () => {
  const c = creditScore({ current: row({ paid: 60000, balance: 40000, pct_paid: 60 }), today });
  assert.equal(c.parts.find((p) => p.key === 'history').points, 28);
  assert.equal(c.score, 84);
  assert.equal(c.band.key, 'good'); // Excellent is earned with a record
  assert.equal(c.capped, true);
  assert.equal(c.severeAllowed, false);
});

test('serious and persistent default: Poor, a big balance and a pattern', () => {
  const c = creditScore({
    current: row({ total_due: 160000, brought_forward: 60000, paid: 10000, balance: 150000, pct_paid: 6.25, outstanding_left: 50000 }),
    promises: [{ created_at: '2026-10-01', promised_on: '2026-10-15', promised_amount: 50000 }],
    payments: [{ amount: 10000, paid_on: '2026-09-20' }],
    prior: { prior_defaulted: 2, prior_late: 1 }, today,
  });
  assert.equal(c.band.key, 'poor');
  assert.equal(c.severeAllowed, true);
  assert.deepEqual(c.persistent, ["last term's fees still unpaid", '1 broken promise', 'an earlier term not paid in full']);
  assert.equal(actionAllowed('fee_drive', c), true);
  assert.equal(actionAllowed('final_notice', c), true);
});

test('a poor score alone is not enough for a fee drive when the balance is small', () => {
  const c = creditScore({
    current: row({ total_due: 100000, paid: 80000, balance: 20000, pct_paid: 80 }),
    prior: { prior_defaulted: 4 }, today,
  });
  // history 0, term 16, promises 15, debt 25 = 56 -> fair; push it down with a broken promise
  const d = creditScore({
    current: row({ total_due: 100000, paid: 80000, balance: 20000, pct_paid: 80, outstanding_left: 60000 }),
    prior: { prior_defaulted: 4 }, today,
  });
  assert.equal(c.band.key, 'fair');
  assert.equal(d.band.key, 'poor');
  assert.equal(d.severeAllowed, false);
  assert.match(d.severeBlockedBecause.join(' '), /20%/);
});

test('scoreAll uses earlier terms only', () => {
  const terms = [
    { id: 't3', session: '2026/2027', name: '1st Term', ends_on: '2026-12-10' },
    { id: 't1', session: '2025/2026', name: '3rd Term', ends_on: '2026-07-20' },
    { id: 't2', session: '2026/2027', name: '2nd Term' },
  ];
  assert.deepEqual(sortTerms(terms).map((t) => t.id), ['t1', 't3', 't2']);
  const out = scoreAll({
    terms, termId: 't3', today,
    currentRows: [row({ family_id: 'f', term_id: 't3', paid: 100000, balance: 0, pct_paid: 100 })],
    statusRows: [
      { family_id: 'f', term_id: 't1', total_due: 90000, paid: 90000 },
      { family_id: 'f', term_id: 't2', total_due: 90000, paid: 0 }, // later term: ignored
      { family_id: 'f', term_id: 't3', total_due: 100000, paid: 100000 },
    ],
    payments: [{ family_id: 'f', term_id: 't1', amount: 90000, paid_on: '2026-08-01' }],
  });
  assert.deepEqual(out.f.history, { on_time: 0, late: 1, partial: 0, unpaid: 0 });
  assert.equal(out.f.parts[0].points, 28);
});
