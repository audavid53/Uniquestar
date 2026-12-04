// PDFs on the school letterhead (pdfmake, loaded only when a PDF is made).
import { parseLetter } from './letter.js';
import { longDate, naira } from './messages.js';

const NAVY = '#24457a';
const LIGHT = '#bdd7ee';
const GREY = '#eef0f4';
const A4_W = 595.28;
// letterhead.png is the top band of the Word letterhead at full page width
const HEAD_H = A4_W * (631 / 1654);
const MARGINS = [62, 136, 56, 60];

let maker;
async function pdfMake() {
  if (!maker) {
    maker = Promise.all([import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')]).then(([m, f]) => {
      const pm = m.default || m;
      const fonts = f.default || f;
      pm.vfs = fonts?.pdfMake?.vfs || fonts?.vfs || fonts;
      return pm;
    });
  }
  return maker;
}

const images = {};
/** A picture from app/public as a data URL (cached). */
export function publicImage(name) {
  images[name] ||= fetch(`${import.meta.env.BASE_URL}${name}`).then((r) => {
    if (!r.ok) throw new Error(`${name} is missing`);
    return r.blob();
  }).then(blobToDataUrl);
  return images[name];
}

export function blobToDataUrl(blob) {
  return new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(blob); });
}
export async function blobToBase64(blob) {
  return String(await blobToDataUrl(blob)).replace(/^data:[^,]+,/, '');
}

export async function makePdf(content, { title = 'Unique Star International School', head = 'letterhead.png', watermark = false, margins = MARGINS, fontSize = 10.5 } = {}) {
  const [pm, image, mark] = await Promise.all([pdfMake(), publicImage(head), watermark ? publicImage('watermark.jpg') : null]);
  const dd = {
    pageSize: 'A4',
    pageMargins: margins,
    info: { title, author: 'Unique Star International School' },
    background: () => [
      { image, width: A4_W, height: HEAD_H, absolutePosition: { x: 0, y: 0 } },
      mark && { image: mark, width: 330, absolutePosition: { x: (A4_W - 330) / 2, y: 330 } },
    ].filter(Boolean),
    footer: (page, pages) => (pages > 1 ? { text: `Page ${page} of ${pages}`, alignment: 'center', fontSize: 8, color: '#888', margin: [0, 20, 0, 0] } : null),
    defaultStyle: { font: 'Roboto', fontSize, lineHeight: 1.25, color: '#1d2433' },
    styles: {
      title: { fontSize: 19, color: NAVY, margin: [0, 0, 0, 2] },
      sub: { bold: true, fontSize: 10.5 },
      th: { bold: true, color: '#fff', fillColor: NAVY },
    },
    content,
  };
  return new Promise((ok, fail) => {
    try { pm.createPdf(dd).getBlob(ok); } catch (e) { fail(e); }
  });
}

const runs = (rs) => rs.map((r) => (r.bold ? { text: r.text, bold: true } : r.text));

/** A letter: title, date, recipient and the body in the simple letter format. */
export async function letterPdf({ title, date, recipient, body }) {
  const content = [];
  if (date) content.push({ text: longDate(date).replace(/^\w+, /, ''), alignment: 'right', margin: [0, 0, 0, 12] });
  if (recipient) content.push({ text: recipient, margin: [0, 0, 0, 12] });
  if (title) content.push({ text: title.toUpperCase(), bold: true, decoration: 'underline', alignment: 'center', margin: [0, 2, 0, 12] });
  for (const b of parseLetter(body)) {
    if (b.type === 'p') {
      content.push({ text: b.lines.flatMap((l, i) => (i ? ['\n', ...runs(l)] : runs(l))), margin: [0, 0, 0, 9], alignment: 'justify' });
    } else if (b.type === 'ul' || b.type === 'ol') {
      content.push({ [b.type]: b.items.map(runs), margin: [8, 0, 0, 9] });
    } else {
      const widths = b.rows[0].map(() => '*');
      content.push({
        table: { headerRows: 1, widths, body: b.rows.map((r, i) => r.map((c) => (i ? { text: runs(c) } : { text: runs(c), style: 'th' }))) },
        layout: { hLineColor: '#c8cdd8', vLineColor: '#c8cdd8', paddingTop: () => 4, paddingBottom: () => 4 },
        margin: [0, 2, 0, 11],
      });
    }
  }
  return makePdf(content, { title: title || 'Letter' });
}

