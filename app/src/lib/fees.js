// A family's fees for one term, the way the Fees Ledger and the fees breakdown show them.
//   scheduled fees (each child's class rate) + approved adjustment - discount = fees after discount
//   fees after discount + outstanding from last term = grand total
//   grand total - payments = balance due
// Payments clear last term's outstanding first.

export const RESUME_PCT = 60; // at least 60% of total fees before classes resume
export const COMBINED_BANDS = ['JSS 3', 'SS 3']; // pay 2nd and 3rd term together in 2nd term
const ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'];
export const TERM_WORDS = { '1st Term': 'First Term', '2nd Term': 'Second Term', '3rd Term': 'Third Term' };

const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const money = (v) => Math.round(num(v) * 100) / 100;

/**
 * @param children [{ name, className, band }] in child order
 * @param rates    { [band]: { total_fees, tuition } } for the term
 * @param bill     { fees_after_discount, discount, brought_forward }
 * @param paid     payments recorded for the term
 */
export function familyBill({ children = [], rates = {}, bill = {}, paid = 0 }) {
  const lines = children.map((c, i) => {
    const r = rates[c.band] || {};
    return {
      label: `${ORDINALS[i] || `${i + 1}th`} child`, name: c.name, className: c.className,
      tuition: r.tuition === null || r.tuition === undefined ? null : money(r.tuition),
      fee: r.total_fees === null || r.total_fees === undefined ? null : money(r.total_fees),
      combined: COMBINED_BANDS.includes(c.band),
    };
  });
  const scheduled = money(lines.reduce((a, l) => a + num(l.fee), 0));
  const feesAfterDiscount = money(bill.fees_after_discount);
  const discount = money(bill.discount);
  const outstanding = money(bill.brought_forward);
  const ratesKnown = lines.length > 0 && lines.every((l) => l.fee !== null);
  // a custom total in the ledger (e.g. a special arrangement) shows as an approved adjustment
  const adjustment = ratesKnown ? money(feesAfterDiscount + discount - scheduled) : 0;
  const grandTotal = money(feesAfterDiscount + outstanding);
  const p = money(paid);
  const balance = money(grandTotal - p);
  const outstandingLeft = Math.max(0, money(outstanding - p));
  return {
    lines, ratesKnown,
    scheduled: ratesKnown ? scheduled : money(feesAfterDiscount + discount),
    adjustment, discount, feesAfterDiscount, outstanding, grandTotal, paid: p, balance,
    outstandingLeft, currentLeft: Math.max(0, money(balance - outstandingLeft)),
    pct: grandTotal > 0 ? Math.round((1000 * p) / grandTotal) / 10 : 100,
    combined: lines.some((l) => l.combined),
  };
}

/**
 * The fee schedule's discount for the number of children at the school (as in the Fees Ledger):
 *   3 children: ₦10,000 a term · 4 children: half the 4th child's tuition · 5 children: the 5th child's tuition.
 * @param lines familyBill().lines, in child order
 */
export const THREE_CHILD_DISCOUNT = 10000;
export function scheduleDiscount(lines) {
  const n = lines.length;
  const tuition = (i) => num(lines[i]?.tuition);
  let amount = 0;
  let reason = '';
  if (n >= 5) { amount = tuition(4); reason = "5 children: the 5th child's tuition is free"; }
  else if (n === 4) { amount = money(tuition(3) / 2); reason = "4 children: half of the 4th child's tuition"; }
  else if (n === 3) { amount = THREE_CHILD_DISCOUNT; reason = '3 children: ₦10,000 a term'; }
  return { children: n, amount, reason };
}

/**
 * An extra discount given on top of the fee schedule's, worked out from the family's total tuition
 * (every child's tuition added up, before any discount), plus an optional fixed amount.
 * @param lines  familyBill().lines
 * @param extra  { pct, amount } - e.g. { pct: 10 } is 10% of total tuition
 */
export function extraDiscount(lines, { pct = 0, amount = 0 } = {}) {
  const tuition = money(lines.reduce((a, l) => a + num(l.tuition), 0));
  const p = Math.min(100, Math.max(0, num(pct)));
  const fromPct = money(Math.round((tuition * p) / 100));
  const fixed = Math.max(0, money(amount));
  return { tuition, pct: p, fromPct, fixed, amount: money(fromPct + fixed) };
}

/**
 * The whole discount and the fees after it, from the class lists:
 *   scheduled fees - fee schedule discount (3rd / 4th / 5th child) - extra discount
 * Returns null while a class has no rate for the term.
 */
export function discountedBill(lines, extra = {}) {
  if (!lines.length || lines.some((l) => l.fee === null || l.fee === undefined)) return null;
  const scheduled = money(lines.reduce((a, l) => a + num(l.fee), 0));
  const schedule = scheduleDiscount(lines);
  const ex = extraDiscount(lines, extra);
  const discount = Math.min(scheduled, money(schedule.amount + ex.amount));
  return { scheduled, schedule, extra: ex, discount, feesAfterDiscount: money(scheduled - discount) };
}

/** Who to chase first: last term's money, then families far below 60%, then the rest. */
export function followUpOrder(rows, today = new Date()) {
  const score = (r) => {
    const promised = r.promised_on && new Date(r.promised_on) >= startOfDay(today);
    const reminded = r.last_reminded_at ? (today - new Date(r.last_reminded_at)) / 86400000 : 999;
    let s = 0;
    if (num(r.outstanding_left) > 0) s += 3e9 + num(r.outstanding_left);
    else if (num(r.pct_paid) < RESUME_PCT) s += 2e9 + num(r.balance);
    else s += 1e9 + num(r.balance);
    if (promised) s -= 2.5e9; // they gave a date: wait for it
    if (reminded < 3) s -= 1.5e9; // reminded in the last 3 days
    return s;
  };
  return rows.filter((r) => num(r.balance) > 0).sort((a, b) => score(b) - score(a));
}
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

/** "3 days ago", "today" */
export function ago(when, now = new Date()) {
  if (!when) return '';
  const days = Math.floor((startOfDay(now) - startOfDay(new Date(when))) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return new Date(when).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** The term before / after this one, by name within the session list. */
export function neighbourTerm(terms, term, step) {
  const order = ['1st Term', '2nd Term', '3rd Term'];
  const i = order.indexOf(term?.name);
  if (i < 0) return null;
  const j = i + step;
  if (j >= 0 && j < 3) return terms.find((t) => t.session === term.session && t.name === order[j]) || { name: order[j], session: term.session };
  const [a, b] = String(term.session).split('/').map(Number);
  const session = step > 0 ? `${a + 1}/${b + 1}` : `${a - 1}/${b - 1}`;
  const name = step > 0 ? order[0] : order[2];
  return terms.find((t) => t.session === session && t.name === name) || { name, session };
}
