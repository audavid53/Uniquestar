// Parent messages from the template library.
// A template is plain WhatsApp text with {{placeholders}}. A line whose placeholder has no
// value is left out, so lines such as "Discount — {{discount}}" disappear when there is none.

import { TERM_WORDS } from './fees.js';
import { RESUME_PCT, balanceDueOn } from './credit.js';

export const PLACEHOLDERS = {
  parent_name: 'Mr./Mrs. and surname, e.g. Mrs. Okafor',
  parent_surname: 'Family surname',
  children_names: "Children's first names and classes",
  child_word: '"child" or "children"',
  term_name: 'Billing term, e.g. Second Term',
  previous_term: 'The term before it, e.g. First Term',
  next_term: 'The term after it',
  session: 'Session, e.g. 2026/2027',
  fee_lines: "One line per child with class and fee",
  total_scheduled: 'Total scheduled fees',
  adjustment: 'Approved adjustment (left out when none)',
  discount: 'Discount (left out when none)',
  fees_after_discount: 'Fees after discount',
  outstanding: "Outstanding brought forward from last term",
  outstanding_left: "Last term's outstanding still unpaid",
  grand_total: 'Grand total',
  paid: 'Payments recorded (left out when none)',
  balance: 'Balance due',
  balance_after_payments: 'Balance due, only when a payment is recorded',
  attachment_list: 'Numbered list of attached PDFs',
  resumption_date: 'Resumption date',
  payoff_date: 'Date to clear the balance',
  accountant_phone: "Accountant's number",
  bank_name: 'Bank', bank_account: 'Account number', account_name: 'Account name',
  amount: 'Payment amount (payment confirmation)',
  payment_description: 'e.g. "school fees payment of ₦348,000", with uniform, lesson or books parts listed (payment confirmation)',
  cleared_sentence: '"Thank you for clearing your first-term balance." when this payment clears it (payment confirmation)',
  balance_paragraph: 'Balance sentence after a payment (payment confirmation)',
  commitment_sentence: 'Encouragement to pay the rest before resumption; left out when fully paid (payment confirmation)',
  credit_note: 'A gentle word about the credit score: thanks for paying before resumption (bonus points, more grace in future), or a nudge to pay early to keep a good score',
  children_results: 'The children whose results are in this message, with their classes, e.g. Emmanuel (Nursery 2) and Ada (Primary 3) (results message)',
  child_name: "The children's first names (results message)",
  class_name: "Their classes (results message)",
  result_word: '"result" or "results" (results message)',
  sheet_word: '"result sheet" or "result sheets" (results message)',
  pending_note: "Children of the family whose results are not ready yet, and that they will follow; left out when none (results message)",
  result_term: 'The term of the result, e.g. First Term (results message)',
  looking_ahead: 'Resumption date and the fee policy for the coming term (results message; first message of the term only)',
  balance_due_date: 'End of the first month, when the balance is due',
  credit_thanks: 'Thanks for paying before resumption and "you have a good credit score" (results message; first message of the term, families who paid before resumption only)',
  credit_intro: 'What the parent credit score is (results message; first message of the term only)',
  credit_nudge: 'What this family should pay and by when, by the fee policy (results message; first message of the term, families still owing)',
};

/** What the parent credit score is, in the results message. No numbers, and no hint that paying late is allowed. */
export function creditIntro(dueBy) {
  return [
    '*Parent Credit Score*',
    'To help us plan effectively and reward consistent support, we have introduced a Parent Credit Score. Parents who keep a high score through timely payments will receive priority consideration and grace should an unexpected difficulty ever arise.',
    `Paying in full before resumption earns the highest score. Paying at least ${RESUME_PCT}% before resumption and the balance by ${dueBy ? longDate(dueBy) : 'the end of the first month'}, as our fee policy requires, keeps a good score. Any payment outside the fee policy lowers the score.`,
  ];
}
/** Resumption and the fee policy for the coming term, in the results message. */
export function lookingAhead({ termName = '', resumption, dueBy }) {
  if (!resumption) return [];
  return [
    `*Looking ahead to ${termName || 'next term'}*`,
    `- *Resumption date:* ${longDate(resumption)}`,
    `- *Fee policy:* at least ${RESUME_PCT}% of the fees before resumption, and the balance by ${dueBy ? longDate(dueBy) : 'the end of the first month'}.`,
  ];
}

