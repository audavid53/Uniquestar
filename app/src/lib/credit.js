// Parent credit score: a fair picture of how a family pays, looked at BEFORE any action is taken,
// and a reason for families to pay early.
//
// Measures such as withholding privileges or a fee drive are for serious and persistent fee
// defaults only, never for a small balance or a one-off delay from a family that has always paid.
//
// The fee policy: at least 60% of the fees before resumption, and the balance by the end of the
// first month (a month after resumption, or the "Clear balance by" date in Finance settings when it
// is later than resumption).
//
// The score counts from the credit start term (1st Term 2026/2027, which ended on 3 December 2026).
// Each term is judged by WHEN its fees were paid in full, against the policy:
//
//   before resumption                                  1.00   (+5 bonus points)
//   on policy: 60% before resumption, rest in month 1  0.85
//   in full by the end of month 1, but under 60% at
//     resumption (the first part of the policy missed) 0.70
//   after the first month, before the exams            0.55   (outside the policy)
//   after the exams, by the last day of term           0.45
//   after the term ended                               0.35
//   not paid in full                                   0.30 x the share that was paid
//
// The score (0-100) depends only on WHEN fees are paid, against the term's dates. Each part is shown
// to staff with the reason behind it:
//
//   Payment history   50  earlier terms since the start term, by when they were paid in full
//   This term         50  paid in full: by when. Not yet: before resumption nobody is late (70%, rising
//                         with each payment); after resumption the best stage still within reach,
//                         times how much is paid, so paying early raises it straight away
//   Early bonus      +10  5 points for each term paid in full before resumption (at most 10)
//
// Promises to pay are kept as follow-up notes for the office; they do not change the score.
//
//   80+ Excellent · 65-79 Good · 45-64 Fair · below 45 Poor  (capped at 100)
//   Excellent needs at least two terms on record (the term being collected counts once paid).
//
// Withholding privileges or a fee drive is within policy only for a Poor score AND a serious balance
// (a quarter or more of what is due) AND a pattern: at least two of last term's debt still unpaid,
// below 60% after resumption, the balance not paid by the end of the first month, two or more
// earlier terms not paid in full.
// Anything else needs a super admin's written reason.

export const WEIGHTS = { history: 50, term: 50 };
export const BONUS_PER_TERM = 5;
export const BONUS_MAX = 10;
export const BANDS = [
  { key: 'excellent', min: 80, label: 'Excellent', tone: 'ok' },
  { key: 'good', min: 65, label: 'Good', tone: 'ok' },
  { key: 'fair', min: 45, label: 'Fair', tone: 'warn' },
  { key: 'poor', min: 0, label: 'Poor', tone: 'bad' },
];

/**
 * Milestones of a term, in order, and the column holding each date. balance_due_on is the end of the
 * first month (see balanceDueOn); a payment in full on that day still counts.
 */
export const MILESTONES = [
  { stage: 'before_resumption', date: 'starts_on', name: 'resumption' },
  { stage: 'on_policy', date: 'balance_due_on', name: 'the end of the first month', inclusive: true },
  { stage: 'before_exam', date: 'exam_on', name: 'the exams' },
  { stage: 'after_exam', date: 'ends_on', name: 'the last day of term', inclusive: true },
];
export const STAGES = {
  before_resumption: { label: 'paid in full before resumption', short: 'Before resumption', value: 1 },
  on_policy: { label: 'paid on policy (60% before resumption, the rest within the first month)', short: 'On policy (60% before resumption, rest in month 1)', value: 0.85 },
  by_first_month: { label: 'paid in full within the first month, but less than 60% before resumption', short: 'Within month 1, under 60% at resumption', value: 0.7 },
  before_exam: { label: 'paid in full after the first month, before the exams', short: 'After month 1, before the exams', value: 0.55 },
  after_exam: { label: 'paid in full after the exams', short: 'After the exams', value: 0.45 },
  after_resumption: { label: 'paid in full after resumption', short: 'After resumption', value: 0.65 },
  cleared: { label: 'paid in full (date not known)', short: 'Paid in full, date not known', value: 0.7 },
  late: { label: 'paid in full after the term ended', short: 'After the term ended', value: 0.35 },
  not_cleared: { label: 'not paid in full', short: 'Not paid in full', value: 0.3 },
};
/** What the bursar can record for a term whose payments are not in the app. */
export const RECORD_STAGES = ['before_resumption', 'on_policy', 'by_first_month', 'before_exam', 'after_exam', 'late', 'not_cleared'];
export const NEUTRAL_HISTORY = 0.7; // no earlier term on record: the benefit of the doubt
/** Before resumption nobody is late: the term part starts here and rises with each payment. */
export const BEFORE_RESUMPTION_FLOOR = 0.7;
/** After resumption, a term not paid in full keeps this share of its stage, rising with each payment. */
export const AFTER_RESUMPTION_FLOOR = 0.5;
export const SERIOUS_BALANCE_PCT = 25;
export const MIN_TERMS_FOR_EXCELLENT = 2;
export const RESUME_PCT = 60;

