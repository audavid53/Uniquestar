// Templates in "Letters & documents". A letter is free text; the others are forms.
import { longDate, titleCase } from './messages.js';
import { TERM_WORDS } from './fees.js';
import { isSecondary } from './teaching.js';

export const DOC_TEMPLATES = [
  { key: 'letter', name: 'Letter', icon: '📝', description: 'Any letter on the letterhead. Write it yourself or let Gemini draft it.' },
  { key: 'transfer_certificate', name: 'Transfer certificate', icon: '🎓', description: 'For a pupil leaving the school. Pick the child and their details fill in.' },
];
export const templateOf = (kind) => DOC_TEMPLATES.find((t) => t.key === kind) || DOC_TEMPLATES[0];

// ------------------------------------------------------------------ dates in words
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh',
  'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function numberWords(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${numberWords(n % 100)}` : ''}`;
  const rest = n % 1000;
  return `${numberWords(Math.floor(n / 1000))} thousand${rest ? (rest < 100 ? ' and ' : ' ') + numberWords(rest) : ''}`;
}
const ordinal = (d) => (d <= 20 ? ORD[d] : d < 30 ? `twenty-${ORD[d - 20]}` : d === 30 ? 'thirtieth' : 'thirty-first');
const capital = (s) => s.replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/ (And|Of) /g, (m) => m.toLowerCase());

/** 2012-08-01 -> "First of August, Two Thousand and Twelve" */
export function dateInWords(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return '';
  return capital(`${ordinal(Number(m[3]))} of ${MONTHS[Number(m[2]) - 1].toLowerCase()}, ${numberWords(Number(m[1]))}`);
}
/** 2012-08-01 -> "1 August 2012" */
export const dateText = (iso) => (iso ? longDate(iso).replace(/^\w+, /, '') : '');

// ------------------------------------------------------------------ transfer certificate
export const TC_REASONS = ['Change of residence', "Parents' / guardian's decision", 'Relocation outside Nigeria', 'Completion of course', 'Ill health'];
export const TC_CONDUCT = ['Excellent', 'Very good', 'Good', 'Satisfactory'];

/** Next number in the TC/<year>/<nnn> series. */
export function nextSerial(existing, year) {
  const prefix = `TC/${year}/`;
  const used = existing.filter((s) => String(s || '').startsWith(prefix)).map((s) => parseInt(String(s).slice(prefix.length), 10) || 0);
  return `${prefix}${String((used.length ? Math.max(...used) : 0) + 1).padStart(3, '0')}`;
}

export const pupilName = (s) => [s.first_name, s.other_names, s.surname].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().toUpperCase();

/** The form, filled in from what the app already knows about the child. */
export function tcDefaults({ student, family, cls, term, balance, settings = {}, serial, today }) {
  const t = term ? `${TERM_WORDS[term.name] || term.name}, ${term.session} session` : '';
  const owing = Number(balance) > 0;
  return {
    serial,
    issue_date: today,
    student_id: student.id,
    pupil_name: pupilName(student),
    sex: student.sex || '',
    date_of_birth: student.date_of_birth || '',
    parent: family?.father_name && family?.mother_name ? `Mr. ${family.father_name} and Mrs. ${family.mother_name}`
      : family?.father_name ? `Mr. ${family.father_name}` : family?.mother_name ? `Mrs. ${family.mother_name}`
        : family?.surname || student.surname ? `Mr. & Mrs. ${titleCase(family?.surname || student.surname)}` : '',
    nationality: 'Nigerian',
    state_of_origin: '',
    reg_no: student.reg_no || '',
    admission_date: '',
    admission_class: '',
    last_class: cls?.name || cls?.print_label || '',
    last_term: t,
    leaving_date: today,
    promoted_to: cls?.next_class || '',
    reason: '',
    fees: balance === null || balance === undefined ? '' : owing ? `Outstanding balance of ₦${Number(balance).toLocaleString('en-NG')}` : 'All school fees paid',
    conduct: 'Very good',
    remarks: '',
    teacher_title: isSecondary(cls) ? 'Form Teacher' : 'Class Teacher',
    signed_by: settings.proprietress_name || '',
    signed_title: 'Proprietress',
    photo: !!student.photo_path,
  };
}

/** he/she, him/her, his/her, son/daughter from the sex on record. */
export function pronouns(sex) {
  if (sex === 'Male') return { he: 'he', him: 'him', his: 'his', child: 'son' };
  if (sex === 'Female') return { he: 'she', him: 'her', his: 'her', child: 'daughter' };
  return { he: 'he/she', him: 'him/her', his: 'his/her', child: 'son/daughter' };
}

/** The certificate's opening sentence as runs: [{ text, bold }]. */
export function tcStatement(d) {
  const p = pronouns(d.sex);
  const from = d.admission_date ? ` from ${dateText(d.admission_date)}` : '';
  const to = d.leaving_date ? ` ${from ? 'to' : 'until'} ${dateText(d.leaving_date)}` : '';
  return [
    { text: 'This is to certify that ' },
    { text: d.pupil_name || '……………………', bold: true },
    ...(d.parent ? [{ text: `, ${p.child} of ` }, { text: d.parent, bold: true }] : []),
    { text: `, was a bona fide pupil of Unique Star International School, Port Harcourt${from}${to}. ` },
    { text: `${titleCase(p.his)} particulars, as recorded in the school's admission register, are given below.` },
  ];
}

/** The rows of the certificate, in order. Empty optional rows are left out. */
export function tcRows(d) {
  const join = (...xs) => xs.filter(Boolean).join(' — ');
  const rows = [
    ['Name of pupil', d.pupil_name],
    ['Sex', d.sex],
    ['Date of birth', d.date_of_birth ? dateText(d.date_of_birth) : '', d.date_of_birth ? dateInWords(d.date_of_birth) : ''],
    ['Parent / guardian', d.parent],
    ['Nationality', join(d.nationality, d.state_of_origin && `${d.state_of_origin}${/state$/i.test(d.state_of_origin) ? '' : ' State'}`)],
    ['Admission / Reg. No.', d.reg_no],
    ['Date of admission', join(d.admission_date && dateText(d.admission_date), d.admission_class && `admitted into ${d.admission_class}`)],
    ['Class last attended', join(d.last_class, d.last_term)],
    ['Date of leaving', d.leaving_date ? dateText(d.leaving_date) : ''],
    ['Qualified for promotion to', d.promoted_to],
    ['Reason for leaving', d.reason],
    ['School fees', d.fees],
    ['Conduct and character', d.conduct],
    ['Remarks', d.remarks],
  ];
  return rows.filter((r) => String(r[1] || '').trim()).map(([label, value, words]) => ({ label, value: String(value).trim(), words: words || '' }));
}

export const tcClosing = (d) => `We wish ${pronouns(d.sex).him} every success in ${pronouns(d.sex).his} future studies.`;
export const tcTitle = (d) => `Transfer certificate – ${d.pupil_name || 'pupil'}`;