/**
 * The credit part of a results message (never the score itself).
 * @param credit   the family's creditScore() for the term being collected, or null
 * @param balance  what the family still owes for that term
 * @param pct      the share of that term's fees paid so far (0-100)
 * @param feesTerm that term, with its dates; resumption: its resumption date
 * @param payoff   the "Clear balance by" date in Finance settings (used when later than resumption)
 * @param first    true for the family's first results message this term: only that one carries it
 */
export function resultCreditVars({ credit, balance, pct = 0, feesTerm = {}, resumption, payoff = null, termName = '', first = true, today = new Date() }) {
  if (!first) return { credit_thanks: '', credit_intro: '', credit_nudge: '', looking_ahead: '' };
  const dueBy = balanceDueOn({ ...feesTerm, starts_on: resumption || feesTerm.starts_on }, payoff);
  // paid a term in full before resumption (this one or an earlier one), and the score is good
  const early = !!credit && credit.bonus > 0 && ['good', 'excellent'].includes(credit.band.key);
  const fees = `${termName ? `${termName} ` : ''}fees`;
  let nudge = '';
  if (Number(balance) > 0) {
    if (resumption && dayOf(today) < dayOf(resumption)) {
      nudge = Number(pct) >= RESUME_PCT
        ? `Thank you for the payment towards your ${fees}. Please pay the balance by ${longDate(dueBy)}; completing it before resumption keeps your score at its highest.`
        : `Your ${fees}: please pay at least ${RESUME_PCT}% before resumption on ${longDate(resumption)} and the balance by ${longDate(dueBy)}. Paying in full before resumption keeps your score at its highest.`;
    } else if (dueBy && dayOf(today) <= dayOf(dueBy)) {
      nudge = `Please complete your ${fees} by ${longDate(dueBy)}, as our fee policy requires, to keep a good credit score.`;
    } else {
      nudge = `Your ${fees} balance was due by ${longDate(dueBy) || 'the end of the first month'}. Please complete it as soon as possible to protect your credit score.`;
    }
  }
  return {
    credit_thanks: early ? 'Thank you for paying your fees before resumption. Your commitment helps us plan better, and you have a good credit score.' : '',
    credit_intro: creditIntro(dueBy),
    credit_nudge: nudge,
    looking_ahead: lookingAhead({ termName, resumption: resumption || feesTerm.starts_on, dueBy }),
  };
}

/**
 * The results part of a results message for one family: every child whose result goes now, and a
 * word about the ones still to come.
 * @param ready   [{ name, className }] children whose result sheets are attached
 * @param pending [{ name }] children of the family whose results are not ready yet
 */
export function resultsVars(ready = [], pending = []) {
  const first = (k) => titleCase(String(k.name || '').split(/\s+/)[0]);
  const many = ready.length > 1;
  const later = pending.map(first);
  return {
    children_results: joinAnd(ready.map((k) => `${first(k)}${k.className ? ` (${k.className})` : ''}`)),
    child_name: joinAnd(ready.map(first)),
    class_name: joinAnd([...new Set(ready.map((k) => k.className).filter(Boolean))]),
    result_word: many ? 'results' : 'result',
    sheet_word: many ? 'result sheets' : 'result sheet',
    pending_note: later.length
      ? `${joinAnd(later)}'s ${later.length > 1 ? 'results are' : 'result is'} not ready yet. We will send ${later.length > 1 ? 'them' : 'it'} to you as soon as ${later.length > 1 ? 'they are' : 'it is'} ready.`
      : '',
  };
}