/** The day a month after this one ("6 January" -> "6 February"; 31 January -> 28 February). */
export function monthAfter(d) {
  const x = day(d);
  const want = x.getMonth() + 1;
  x.setMonth(want);
  if (x.getMonth() !== (want % 12)) x.setDate(0); // a shorter month: its last day
  return iso(x);
}
/**
 * The end of the first month, when the balance is due: the term's own date if set, else the
 * "Clear balance by" date when it is later than resumption, else a month after resumption.
 */
export function balanceDueOn(term = {}, payoffDate = null) {
  if (term.balance_due_on) return term.balance_due_on;
  if (!term.starts_on) return null;
  if (payoffDate && day(payoffDate) > day(term.starts_on)) return String(payoffDate).slice(0, 10);
  return monthAfter(term.starts_on);
}
const withDue = (term = {}) => (term.balance_due_on || !term.starts_on ? term : { ...term, balance_due_on: balanceDueOn(term) });
/** The share of what was due that had been paid before resumption. */
export function shareBefore(due, payments = [], term = {}) {
  if (!term.starts_on || num(due) <= 0) return 0;
  const paid = payments.filter((p) => day(p.paid_on) < day(term.starts_on)).reduce((a, p) => a + num(p.amount), 0);
  return clamp01(paid / num(due));
}

export const ACTIONS = {
  reminder: { label: 'Friendly reminder', severe: false, minBand: null },
  call: { label: 'Phone call / meeting with the bursar', severe: false, minBand: null },
  payment_plan: { label: 'Agree a payment plan', severe: false, minBand: null },
  final_notice: { label: 'Final notice', severe: false, minBand: 'fair' },
  withhold_privileges: { label: 'Withhold privileges', severe: true },
  fee_drive: { label: 'Fee drive (child sent home)', severe: true },
};

const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
const day = (d) => { const x = new Date(typeof d === 'string' ? `${d.slice(0, 10)}T00:00:00` : d); x.setHours(0, 0, 0, 0); return x; };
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

/**
 * The stage a payment in full on this day reaches. Milestones without a date are skipped.
 * @param pctBefore the share of the fees (0-1) paid before resumption: within the first month,
 *                  60% or more is on policy, less is not
 */
export function stageOn(term = {}, on, pctBefore = 0) {
  const t = withDue(term);
  const d = day(on);
  for (const m of MILESTONES) {
    const when = t[m.date];
    if (!when) continue;
    if (m.inclusive ? d <= day(when) : d < day(when)) {
      return m.stage === 'on_policy' && pctBefore * 100 < RESUME_PCT - 1e-9 ? 'by_first_month' : m.stage;
    }
  }
  if (t.ends_on) return 'late';
  return t.starts_on ? 'after_resumption' : 'cleared';
}

/** The next milestone not yet passed on this day: { name, on } or null. */
export function nextMilestone(term = {}, today = new Date()) {
  const t = withDue(term);
  const d = day(today);
  for (const m of MILESTONES) {
    const when = t[m.date];
    if (when && (m.inclusive ? d <= day(when) : d < day(when))) return { ...m, on: when };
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
    const stage = on ? stageOn(term, on, shareBefore(due, payments, term)) : 'cleared';
    return { stage, value: STAGES[stage].value, share: 1 };
  }
  const share = clamp01(paid / due);
  return { stage: 'not_cleared', value: STAGES.not_cleared.value * share, share };
}

/**
 * The term being collected: { stage, value, cleared, reason }.
 * Paid in full: judged by when. Otherwise, before resumption: 70% rising to 100% with the share paid
 * (nobody is late yet). After resumption: the best stage still within reach, times 50% to 100% by the
 * share paid, so every payment shows in the score at once and paying late costs.
 */
