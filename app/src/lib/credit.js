// Parent credit score: a fair picture of how a family pays, looked at BEFORE any action is taken.
//
// Measures such as withholding privileges or a fee drive are for serious and persistent fee
// defaults only, never for a small balance or a one-off delay from a family that has always paid.
// The score (0-100) is made of four parts, each shown to staff with the reason behind it:
//
//   Payment history   40  past terms: paid in full on time, paid late, part-paid or mostly unpaid
//                         (terms in the app, plus the record the bursar enters from before the app)
//   This term         20  how much of this term's fees is paid so far
//   Promises          15  promised payments (from follow-up notes) kept or broken
//   Last term's debt  25  how much of last term's outstanding is still unpaid
//
//   80+ Excellent · 65-79 Good · 45-64 Fair · below 45 Poor
//   (Excellent needs at least two terms on record; until then a high score shows as Good.)
//
// Withholding privileges or a fee drive is within policy only for a Poor score AND a serious balance
// (a quarter or more of what is due) AND a persistent pattern (last term's debt still unpaid, a broken
// promise, or a past term left unpaid). Anything else needs a super admin's written reason.

export const WEIGHTS = { history: 40, term: 20, promises: 15, debt: 25 };
export const BANDS = [
  { key: 'excellent', min: 80, label: 'Excellent', tone: 'ok' },
  { key: 'good', min: 65, label: 'Good', tone: 'ok' },
  { key: 'fair', min: 45, label: 'Fair', tone: 'warn' },
  { key: 'poor', min: 0, label: 'Poor', tone: 'bad' },
];
export const OUTCOMES = {
  on_time: { label: 'paid in full on time', value: 1 },
  late: { label: 'paid in full, late', value: 0.7 },
  partial: { label: 'part-paid (60% or more)', value: 0.3 },
  unpaid: { label: 'mostly unpaid', value: 0 },
};
export const NEUTRAL_HISTORY = 0.7; // no record yet: the benefit of the doubt
export const PROMISE_GRACE_DAYS = 3;
export const SERIOUS_BALANCE_PCT = 25;
export const MIN_TERMS_FOR_EXCELLENT = 2;

export const ACTIONS = {
  reminder: { label: 'Friendly reminder', severe: false, minBand: null },
  call: { label: 'Phone call / meeting with the bursar', severe: false, minBand: null },
  payment_plan: { label: 'Agree a payment plan', severe: false, minBand: null },
  final_notice: { label: 'Final notice', severe: false, minBand: 'fair' },
  withhold_privileges: { label: 'Withhold privileges', severe: true },
  fee_drive: { label: 'Fee drive (child sent home)', severe: true },
};

const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const day = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = day(d); x.setDate(x.getDate() + n); return x; };
const TERM_ORDER = ['1st Term', '2nd Term', '3rd Term'];

/** Terms oldest first. */
export function sortTerms(terms) {
  return [...terms].sort((a, b) => String(a.session).localeCompare(String(b.session)) || TERM_ORDER.indexOf(a.name) - TERM_ORDER.indexOf(b.name));
}

export function bandOf(score) {
  return BANDS.find((b) => score >= b.min) || BANDS[BANDS.length - 1];
}
const bandRank = (key) => BANDS.length - 1 - BANDS.findIndex((b) => b.key === key); // poor 0 .. excellent 3

/**
 * How a finished term was paid.
 * @param bill     fee_status row for that term (total_due, paid)
 * @param payments school-fee payments for that term [{ amount, paid_on }]
 * @param term     { ends_on } - the last day; without it, paying in full counts as on time
 */
export function termOutcome(bill, payments = [], term = {}) {
  const due = num(bill.total_due);
  if (due <= 0) return null;
  const paid = num(bill.paid);
  if (paid >= due) {
    if (!term.ends_on) return 'on_time';
    // the day the running total reached what was due
    let run = 0;
    let clearedOn = null;
    for (const p of [...payments].sort((a, b) => new Date(a.paid_on) - new Date(b.paid_on))) {
      run += num(p.amount);
      if (run >= due) { clearedOn = p.paid_on; break; }
    }
    return clearedOn && day(clearedOn) > day(term.ends_on) ? 'late' : 'on_time';
  }
  return (100 * paid) / due >= 60 ? 'partial' : 'unpaid';
}

/**
 * Was a promise kept? Payments from the day it was made until the promised day (plus a few days'
 * grace) must add up to the amount promised (any payment, when no amount was given). Paying
 * everything owed also keeps it.
 */
