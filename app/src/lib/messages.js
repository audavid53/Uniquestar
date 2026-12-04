// Parent messages from the template library.
// A template is plain WhatsApp text with {{placeholders}}. A line whose placeholder has no
// value is left out, so lines such as "Discount — {{discount}}" disappear when there is none.

import { TERM_WORDS } from './fees.js';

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
  balance_paragraph: 'Balance sentence after a payment (payment confirmation)',
};

export const naira = (n) => '₦' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 });
const nz = (n) => (Number(n) ? naira(n) : ''); // zero -> left out

export function longDate(d) {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(`${d.slice(0, 10)}T12:00:00Z`) : d;
  return date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Fill a template. Multi-line values expand in place; lines with an empty placeholder go. */
export function renderTemplate(body, vars) {
  const out = [];
  for (const line of String(body || '').split('\n')) {
    let empty = false;
    const filled = line.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => {
      const v = vars[k];
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) { empty = true; return ''; }
      return Array.isArray(v) ? v.join('\n') : String(v);
    });
    if (!empty) out.push(filled);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Placeholders a template uses that this app does not know. */
export function unknownPlaceholders(body) {
  const used = [...String(body || '').matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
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
export function familyVars({ family, to, children = [], calc, term, previousTerm, nextTerm, settings = {}, attachments = [] }) {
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
    });
  }
  return v;
}

/**
 * Extra values for the payment confirmation, worked out from the figures after the payment.
 * @param after  familyBill() including this payment
 * @param before familyBill() without it
 */
export function paymentVars(base, { amount, after, before, payoffDate, carryForward, nextTerm }) {
  const due = longDate(payoffDate) || base.payoff_date;
  let para;
  if (after.balance <= 0) {
    para = `Your ${base.term_name ? `${base.term_name} ` : ''}school fees are now fully paid. Thank you.`;
  } else if (carryForward) {
    para = `Thank you for clearing your ${base.previous_term || 'last term'} balance. We have moved the remaining balance of ${naira(after.balance)} to your ${nextTerm || base.term_name || 'next term'} fees. Please pay the balance before resumption on ${base.resumption_date || due}.`;
  } else if (before && before.outstandingLeft > 0 && after.outstandingLeft === 0 && base.previous_term) {
    para = `Thank you for clearing your ${base.previous_term} balance. Your updated balance is ${naira(after.balance)}. Please clear this balance by ${due}.`;
  } else {
    para = `Your updated balance is ${naira(after.balance)}.${due ? ` Please clear this balance by ${due}.` : ''}`;
  }
  return {
    ...base, amount: naira(amount), balance: naira(Math.max(0, after.balance)), outstanding_left: nz(after.outstandingLeft),
    paid: nz(after.paid), payoff_date: due, balance_paragraph: para,
  };
}

function joinAnd(list) {
  if (list.length <= 1) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** The family's WhatsApp numbers to send to. */
export function recipients(family, who = 'main') {
  const m = family?.mother_phone; const f = family?.father_phone;
  if (who === 'both') return [m && { phone: m, to: 'mother' }, f && f !== m && { phone: f, to: 'father' }].filter(Boolean);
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