export function currentTermValue(row, payments = [], term = {}, today = new Date()) {
  const due = num(row?.total_due);
  if (!row || due <= 0) return { stage: null, value: 1, cleared: true, reason: 'Nothing to pay this term' };
  const paid = num(row.paid);
  const before = shareBefore(due, payments, term);
  if (paid >= due) {
    const on = clearedOn(due, payments);
    const stage = on ? stageOn(term, on, before) : 'cleared';
    return { stage, value: STAGES[stage].value, cleared: true, reason: STAGES[stage].label[0].toUpperCase() + STAGES[stage].label.slice(1) };
  }
  const share = clamp01(paid / due);
  const beforeResumption = term.starts_on && day(today) < day(term.starts_on);
  // before resumption, what is paid by then counts towards the 60%
  const reach = stageOn(term, today, beforeResumption ? share : before);
  const next = nextMilestone(term, today);
  const when = !next ? ''
    : next.stage === 'before_resumption'
      ? ` — paying in full before resumption (${shortDate(next.on)}) scores highest, with bonus points; at least ${RESUME_PCT}% is the policy`
      : next.stage === 'on_policy'
        ? ` — the balance is due by ${shortDate(next.on)} (end of the first month)${before * 100 < RESUME_PCT ? `; under ${RESUME_PCT}% was paid before resumption` : ''}`
        : ` — the balance was due by the end of the first month; paying in full before ${next.name} (${shortDate(next.on)}) scores higher`;
  const value = reach === 'before_resumption'
    ? BEFORE_RESUMPTION_FLOOR + (1 - BEFORE_RESUMPTION_FLOOR) * share
    : (reach === 'late' ? STAGES.not_cleared.value : STAGES[reach].value) * (AFTER_RESUMPTION_FLOOR + (1 - AFTER_RESUMPTION_FLOOR) * share);
  return { stage: null, value, cleared: false, reason: `${Math.round(100 * share)}% paid so far${when}` };
}

/**
 * @param current  fee_followup_status row for the term being collected
 * @param term     that term, with its dates (starts_on, test_on, exam_on, ends_on)
 * @param past     [{ term, outcome: { stage, value, share }, source }] for earlier terms since the start term
 * @param payments every school-fee payment of the family [{ term_id, amount, paid_on }]
 */
export function creditScore({ current = null, term = {}, past = [], payments = [], today = new Date() }) {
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

  const balance = current ? num(current.balance) : null;
  const left = current ? num(current.outstanding_left) : 0;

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
  if (current && resumed && num(current.pct_paid) < RESUME_PCT) persistent.push(`below ${RESUME_PCT}% after resumption`);
  const dueBy = balanceDueOn(term);
  if (current && dueBy && day(today) > day(dueBy) && num(balance) > 0) persistent.push('balance not paid by the end of the first month');
  if (unpaidTerms >= 2) persistent.push(`${unpaidTerms} earlier terms not paid in full`);
  const why = [];
  if (band.key !== 'poor') why.push(`the score is ${band.label} (${score}); serious measures are only for a Poor score`);
  if (balPct < SERIOUS_BALANCE_PCT) why.push(`the balance is ${Math.round(balPct)}% of the fees — below ${SERIOUS_BALANCE_PCT}%, a minor balance`);
  if (persistent.length < 2) {
    why.push(persistent.length
      ? `only one sign of default (${persistent[0]}) — a pattern needs two`
      : 'there is no pattern of default (unpaid debt from last term, below 60% after resumption, balance not paid by the end of the first month, repeated unpaid terms)');
  }
  const severeAllowed = why.length === 0;

  return {
    score, band, capped, parts, severeAllowed, severeBlockedBecause: why, persistent,
    balancePct: Math.round(balPct), history, termsOnRecord, thisTerm: now, bonus,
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
  if (term.id !== feesTermId) return term;
  const t = settings?.resumption_date ? { ...term, starts_on: settings.resumption_date } : term;
  return t.starts_on ? { ...t, balance_due_on: balanceDueOn(t, settings?.payoff_date) } : t;
}

/**
 * Everything the score needs, for every family, from the raw rows.
 * @param statusRows  fee_status rows for all terms
 * @param payments    school-fee payments for all terms
 * @param records     family_term_records rows: how a family paid a term whose payments are not in the app
 * @param terms       all terms
 * @param termId      the term being collected
 * @param currentRows fee_followup_status rows for termId
 * @param settings    school_settings (resumption_date, credit_start_term_id)
 */
export function scoreAll({ statusRows = [], payments = [], records = [], terms = [], termId, currentRows = [], settings = {}, today = new Date() }) {
  const ordered = sortTerms(terms).map((t) => termWithDates(t, settings, termId));
  const idx = Object.fromEntries(ordered.map((t, i) => [t.id, i]));
  const now = idx[termId] ?? ordered.length;
  const start = settings?.credit_start_term_id && idx[settings.credit_start_term_id] !== undefined ? idx[settings.credit_start_term_id] : 0;
  const pastTerms = ordered.slice(start, now);
  const by = (rows, key) => { const m = {}; for (const r of rows) (m[r[key]] ||= []).push(r); return m; };
  const payBy = by(payments, 'family_id');
  const statusBy = by(statusRows, 'family_id');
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
      current: row, term: ordered[now] || {}, past,
      payments: mine.map((p) => ({ ...p })), today,
    });
  }
  return out;
}

export const termLabel = (t) => (t ? `${t.name} ${t.session}` : '');
const round = (n) => Math.round(n * 10) / 10;
const fmt = (n) => '₦' + Math.round(n).toLocaleString('en-NG');
const shortDate = (d) => day(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