export function promiseStatus(promise, payments = [], { today = new Date(), balance = null } = {}) {
  if (!promise.promised_on) return null;
  const from = day(promise.created_at || promise.promised_on);
  const until = addDays(promise.promised_on, PROMISE_GRACE_DAYS);
  const paid = payments.filter((p) => day(p.paid_on) >= from && day(p.paid_on) <= until).reduce((a, p) => a + num(p.amount), 0);
  const need = num(promise.promised_amount);
  if ((need > 0 ? paid >= need : paid > 0) || (balance !== null && num(balance) <= 0 && paid > 0)) return 'kept';
  return day(today) > until ? 'broken' : 'pending';
}

/**
 * @param current  fee_followup_status row for the term being collected
 * @param past     [{ term, bill, payments }] for earlier terms with a bill
 * @param promises fee_followups rows with promised_on, newest or oldest first
 * @param payments every school-fee payment of the family [{ amount, paid_on }]
 * @param prior    family_credit row: the record from before the app
 */
export function creditScore({ current = null, past = [], promises = [], payments = [], prior = null, today = new Date() }) {
  const parts = [];

  // ---- payment history
  const outcomes = past.map((p) => termOutcome(p.bill, p.payments, p.term)).filter(Boolean);
  const counts = { on_time: 0, late: 0, partial: 0, unpaid: 0 };
  for (const o of outcomes) counts[o] += 1;
  const before = { on_time: num(prior?.prior_on_time), late: num(prior?.prior_late), partial: 0, unpaid: num(prior?.prior_defaulted) };
  const all = Object.fromEntries(Object.keys(counts).map((k) => [k, counts[k] + before[k]]));
  const termsKnown = Object.values(all).reduce((a, n) => a + n, 0);
  const historyRate = termsKnown
    ? Object.entries(all).reduce((a, [k, n]) => a + n * OUTCOMES[k].value, 0) / termsKnown
    : NEUTRAL_HISTORY;
  parts.push({
    key: 'history', label: 'Payment history', max: WEIGHTS.history, points: round(WEIGHTS.history * historyRate),
    reason: termsKnown
      ? Object.entries(all).filter(([, n]) => n).map(([k, n]) => `${n} term${n === 1 ? '' : 's'} ${OUTCOMES[k].label}`).join(', ')
      : 'No record yet — benefit of the doubt',
  });

  // ---- this term
  const pct = current ? num(current.pct_paid) : 0;
  const termPts = !current || num(current.total_due) <= 0 || pct >= 100 ? 20 : pct >= 60 ? 16 : pct >= 30 ? 10 : pct > 0 ? 6 : 2;
  parts.push({
    key: 'term', label: 'This term', max: WEIGHTS.term, points: termPts,
    reason: !current ? 'No bill this term' : pct >= 100 ? 'Paid in full' : `${Math.round(pct)}% paid so far`,
  });

  // ---- promises
  const balance = current ? num(current.balance) : null;
  const judged = promises.map((p) => ({ ...p, status: promiseStatus(p, payments, { today, balance }) })).filter((p) => p.status);
  const kept = judged.filter((p) => p.status === 'kept').length;
  const broken = judged.filter((p) => p.status === 'broken').length;
  const pending = judged.filter((p) => p.status === 'pending').length;
  const decided = kept + broken;
  parts.push({
    key: 'promises', label: 'Promises', max: WEIGHTS.promises, points: decided ? round((WEIGHTS.promises * kept) / decided) : WEIGHTS.promises,
    reason: decided || pending
      ? [kept && `${kept} kept`, broken && `${broken} broken`, pending && `${pending} not yet due`].filter(Boolean).join(', ')
      : 'No promises needed',
  });

  // ---- last term's debt still unpaid
  const left = current ? num(current.outstanding_left) : 0;
  const base = current ? Math.max(num(current.fees_after_discount), 1) : 1;
  const share = left / base;
  const debtPts = left <= 0 ? 25 : share <= 0.1 ? 18 : share <= 0.25 ? 12 : share <= 0.5 ? 6 : 0;
  parts.push({
    key: 'debt', label: "Last term's debt", max: WEIGHTS.debt, points: debtPts,
    reason: left <= 0 ? (current && num(current.brought_forward) > 0 ? 'Cleared' : 'None') : `${fmt(left)} still unpaid`,
  });

  const score = Math.round(parts.reduce((a, p) => a + p.points, 0));
  // "Excellent" (a trusted payer) is earned: it needs at least two terms on record
  let band = bandOf(score);
  const capped = band.key === 'excellent' && termsKnown < MIN_TERMS_FOR_EXCELLENT;
  if (capped) band = BANDS.find((b) => b.key === 'good');

  // ---- is a serious measure within policy?
  const owed = current ? num(current.total_due) : 0;
  const balPct = owed > 0 ? (100 * Math.max(0, num(balance))) / owed : 0;
  const persistent = [];
  if (left > 0) persistent.push("last term's fees still unpaid");
  if (broken) persistent.push(`${broken} broken promise${broken === 1 ? '' : 's'}`);
  if (all.unpaid + all.partial) persistent.push('an earlier term not paid in full');
  const why = [];
  if (band.key !== 'poor') why.push(`the score is ${band.label} (${score}); serious measures are only for a Poor score`);
  if (balPct < SERIOUS_BALANCE_PCT) why.push(`the balance is ${Math.round(balPct)}% of the fees — below ${SERIOUS_BALANCE_PCT}%, a minor balance`);
  if (!persistent.length) why.push('there is no pattern of default (no unpaid debt from last term, broken promise or unpaid past term)');
  const severeAllowed = why.length === 0;

  return {
    score, band, capped, parts, severeAllowed, severeBlockedBecause: why, persistent,
    balancePct: Math.round(balPct), promises: judged, history: all, termsKnown,
  };
}