/**
 * The personal school fees breakdown (page 1 of the Word master in the fees skill).
 * @param calc familyBill() result
 */
export async function feesBreakdownPdf({ parentName, term, calc, settings = {}, previousTerm }) {
  const termLabel = calc.combined ? `${term.word} (Second and Third Term for JSS 3 / SS 3)` : term.word;
  const amt = (v) => ({ text: naira(v), alignment: 'right' });
  const row = (label, value, opts = {}) => [
    { text: label, colSpan: 2, bold: opts.bold, italics: opts.italics, fillColor: opts.fill },
    {},
    { ...amt(value), bold: opts.bold, fillColor: opts.fill },
  ];
  const body = [
    [{ text: 'Fee item', style: 'th' }, { text: 'Tuition', style: 'th', alignment: 'right' }, { text: 'Fees', style: 'th', alignment: 'right' }],
    ...calc.lines.map((l) => [
      { text: [`${l.label} `, { text: `(${l.className})`, bold: true }, l.combined ? ' – 2nd & 3rd Term' : ''] },
      l.tuition === null ? '' : amt(l.tuition),
      l.fee === null ? '' : amt(l.fee),
    ]),
    row('Total scheduled fees', calc.scheduled, { bold: true, italics: true, fill: GREY }),
  ];
  if (calc.adjustment) body.push(row('Approved adjustment', calc.adjustment, { bold: true, italics: true, fill: GREY }));
  body.push(
    row('Discount', calc.discount, { bold: true, italics: true, fill: GREY }),
    row('Fees after discount', calc.feesAfterDiscount, { bold: true, italics: true, fill: GREY }),
    row('Outstanding fees brought forward', calc.outstanding, { bold: true, italics: true, fill: GREY }),
    row('Grand total', calc.grandTotal, { bold: true, fill: LIGHT }),
    row('Payments already recorded', calc.paid, { fill: LIGHT }),
    [
      { text: 'BALANCE DUE', colSpan: 2, bold: true, color: '#fff', fillColor: NAVY, fontSize: 12, margin: [0, 4, 0, 4] }, {},
      { text: naira(Math.max(0, calc.balance)), bold: true, color: '#fff', fillColor: NAVY, fontSize: 15, alignment: 'right', margin: [0, 2, 0, 2] },
    ],
  );
  const prev = previousTerm || 'previous term';
  const content = [
    { text: 'Personal School Fees Breakdown', style: 'title' },
    { text: `${termLabel}  |  ${term.session} Session`, style: 'sub', margin: [0, 0, 0, 8] },
    { text: `For ${parentName}`, margin: [0, 0, 0, 8] },
    {
      table: { headerRows: 1, widths: ['*', 78, 84], body },
      layout: { hLineColor: '#b8c2d6', vLineColor: '#b8c2d6', paddingTop: () => 3, paddingBottom: () => 3 },
      margin: [0, 0, 0, 16],
    },
    { text: 'Payment details', bold: true },
    { text: [settings.bank_name, settings.bank_account, settings.account_name].filter(Boolean).join('\n') || ' ', margin: [0, 0, 0, 12] },
    { text: 'PLEASE NOTE', bold: true, margin: [0, 0, 0, 4] },
    {
      ul: [
        { text: ['Any outstanding fees should be paid ', { text: `before the end of ${prev}.`, bold: true }] },
        { text: ['The fees policy will be enforced on the first day of resumption. ', { text: 'At least 60% of total fees should be paid', bold: true }, ' before learners resume classes.'] },
        'Learners will be checked in with evidence of fees payment on the first day of resumption.',
        settings.resumption_date ? `Learners resume on ${longDate(settings.resumption_date)}.` : null,
        settings.accountant_phone ? { text: ['All financial transactions and receipts should go through the Accountant on ', { text: `${settings.accountant_phone}.`, bold: true }] } : null,
      ].filter(Boolean),
      lineHeight: 1.4,
    },
    { text: 'The office of the Accountant\nUnique Star International School', bold: true, alignment: 'right', margin: [0, 18, 0, 0] },
  ];
  return makePdf(content, { title: 'Personal School Fees Breakdown' });
}

