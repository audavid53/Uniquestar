// Parent credit score: a fair picture of how a family pays, looked at BEFORE any action is taken,
// and a reason for families to pay early.
//
// Measures such as withholding privileges or a fee drive are for serious and persistent fee
// defaults only, never for a small balance or a one-off delay from a family that has always paid.
//
// The score counts from the credit start term (1st Term 2026/2027, which ended on 3 December 2026).
// Each term is judged by WHEN its fees were paid in full:
//
//   before resumption        1.00   (+5 bonus points)
//   before the first test    0.85
//   before the exams         0.70
//   after the exams          0.55   (still by the last day of term)
//   after the term ended     0.40
//   not paid in full         0.30 x the share that was paid
//
// The score (0-100) is made of these parts, each shown to staff with the reason behind it:
//
//   Payment history   40  earlier terms since the start term, by when they were paid
//   This term         20  paid in full: by when; otherwise how much is paid and the best stage
//                         still within reach (paying early raises it straight away)
//   Promises          15  promised payments (from follow-up notes) kept or broken
//   Last term's debt  25  how much of last term's outstanding is still unpaid
//   Early bonus      +10  5 points for each term paid in full before resumption (at most 10)
//
//   80+ Excellent · 65-79 Good · 45-64 Fair · below 45 Poor  (capped at 100)
//   Excellent needs at least two terms on record (the term being collected counts once paid).
//
// Withholding privileges or a fee drive is within policy only for a Poor score AND a serious balance
// (a quarter or more of what is due) AND a pattern: at least two of last term's debt still unpaid,
// a broken promise, below 60% after resumption, two or more earlier terms not paid in full.
// Anything else needs a super admin's written reason.

export const WEIGHTS = { history: 40, term: 20, promises: 15, debt: 25 };
export const BONUS_PER_TERM = 5;
export const BONUS_MAX = 10;
export const BANDS = [
  { key: 'excellent', min: 80, label: 'Excellent', tone: 'ok' },
  { key: 'good', min: 65, label: 'Good', tone: 'ok' },
  { key: 'fair', min: 45, label: 'Fair', tone: 'warn' },
  { key: 'poor', min: 0, label: 'Poor', tone: 'bad' },
];

/** Milestones of a term, in order, and the column holding each date. */
export const MILESTONES = [
  { stage: 'before_resumption', date: 'starts_on', name: 'resumption' },
  { stage: 'before_test', date: 'test_on', name: 'the first test' },
  { stage: 'before_exam', date: 'exam_on', name: 'the exams' },
  { stage: 'after_exam', date: 'ends_on', name: 'the last day of term' },
];
export const STAGES = {
  before_resumption: { label: 'paid in full before resumption', short: 'Before resumption', value: 1 },
  before_test: { label: 'paid in full before the first test', short: 'Before the first test', value: 0.85 },
  before_exam: { label: 'paid in full before the exams', short: 'Before the exams', value: 0.7 },
  after_exam: { label: 'paid in full after the exams', short: 'After the exams', value: 0.55 },
  after_resumption: { label: 'paid in full after resumption', short: 'After resumption', value: 0.65 },
  cleared: { label: 'paid in full (date not known)', short: 'Paid in full, date not known', value: 0.7 },
  late: { label: 'paid in full after the term ended', short: 'After the term ended', value: 0.4 },
  not_cleared: { label: 'not paid in full', short: 'Not paid in full', value: 0.3 },
};
/** What the bursar can record for a term whose payments are not in the app. */
export const RECORD_STAGES = ['before_resumption', 'before_test', 'before_exam', 'after_exam', 'late', 'not_cleared'];
export const NEUTRAL_HISTORY = 0.7; // no earlier term on record: the benefit of the doubt
export const PROMISE_GRACE_DAYS = 3;
export const SERIOUS_BALANCE_PCT = 25;
export const MIN_TERMS_FOR_EXCELLENT = 2;
export const RESUME_PCT = 60;

export const ACTIONS = {
  reminder: { label: 'Friendly reminder', severe: false, minBand: null },
  call: { label: 'Phone call / meeting with the bursar', severe: false, minBand: null },
  payment_plan: { label: 'Agree a payment plan', severe: false, minBand: null },
  final_notice: { label: 'Final notice', severe: false, minBand: 'fair' },
  withhold_privileges: { label: 'Withhold privileges', severe: true },
  fee_drive: { label: 'Fee drive (child sent home)', severe: true },
};