const dayOf = (d) => { const x = new Date(typeof d === 'string' ? `${d.slice(0, 10)}T00:00:00` : d); x.setHours(0, 0, 0, 0); return x; };

/**
 * One or two sentences about the parent credit score, kept vague (no numbers).
 * @param balance    what is still owed after any payment
 * @param resumption the resumption date of the term being collected
 * @param term       that term with its dates (exams, last day), when known
 * @param on         the day it is about: today, or the day of the payment
 * @param wards      "ward" or "wards"
 * @param afterPayment true in a payment confirmation
 */
export function creditNote({ balance, resumption, term = {}, on = new Date(), wards = 'ward', afterPayment = false }) {
  const before = resumption && dayOf(on) < dayOf(resumption);
  const grace = `so should you ever fall short in future, your ${wards} will be given more grace`;
  if (Number(balance) <= 0) {
    return before
      ? `Thank you for paying before resumption. This commitment helps us plan better and attracts bonus points to your credit score, ${grace}.`
      : 'Thank you for completing your payment. Your commitment helps us plan better and keeps your credit score in good standing.';
  }
  if (before) {
    return `${afterPayment ? 'Completing your payment' : 'Paying in full'} before resumption on ${longDate(resumption)} helps us plan better and attracts bonus points to your credit score, ${grace}.`;
  }
  const dueBy = balanceDueOn({ ...term, starts_on: resumption || term.starts_on });
  if (dueBy && dayOf(on) <= dayOf(dueBy)) return `Please pay the balance by ${longDate(dueBy)}, as our fee policy requires, to maintain a good credit score.`;
  return `The balance was due by ${dueBy ? longDate(dueBy) : 'the end of the first month'}. Please pay it as soon as possible to maintain a good credit score.`;
}
const wardsOf = (n) => (n > 1 ? 'wards' : 'ward');

/** What a payment was for. Only school fees count towards the fees balance. */
export const PURPOSES = {
  school_fees: 'School fees', uniform: 'Uniform', lesson: 'Lesson fee', books: 'Books', other: 'Other',
};
/** "uniform ₦22,000" or the description for "other". */
export function itemLabel(it) {
  const what = it.purpose === 'other' ? (it.description || 'other bills') : (PURPOSES[it.purpose] || it.purpose).toLowerCase();
  return it.purpose !== 'other' && it.description ? `${what} (${it.description})` : what;
}

export const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 });
const nz = (n) => (Number(n) ? naira(n) : ''); // zero -> left out