/** Is this action within policy for this family? */
export function actionAllowed(action, credit) {
  const a = ACTIONS[action];
  if (!a) return false;
  if (a.severe) return credit.severeAllowed;
  if (a.minBand) return bandRank(credit.band.key) <= bandRank(a.minBand);
  return true;
}

/** What staff should do, in plain words, for this score. */
export function guidance(credit, balance) {
  if (num(balance) <= 0) return 'Nothing owed. Thank the family.';
  switch (credit.band.key) {
    case 'excellent': return 'A trusted payer. A friendly reminder only — never withhold privileges or send the child home. Offer a payment plan if they ask.';
    case 'good': return 'A good payer. Remind kindly and agree a date or a payment plan. No serious measures.';
    case 'fair': return 'Talk to the parent first (call or meeting), agree a payment plan, then a final notice if it is not kept.';
    default: return credit.severeAllowed
      ? 'Serious and persistent default. After a call and a final notice, withholding privileges or a fee drive may be considered.'
      : 'A poor score, but serious measures are not justified yet: ' + credit.severeBlockedBecause.join('; ') + '.';
  }
}

/**
 * Everything the score needs, for every family, from the raw rows.
 * @param statusRows fee_status rows for all terms
 * @param payments   school-fee payments for all terms
 * @param followups  fee_followups rows
 * @param priors     family_credit rows
 * @param terms      all terms
 * @param termId     the term being collected
 * @param currentRows fee_followup_status rows for termId
 */
export function scoreAll({ statusRows = [], payments = [], followups = [], priors = [], terms = [], termId, currentRows = [], today = new Date() }) {
  const ordered = sortTerms(terms);
  const idx = Object.fromEntries(ordered.map((t, i) => [t.id, i]));
  const now = idx[termId] ?? ordered.length;
  const by = (rows, key) => { const m = {}; for (const r of rows) (m[r[key]] ||= []).push(r); return m; };
  const payBy = by(payments, 'family_id');
  const statusBy = by(statusRows, 'family_id');
  const promiseBy = by(followups.filter((f) => f.promised_on), 'family_id');
  const priorBy = Object.fromEntries(priors.map((p) => [p.family_id, p]));
  const out = {};
  for (const row of currentRows) {
    const fid = row.family_id;
    const mine = payBy[fid] || [];
    const past = (statusBy[fid] || [])
      .filter((s) => (idx[s.term_id] ?? Infinity) < now)
      .map((s) => ({ bill: s, term: ordered[idx[s.term_id]], payments: mine.filter((p) => p.term_id === s.term_id) }));
    out[fid] = creditScore({ current: row, past, promises: promiseBy[fid] || [], payments: mine, prior: priorBy[fid], today });
  }
  return out;
}

const round = (n) => Math.round(n * 10) / 10;
const fmt = (n) => '₦' + Math.round(n).toLocaleString('en-NG');