const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const day = (d) => { const x = new Date(typeof d === 'string' ? `${d.slice(0, 10)}T00:00:00` : d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = day(d); x.setDate(x.getDate() + n); return x; };
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const TERM_ORDER = ['1st Term', '2nd Term', '3rd Term'];

/** Terms oldest first. */
export function sortTerms(terms) {
  return [...terms].sort((a, b) => String(a.session).localeCompare(String(b.session)) || TERM_ORDER.indexOf(a.name) - TERM_ORDER.indexOf(b.name));
}

export function bandOf(score) {
  return BANDS.find((b) => score >= b.min) || BANDS[BANDS.length - 1];
}
const bandRank = (key) => BANDS.length - 1 - BANDS.findIndex((b) => b.key === key); // poor 0 .. excellent 3

/** The stage a payment in full on this day reaches. Milestones without a date are skipped. */
export function stageOn(term = {}, on) {
  const d = day(on);
  for (const m of MILESTONES) {
    const when = term[m.date];
    if (!when) continue;
    if (m.stage === 'after_exam' ? d <= day(when) : d < day(when)) return m.stage;
  }
  if (term.ends_on) return 'late';
  return term.starts_on ? 'after_resumption' : 'cleared';
}

/** The next milestone not yet passed on this day: { name, date } or null. */
export function nextMilestone(term = {}, today = new Date()) {
  const d = day(today);
  for (const m of MILESTONES) {
    const when = term[m.date];
    if (when && d < day(when)) return { ...m, on: when };
  }
  return null;
}

/** The day the running total of payments reached what was due, or null. */
export function clearedOn(due, payments = []) {
  let run = 0;
  for (const p of [...payments].sort((a, b) => day(a.paid_on) - day(b.paid_on))) {
    run += num(p.amount);
    if (run >= num(due)) return p.paid_on;
  }
  return null;
}

/**
 * How a finished term was paid: { stage, value, share }.
 * @param bill     fee_status row for that term (total_due, paid)
 * @param payments school-fee payments for that term [{ amount, paid_on }]
 */
export function termOutcome(bill, payments = [], term = {}) {
  const due = num(bill.total_due);
  if (due <= 0) return null;
  const paid = num(bill.paid);
  if (paid >= due) {
    const on = clearedOn(due, payments);
    const stage = on ? stageOn(term, on) : 'cleared';
    return { stage, value: STAGES[stage].value, share: 1 };
  }
  const share = clamp01(paid / due);
  return { stage: 'not_cleared', value: STAGES.not_cleared.value * share, share };
}

/**
 * The term being collected: { stage, value, cleared, reason }.
 * Paid in full: judged by when. Otherwise: the best stage still within reach, times how much is paid
 * (30% for nothing paid, up to 100%), so every early payment shows in the score at once.
 */
export function currentTermValue(row, payments = [], term = {}, today = new Date()) {
  const due = num(row?.total_due);
  if (!row || due <= 0) return { stage: null, value: 1, cleared: true, reason: 'Nothing to pay this term' };
  const paid = num(row.paid);
  if (paid >= due) {
    const on = clearedOn(due, payments);
    const stage = on ? stageOn(term, on) : 'cleared';
    return { stage, value: STAGES[stage].value, cleared: true, reason: STAGES[stage].label[0].toUpperCase() + STAGES[stage].label.slice(1) };
  }
  const share = clamp01(paid / due);
  const reach = stageOn(term, today);
  const cap = reach === 'late' ? STAGES.not_cleared.value : STAGES[reach].value;
  const next = nextMilestone(term, today);
  const when = next ? ` — paying in full before ${next.name} (${shortDate(next.on)}) scores ${next.stage === 'before_resumption' ? 'highest, with bonus points' : 'higher'}` : '';
  return { stage: null, value: cap * (0.3 + 0.7 * share), cleared: false, reason: `${Math.round(100 * share)}% paid so far${when}` };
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
 * @param term     that term, with its dates (starts_on, test_on, exam_on, ends_on)
 * @param past     [{ term, outcome: { stage, value, share }, source }] for earlier terms since the start term
 * @param promises fee_followups rows with promised_on
 * @param payments every school-fee payment of the family [{ term_id, amount, paid_on }]
 */
export function creditScore({ current = null, term = {}, past = [], promises = [], payments = [], today = new Date() }) {
  const parts = [];
  const history = past.filter((p) => p.outcome);

  // ---- payment history
  const historyRate = history.length ? history.reduce((a, p) => a + p.outcome.value, 0) / history.length : NEUTRAL_HISTORY;
  parts.push({
    key: 'history', label: 'Payment history', max: WEIGHTS.history, points: round(WEIGHTS.history * historyRate),
    reason: history.length
      ? history.map((p) => `${termLabel(p.term)}: ${STAGES[p.outcome.stage].label}${p.outcome.stage === 'not_cleared' ? ` (${Math.round(100 * p.outcome.share)}% paid)` : ''}`).join('; ')
      : 'No earlier term on record yet — benefit of the doubt',
  });

  // ---- this term
  const now = currentTermValue(current, payments.filter((p) => !current || p.term_id === undefined || p.term_id === current.term_id), term, today);
  parts.push({ key: 'term', label: 'This term', max: WEIGHTS.term, points: round(WEIGHTS.term * now.value), reason: current ? now.reason : 'No bill this term' });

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
  const share = left / (current ? Math.max(num(current.fees_after_discount), 1) : 1);
  const debtPts = left <= 0 ? 25 : share <= 0.1 ? 18 : share <= 0.25 ? 12 : share <= 0.5 ? 6 : 0;
  parts.push({
    key: 'debt', label: "Last term's debt", max: WEIGHTS.debt, points: debtPts,
    reason: left <= 0 ? (current && num(current.brought_forward) > 0 ? 'Cleared' : 'None') : `${fmt(left)} still unpaid`,
  });

  // ---- early payment bonus
  const early = [...history.filter((p) => p.outcome.stage === 'before_resumption').map((p) => termLabel(p.term)),
    ...(now.stage === 'before_resumption' ? ['this term'] : [])];
  const bonus = Math.min(BONUS_MAX, early.length * BONUS_PER_TERM);
  parts.push({
    key: 'bonus', label: 'Early payment bonus', max: BONUS_MAX, points: bonus, bonus: true,
    reason: early.length ? `Paid in full before resumption: ${early.join(', ')}` : `${BONUS_PER_TERM} points for each term paid in full before resumption`,
  });

  const score = Math.min(100, Math.round(parts.reduce((a, p) => a + p.points, 0)));
  // "Excellent" (a trusted payer) is earned: it needs at least two terms on record
  const termsOnRecord = history.length + (current && now.cleared && num(current.total_due) > 0 ? 1 : 0);
  let band = bandOf(score);
  const capped = band.key === 'excellent' && termsOnRecord < MIN_TERMS_FOR_EXCELLENT;
  if (capped) band = BANDS.find((b) => b.key === 'good');

  // ---- is a serious measure within policy?
  const owed = current ? num(current.total_due) : 0;
  const balPct = owed > 0 ? (100 * Math.max(0, num(balance))) / owed : 0;
  const resumed = term.starts_on && day(today) >= day(term.starts_on);
  const unpaidTerms = history.filter((p) => p.outcome.stage === 'not_cleared').length;
  const persistent = [];
  if (left > 0) persistent.push("last term's fees still unpaid");
  if (broken) persistent.push(`${broken} broken promise${broken === 1 ? '' : 's'}`);
  if (current && resumed && num(current.pct_paid) < RESUME_PCT) persistent.push(`below ${RESUME_PCT}% after resumption`);
  if (unpaidTerms >= 2) persistent.push(`${unpaidTerms} earlier terms not paid in full`);
  const why = [];
  if (band.key !== 'poor') why.push(`the score is ${band.label} (${score}); serious measures are only for a Poor score`);
  if (balPct < SERIOUS_BALANCE_PCT) why.push(`the balance is ${Math.round(balPct)}% of the fees — below ${SERIOUS_BALANCE_PCT}%, a minor balance`);
  if (persistent.length < 2) {
    why.push(persistent.length
      ? `only one sign of default (${persistent[0]}) — a pattern needs two`
      : 'there is no pattern of default (unpaid debt from last term, broken promise, below 60% after resumption, repeated unpaid terms)');
  }
  const severeAllowed = why.length === 0;

  return {
    score, band, capped, parts, severeAllowed, severeBlockedBecause: why, persistent,
    balancePct: Math.round(balPct), promises: judged, history, termsOnRecord, thisTerm: now, bonus,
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
 * The dates of a term as the score uses them: for the term being collected, the resumption date in
 * Finance settings wins over the term's own.
 */
export function termWithDates(term, settings = {}, feesTermId = null) {
  if (!term) return {};
  if (term.id === feesTermId && settings?.resumption_date) return { ...term, starts_on: settings.resumption_date };
  return term;
}

/**
 * Everything the score needs, for every family, from the raw rows.
 * @param statusRows  fee_status rows for all terms
 * @param payments    school-fee payments for all terms
 * @param followups   fee_followups rows
 * @param records     family_term_records rows: how a family paid a term whose payments are not in the app
 * @param terms       all terms
 * @param termId      the term being collected
 * @param currentRows fee_followup_status rows for termId
 * @param settings    school_settings (resumption_date, credit_start_term_id)
 */
export function scoreAll({ statusRows = [], payments = [], followups = [], records = [], terms = [], termId, currentRows = [], settings = {}, today = new Date() }) {
  const ordered = sortTerms(terms).map((t) => termWithDates(t, settings, termId));
  const idx = Object.fromEntries(ordered.map((t, i) => [t.id, i]));
  const now = idx[termId] ?? ordered.length;
  const start = settings?.credit_start_term_id && idx[settings.credit_start_term_id] !== undefined ? idx[settings.credit_start_term_id] : 0;
  const pastTerms = ordered.slice(start, now);
  const by = (rows, key) => { const m = {}; for (const r of rows) (m[r[key]] ||= []).push(r); return m; };
  const payBy = by(payments, 'family_id');
  const statusBy = by(statusRows, 'family_id');
  const promiseBy = by(followups.filter((f) => f.promised_on), 'family_id');
  const recordBy = by(records, 'family_id');
  const out = {};
  for (const row of currentRows) {
    const fid = row.family_id;
    const mine = payBy[fid] || [];
    const bills = Object.fromEntries((statusBy[fid] || []).map((s) => [s.term_id, s]));
    const recs = Object.fromEntries((recordBy[fid] || []).map((r) => [r.term_id, r]));
    const past = pastTerms.map((t, i) => {
      const isPrevious = i === pastTerms.length - 1 && idx[t.id] === now - 1;
      const owedAfter = num(row.brought_forward);
      const inferredShare = clamp01(1 - owedAfter / Math.max(num(row.fees_after_discount), 1));
      const rec = recs[t.id];
      if (rec) {
        const share = rec.stage === 'not_cleared' ? (isPrevious ? inferredShare : 0) : 1;
        return { term: t, source: 'record', record: rec, outcome: { stage: rec.stage, value: rec.stage === 'not_cleared' ? STAGES.not_cleared.value * share : STAGES[rec.stage].value, share } };
      }
      if (bills[t.id]) return { term: t, source: 'app', outcome: termOutcome(bills[t.id], mine.filter((p) => p.term_id === t.id), t) };
      if (isPrevious) {
        // payments for this term are not in the app: what was still owed from it says how it went
        return { term: t, source: 'inferred', outcome: owedAfter > 0
          ? { stage: 'not_cleared', value: STAGES.not_cleared.value * inferredShare, share: inferredShare }
          : { stage: 'cleared', value: STAGES.cleared.value, share: 1 } };
      }
      return { term: t, source: 'none', outcome: null };
    });
    out[fid] = creditScore({
      current: row, term: ordered[now] || {}, past, promises: promiseBy[fid] || [],
      payments: mine.map((p) => ({ ...p })), today,
    });
  }
  return out;
}

export const termLabel = (t) => (t ? `${t.name} ${t.session}` : '');
const round = (n) => Math.round(n * 10) / 10;
const fmt = (n) => '₦' + Math.round(n).toLocaleString('en-NG');
const shortDate = (d) => day(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