export function longDate(d) {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(`${d.slice(0, 10)}T12:00:00Z`) : d;
  return date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Fill a template. Multi-line values expand in place; lines with an empty placeholder go.
 * {{name?}} is optional: when empty it is simply left out and the line stays.
 */
export function renderTemplate(body, vars) {
  const out = [];
  for (const line of String(body || '').split('\n')) {
    let empty = false;
    let optional = false;
    const filled = line.replace(/\{\{\s*(\w+)\s*(\?)?\s*\}\}/g, (_, k, opt) => {
      const v = vars[k];
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) {
        if (opt) optional = true; else empty = true;
        return '';
      }
      return Array.isArray(v) ? v.join('\n') : String(v);
    });
    if (!empty) out.push(optional ? filled.replace(/ {2,}/g, ' ').replace(/ +([.,])/g, '$1') : filled);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * The same message for the other parent: "Mrs. Eyen" in the greeting becomes "Mr. Eyen".
 * @param from who the text was written for ('mother', 'father' or null)
 */
export function forRecipient(text, family, from, to) {
  const a = parentName(family, from);
  const b = parentName(family, to);
  return a === b ? text : String(text).replace(a, b);
}

/** Placeholders a template uses that this app does not know. */
export function unknownPlaceholders(body) {
  const used = [...String(body || '').matchAll(/\{\{\s*(\w+)\s*\??\s*\}\}/g)].map((m) => m[1]);
  return [...new Set(used.filter((k) => !(k in PLACEHOLDERS)))];
}

export function parentName(family, to) {
  const s = family?.surname ? titleCase(family.surname) : '';
  if (!s) return 'Parent';
  if (to === 'mother') return `Mrs. ${s}`;
  if (to === 'father') return `Mr. ${s}`;
  if (family.mother_phone && !family.father_phone) return `Mrs. ${s}`;
  if (family.father_phone && !family.mother_phone) return `Mr. ${s}`;
  return `Mr. and Mrs. ${s}`;
}
export const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

/**
 * Everything a template can use for one family.
 * @param calc   familyBill() result
 * @param attachments labels of the PDFs that go with this message, in order
 */
export function familyVars({ family, to, children = [], calc, term, previousTerm, nextTerm, settings = {}, attachments = [], today = new Date() }) {
  const termWord = (t) => (t ? TERM_WORDS[t.name] || t.name : '');
  const kids = children.map((c) => `${titleCase(c.first_name || c.name || '')}${c.className ? ` (${c.className})` : ''}`.trim()).filter(Boolean);
  const v = {
    parent_name: parentName(family, to),
    parent_surname: titleCase(family?.surname),
    children_names: joinAnd(kids),
    child_word: children.length > 1 ? 'children' : 'child',
    term_name: termWord(term), previous_term: termWord(previousTerm), next_term: termWord(nextTerm),
    session: term?.session || '',
    resumption_date: longDate(settings.resumption_date),
    payoff_date: longDate(settings.payoff_date || settings.resumption_date),
    balance_due_date: longDate(balanceDueOn({ ...(term || {}), starts_on: settings.resumption_date || term?.starts_on }, settings.payoff_date)),
    accountant_phone: settings.accountant_phone || '',
    bank_name: settings.bank_name || '', bank_account: settings.bank_account || '', account_name: settings.account_name || '',
    attachment_list: attachments.map((a, i) => `${i + 1}. ${a}`),
  };
  if (calc) {
    Object.assign(v, {
      fee_lines: calc.lines.filter((l) => l.fee !== null).map((l) =>
        `${l.label} *${l.className}*${l.combined ? ' (Second and Third Term)' : ''} — ${naira(l.fee)}`),
      total_scheduled: naira(calc.scheduled),
      adjustment: calc.adjustment ? (calc.adjustment < 0 ? `-${naira(-calc.adjustment)}` : naira(calc.adjustment)) : '',
      discount: nz(calc.discount),
      fees_after_discount: naira(calc.feesAfterDiscount),
      outstanding: nz(calc.outstanding),
      outstanding_left: nz(calc.outstandingLeft),
      grand_total: naira(calc.grandTotal),
      paid: nz(calc.paid),
      balance: naira(Math.max(0, calc.balance)),
      balance_after_payments: calc.paid ? naira(Math.max(0, calc.balance)) : '',
      credit_note: creditNote({ balance: calc.balance, resumption: settings.resumption_date || term?.starts_on, term: term || {}, on: today, wards: wardsOf(children.length) }),
    });
  }
  return v;
}

/**
 * Extra values for the payment confirmation, worked out from the figures after the payment.
 * @param amount      everything the parent paid (school fees + items)
 * @param items       parts that are not school fees: [{ purpose, amount, description }]
 * @param after       familyBill() including this payment's school fees part
 * @param before      familyBill() without it
 * @param feesTermIsCurrent false when the fees are for the coming term (end-of-term payments)
 */
export function paymentVars(base, { amount, items = [], after, before, payoffDate, carryForward, nextTerm, feesTermIsCurrent = true, paidOn = new Date(), resumption = null, term = {} }) {
  const due = longDate(payoffDate) || base.payoff_date;
  const others = items.filter((i) => Number(i.amount) > 0);
  const fees = Math.max(0, Number(amount) - others.reduce((a, i) => a + Number(i.amount), 0));
  const parts = [...(fees > 0 ? [{ label: 'school fees', amount: fees }] : []), ...others.map((i) => ({ label: itemLabel(i), amount: i.amount }))];
  const description = parts.length === 1
    ? `${parts[0].label} payment of ${naira(parts[0].amount)}`
    : `payment of ${naira(amount)} (${joinAnd(parts.map((p) => `${p.label} ${naira(p.amount)}`))})`;

  const prevWord = base.previous_term ? base.previous_term.toLowerCase().replace(/ /g, '-') : '';
  const cleared = fees > 0 && before && before.outstandingLeft > 0 && after.outstandingLeft === 0 && prevWord;
  const whose = feesTermIsCurrent ? "this term's fees" : "next term's fees";
  let para;
  if (after.balance <= 0) {
    para = `We have updated our records. Your ${base.term_name ? `${base.term_name} ` : ''}school fees are now fully paid.`;
  } else if (carryForward) {
    para = `We have updated our records and moved your remaining balance to ${nextTerm || "next term"}'s fees. Your outstanding balance is *${naira(after.balance)}.*`;
  } else if (after.outstandingLeft > 0 && base.previous_term) {
    para = `We have updated our records. Your outstanding balance is *${naira(after.balance)}*, which includes ${naira(after.outstandingLeft)} still owed from ${base.previous_term}.`;
  } else if (cleared || !feesTermIsCurrent) {
    para = `We have updated our records to reflect your balance of ${whose}. Your outstanding balance is *${naira(after.balance)}.*`;
  } else {
    para = `We have updated our records. Your outstanding balance is *${naira(after.balance)}.*`;
  }
  let commitment = '';
  if (after.balance > 0) {
    if (!feesTermIsCurrent && base.resumption_date) {
      commitment = `As we prepare for the new term, we kindly encourage you to make payment commitments ahead of resumption on ${base.resumption_date}.`;
    } else if (due) {
      commitment = `We kindly encourage you to clear the balance by ${due}.`;
    }
  }
  return {
    ...base, amount: naira(amount), payment_description: description,
    cleared_sentence: cleared ? `Thank you for clearing your ${prevWord} balance. ` : '',
    balance: naira(Math.max(0, after.balance)), outstanding_left: nz(after.outstandingLeft),
    paid: nz(after.paid), payoff_date: due, balance_paragraph: para, commitment_sentence: commitment,
    credit_note: creditNote({ balance: after.balance, resumption, term, on: paidOn, wards: base.child_word === 'children' ? 'wards' : 'ward', afterPayment: true }),
  };
}

function joinAnd(list) {
  if (list.length <= 1) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** The family's WhatsApp numbers to send to: 'main', 'father' or 'both' (mother, then father). */
export function recipients(family, who = 'main') {
  const m = family?.mother_phone; const f = family?.father_phone;
  if (who === 'both') return [m && { phone: m, to: 'mother' }, f && intlPhone(f) !== intlPhone(m) && { phone: f, to: 'father' }].filter(Boolean);
  if (who === 'father') return f ? [{ phone: f, to: 'father' }] : m ? [{ phone: m, to: 'mother' }] : [];
  return m ? [{ phone: m, to: 'mother' }] : f ? [{ phone: f, to: 'father' }] : [];
}

/** International format, digits only (0803… -> 234803…). */
export function intlPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = `234${d.slice(1)}`;
  if (d.length === 10 && !d.startsWith('0')) d = `234${d}`;
  return d;
}

/** A random wait in milliseconds between min and max seconds, so bulk sends never keep a steady pace. */
export const randomPause = (min, max, rand = Math.random) => Math.round((min + (max - min) * rand()) * 1000);