// ------------------------------------------------------------------ result sheets
const BLACK = '#111111';
const LABEL = '#d9dee7';
const thin = { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => '#7d8796', vLineColor: () => '#7d8796', paddingTop: () => 2.5, paddingBottom: () => 2.5, paddingLeft: () => 4, paddingRight: () => 4 };
const head = (text, opts = {}) => ({ text, bold: false, color: '#fff', fillColor: BLACK, alignment: 'center', fontSize: 7.5, ...opts });
const label = (text, opts = {}) => ({ text, bold: true, fillColor: LABEL, fontSize: 8, ...opts });
const val = (text, opts = {}) => ({ text: text === null || text === undefined ? '' : String(text), alignment: 'center', bold: true, fontSize: 8.5, ...opts });

function resultSheet({ templateKey, fields: f, rows, photo, grades, traits }, first) {
  const pre = templateKey === 'pre_nursery';
  const subjectTable = pre
    ? {
      widths: ['*', 34, 38, 120],
      body: [
        [head('SUBJECTS', { alignment: 'left', fontSize: 9 }), head('CA', { fontSize: 9 }), head('EXAMS', { fontSize: 9 }), head('COMMENTS', { fontSize: 9 })],
        ...rows.map((r) => [{ text: r.subject, fontSize: 8.5 }, val(r.ca, { bold: false }), val(r.exam, { bold: false, fillColor: LABEL }), val(r.remark, { bold: false, fontSize: 8 })]),
      ],
    }
    : {
      widths: ['*', 30, 30, 34, 34, 32, 44],
      body: [
        [head('SUBJECTS', { fontSize: 8.5 }), head('CA.1\n(20)'), head('CA.2\n(20)'), head('EXAMS\n(60)'), head('TOTAL\n(100)'), head('GRADE'), head('CLASS\nPOSITION')],
        ...rows.map((r) => [
          { text: r.subject, fontSize: 8.5 }, val(r.ca1, { bold: false, fillColor: LABEL }), val(r.ca2, { bold: false }),
          val(r.exam, { bold: false, fillColor: LABEL }), val(r.total, { bold: false }), val(r.grade, { bold: false, fillColor: LABEL }), val(r.pos, { bold: false }),
        ]),
      ],
    };
  const perf = pre
    ? [[head('PERFORMANCE ANALYSIS', { colSpan: 2, fontSize: 11 }), {}], [{ text: 'TOTAL GRADE', fillColor: LABEL }, val(f.overall_grade, { fillColor: LABEL })]]
    : [
      [head('PERFORMANCE ANALYSIS', { colSpan: 2, fontSize: 11 }), {}],
      [{ text: 'TOTAL', fillColor: LABEL }, val(f.total_score, { fillColor: LABEL, bold: false })],
      [{ text: 'AVERAGE SCORE', fillColor: LABEL }, val(f.average, { fillColor: LABEL, bold: false })],
      [{ text: 'CLASS AVERAGE', fillColor: LABEL }, val(f.class_average, { fillColor: LABEL, bold: false })],
      [{ text: 'GRADE', fillColor: LABEL }, val(f.overall_grade, { fillColor: LABEL, bold: false })],
    ];
  return [
    photo
      ? { image: photo, width: 82, height: 105, absolutePosition: { x: 487, y: 26 }, ...(first ? {} : { pageBreak: 'before' }) }
      : { canvas: [{ type: 'rect', x: 0, y: 0, w: 82, h: 105, lineWidth: 1.2, lineColor: '#222' }], absolutePosition: { x: 487, y: 26 }, ...(first ? {} : { pageBreak: 'before' }) },
    { text: 'STUDENTS RESULT SHEET', bold: true, fontSize: 15, alignment: 'center', margin: [0, 0, 0, 4] },
    {
      table: {
        widths: [62, '*', 92, 56, 50, 36, 26, 24],
        body: [
          [label('NAME:', { alignment: 'center' }), val(f.name, { colSpan: 3, bold: false, fontSize: 9 }), {}, {}, label('CLASS:', { alignment: 'center' }), val(f.class, { colSpan: 3 }), {}, {}],
          [label('TERM:', { alignment: 'center' }), val(f.term), label('SESSION:', { alignment: 'center' }), val(f.session), label('REG. NO:', { alignment: 'center' }), val(f.reg_no, { colSpan: 3 }), {}, {}],
          [label('DAYS ABSENT', { alignment: 'center' }), val(f.days_absent), label('NUMBER OF SCHOOL DAYS', { alignment: 'center', fontSize: 7.5 }), val(f.school_days), label('AGE', { alignment: 'center' }), val(f.age), label('SEX', { alignment: 'center' }), val(f.sex)],
        ],
      },
      layout: thin, margin: [0, 0, 0, 10],
    },
    {
      columns: [
        {
          width: '*',
          stack: [
            { table: { headerRows: 1, ...subjectTable }, layout: thin },
            { table: { widths: ['*', '*'], body: perf }, layout: thin, margin: [0, 14, 0, 0], fontSize: 9 },
          ],
        },
        {
          width: 118,
          stack: [
            { table: { widths: ['*', 26], body: [[head('PERSONALITY PROFILE', { colSpan: 2 }), {}], ...traits.map(([k, l], i) => [{ text: l.toUpperCase(), fontSize: 7, fillColor: i % 2 ? null : LABEL }, val(f[k], { fontSize: 8 })])] }, layout: thin },
            { table: { widths: [34, 20, '*'], body: [[head('GRADING SCHEME', { colSpan: 3 }), {}, {}], ...grades.map((g, i) => [
              val(g.range, { bold: false, fontSize: 7, fillColor: i % 2 ? null : LABEL }), val(g.grade, { bold: false, fontSize: 7, fillColor: i % 2 ? null : LABEL }), val(g.remark, { bold: false, fontSize: 6.5, fillColor: i % 2 ? null : LABEL })])] }, layout: thin, margin: [0, 12, 0, 0] },
          ],
        },
      ],
      columnGap: 14,
    },
    {
      table: {
        widths: [80, '*'],
        body: [
          [head('COMMENT', { colSpan: 2, fontSize: 12 }), {}],
          [{ text: f.comment || ' ', colSpan: 2, bold: true, fontSize: 9.5, margin: [2, 3, 2, 6] }, {}],
          [{ text: 'TEACHER:', italics: true, fontSize: 11, fillColor: LABEL, alignment: 'center' }, { text: f.teacher || '', italics: true, fontSize: 11 }],
        ],
      },
      layout: thin, margin: [0, 14, 0, 0],
    },
  ];
}

/**
 * Result sheets as one PDF, a page per child (same fields and rows as the Word templates).
 * @param sheets [{ templateKey, fields, rows, photo (data URL or null) }]
 */
export async function resultSheetsPdf(sheets, { grades, traits, title = 'Result sheet' }) {
  const g = grades.map((x, i) => ({ ...x, range: i ? `${x.min}-${grades[i - 1].min - 1}` : `${x.min}-100` }));
  const content = sheets.flatMap((s, i) => resultSheet({ ...s, grades: g, traits }, i === 0));
  return makePdf(content, { title, head: 'letterhead-result.png', watermark: true, margins: [28, 140, 28, 20], fontSize: 9 });
}
