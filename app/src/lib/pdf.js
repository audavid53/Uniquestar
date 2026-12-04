// PDFs on the school letterhead (pdfmake, loaded only when a PDF is made).
import { parseLetter } from './letter.js';
import { longDate, naira } from './messages.js';
import { tcClosing, tcRows, tcStatement } from './docTemplates.js';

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

/**
 * @param head      picture at the top of every page (null for none)
 * @param watermark the faded crest in the middle of every page, as on the result sheets
 * @param frame     extra background drawing (pdfmake canvas items)
 */
// Fonts of the school's Word documents (open-licence look-alikes, in public/fonts), loaded only when asked for
const WORD_FONTS = {
  Carlito: { normal: 'Carlito-Regular.ttf', bold: 'Carlito-Bold.ttf', italics: 'Carlito-Italic.ttf', bolditalics: 'Carlito-Bold.ttf' },
  Serif: { normal: 'Caladea-Bold.ttf', bold: 'Caladea-Bold.ttf', italics: 'Caladea-Bold.ttf', bolditalics: 'Caladea-Bold.ttf' },
};
let wordFonts;
function loadWordFonts(pm) {
  wordFonts ||= Promise.all([...new Set(Object.values(WORD_FONTS).flatMap(Object.values))].map(async (f) => {
    const r = await fetch(`${import.meta.env.BASE_URL}fonts/${f}`);
    if (!r.ok) throw new Error(`fonts/${f} is missing`);
    pm.vfs[f] = await blobToBase64(await r.blob());
  }));
  return wordFonts;
}

export async function makePdf(content, { title = 'Unique Star International School', head = 'letterhead.png', watermark = false, frame = null, footer = null, margins = MARGINS, fontSize = 10.5, font = 'Roboto' } = {}) {
  const [pm, image, mark] = await Promise.all([pdfMake(), head ? publicImage(head) : null, watermark ? publicImage('watermark.jpg') : null]);
  const fonts = font === 'Roboto' ? undefined : {
    Roboto: { normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf', italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-MediumItalic.ttf' },
    ...WORD_FONTS,
  };
  if (fonts) await loadWordFonts(pm);
  const dd = {
    pageSize: 'A4',
    pageMargins: margins,
    info: { title, author: 'Unique Star International School' },
    background: () => [
      image && { image, width: A4_W, height: HEAD_H, absolutePosition: { x: 0, y: 0 } },
      mark && { image: mark, width: 330, absolutePosition: { x: (A4_W - 330) / 2, y: 330 } },
      frame && { canvas: frame },
    ].filter(Boolean),
    footer: footer || ((page, pages) => (pages > 1 ? { text: `Page ${page} of ${pages}`, alignment: 'center', fontSize: 8, color: '#888', margin: [0, 20, 0, 0] } : null)),
    defaultStyle: { font, fontSize, lineHeight: 1.25, color: '#1d2433' },
    styles: {
      title: { fontSize: 19, color: NAVY, margin: [0, 0, 0, 2] },
      sub: { bold: true, fontSize: 10.5 },
      th: { bold: true, color: '#fff', fillColor: NAVY },
    },
    content,
  };
  return new Promise((ok, fail) => {
    try { pm.createPdf(dd, undefined, fonts).getBlob(ok); } catch (e) { fail(e); }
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
 * The personal school fees breakdown, laid out like the school's Word fee schedule:
 * letterhead, an underlined serif title, a "FEES BREAKDOWN" table shaded in the schedule's blue,
 * PLEASE NOTE in bold bullets and the account details on the right.
 * @param calc familyBill() result
 */
const SCHEDULE_BLUE = '#94b3d6';
export async function feesBreakdownPdf({ parentName, term, calc, settings = {}, previousTerm }) {
  const termTitle = `${term.word}${calc.combined ? ' (and Third Term for JSS 3 / SS 3)' : ''}`.toUpperCase();
  const money = (v) => (v === null || v === undefined ? '–' : Number(v).toLocaleString('en-NG', { maximumFractionDigits: 2 }));
  const cell = (text, o = {}) => ({ text, alignment: 'center', margin: [2, 1.5, 2, 1.5], ...o });
  const lead = (text, o = {}) => cell(text, { alignment: 'left', fillColor: SCHEDULE_BLUE, ...o });
  // rows under the children: label across three columns, amount in the last
  const sumRow = (label, value, o = {}) => [lead(label, { colSpan: 3, bold: true, ...o }), {}, {}, cell(value, { bold: true, ...o })];
  const body = [
    [lead('Description', { bold: true, alignment: 'center' }), cell('Class', { bold: true, fillColor: SCHEDULE_BLUE }),
      cell('Tuition', { bold: true, fillColor: SCHEDULE_BLUE }), cell('Fees', { bold: true, fillColor: SCHEDULE_BLUE })],
    ...calc.lines.map((l) => [
      lead([{ text: l.label }, l.name ? { text: `\n${l.name.toUpperCase()}`, fontSize: 8.5 } : ''].filter(Boolean)),
      cell(`${l.className}${l.combined ? '\n(2nd & 3rd Term)' : ''}`),
      cell(money(l.tuition)),
      cell(money(l.fee)),
    ]),
    sumRow('Total scheduled fees', money(calc.scheduled)),
  ];
  if (calc.adjustment) body.push(sumRow('Approved adjustment', money(calc.adjustment)));
  body.push(
    sumRow('Discount', calc.discount ? `-${money(calc.discount)}` : '–'),
    sumRow('Fees after discount', money(calc.feesAfterDiscount)),
    sumRow(`Outstanding fees brought forward${previousTerm ? ` (${previousTerm})` : ''}`, calc.outstanding ? money(calc.outstanding) : '–'),
    sumRow('Grand total', money(calc.grandTotal)),
    sumRow('Payments already recorded', calc.paid ? money(calc.paid) : '–'),
    [
      lead('BALANCE DUE', { colSpan: 3, bold: true, font: 'Serif', fontSize: 12, decoration: 'underline' }), {}, {},
      // the serif font has no ₦ sign, so the sign is in the body font
      cell([{ text: '₦', font: 'Carlito' }, money(Math.max(0, calc.balance))], { bold: true, font: 'Serif', fontSize: 12, decoration: 'underline', fillColor: SCHEDULE_BLUE }),
    ],
  );
  const black = { hLineWidth: () => 0.75, vLineWidth: () => 0.75, hLineColor: () => '#000', vLineColor: () => '#000' };
  const prev = previousTerm || 'the previous term';
  const notes = [
    { text: ['Any outstanding ', prev, ' fees should be paid before the end of the term.'] },
    { text: 'At least 60% of total fees should be paid before resuming classes.' },
    { text: 'Learners will be checked in with evidence of fees payment on the first day of resumption.' },
    settings.resumption_date ? { text: `Learners resume on ${longDate(settings.resumption_date)}.` } : null,
    settings.accountant_phone ? { text: `Please direct all financial transactions to the Accountant on ${settings.accountant_phone}.` } : null,
  ].filter(Boolean);
  const content = [
    { text: `${termTitle} PERSONAL FEES BREAKDOWN (${term.session} Session)`, font: 'Serif', fontSize: 12, bold: true, decoration: 'underline', alignment: 'center', margin: [0, 0, 0, 10] },
    {
      columns: [
        { text: [{ text: 'Parent: ', bold: true }, parentName], width: '*' },
        { text: [{ text: 'Number of children: ', bold: true }, String(calc.lines.length)], width: 'auto' },
      ],
      margin: [0, 0, 0, 8],
    },
    { text: 'FEES BREAKDOWN', font: 'Serif', fontSize: 11, decoration: 'underline', margin: [0, 0, 0, 3] },
    { table: { headerRows: 1, widths: ['*', 96, 70, 82], body }, layout: black, margin: [0, 0, 0, 16] },
    { text: 'PLEASE NOTE:', bold: true, fontSize: 12, decoration: 'underline', margin: [0, 0, 0, 6] },
    { ul: notes, bold: true, fontSize: 11, lineHeight: 1.3, margin: [14, 0, 0, 14] },
    {
      stack: [
        { text: 'Account Details:', bold: true, fontSize: 12 },
        settings.bank_name || settings.bank_account ? { text: `${settings.bank_name || 'Bank'}${settings.bank_account ? `: ${settings.bank_account}` : ''}`, bold: true, fontSize: 12 } : null,
        { text: settings.account_name || 'Unique Star International School', bold: true, fontSize: 12, margin: [0, 6, 0, 0] },
        { text: 'From the office of the Accountant', italics: true, fontSize: 10, color: '#444', margin: [0, 8, 0, 0] },
      ].filter(Boolean),
      alignment: 'right',
    },
  ];
  return makePdf(content, { title: 'Personal School Fees Breakdown', font: 'Carlito', fontSize: 11, margins: [56, 146, 56, 40] });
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

// ------------------------------------------------------------------ transfer certificate
const GOLD = '#c8962e';
const A4_H = 841.89;
const diamond = (x, y, r, color = GOLD) => ({ type: 'polyline', closePath: true, color, lineColor: color, points: [{ x, y: y - r }, { x: x + r, y }, { x, y: y + r }, { x: x - r, y }] });

/** A formal frame: navy outer rule, gold inner rule, gold diamonds at the corners. */
function certificateFrame() {
  const o = 22, i = 28;
  return [
    { type: 'rect', x: o, y: o, w: A4_W - 2 * o, h: A4_H - 2 * o, lineWidth: 2.2, lineColor: NAVY },
    { type: 'rect', x: i, y: i, w: A4_W - 2 * i, h: A4_H - 2 * i, lineWidth: 0.7, lineColor: GOLD },
    ...[[i, i], [A4_W - i, i], [i, A4_H - i], [A4_W - i, A4_H - i]].map(([x, y]) => diamond(x, y, 5)),
  ];
}

/**
 * Transfer certificate.
 * @param d     the form (see tcDefaults)
 * @param photo passport photo as a data URL, or null
 */
export async function transferCertificatePdf(d, { photo = null } = {}) {
  const W = A4_W - 2 * 60; // content width
  const crest = await publicImage('icon-512.png');
  const rule = (y, color, w) => ({ type: 'line', x1: 0, y1: y, x2: W, y2: y, lineWidth: w, lineColor: color });
  const statement = { text: tcStatement(d).map((r) => (r.bold ? { text: r.text, bold: true, color: NAVY } : r.text)), fontSize: 10.5, lineHeight: 1.42 };
  const photoBox = photo
    ? { width: 78, table: { body: [[{ image: photo, width: 72, height: 90 }]] }, layout: { hLineColor: () => GOLD, vLineColor: () => GOLD, hLineWidth: () => 0.8, vLineWidth: () => 0.8, paddingLeft: () => 2, paddingRight: () => 2, paddingTop: () => 2, paddingBottom: () => 2 } }
    : null;
  const rows = tcRows(d);
  const sig = (name, role) => ({
    stack: [
      { text: name || ' ', bold: true, fontSize: 9.5, alignment: 'center', margin: [0, 0, 0, 2] },
      { canvas: [{ type: 'line', x1: 8, y1: 0, x2: 142, y2: 0, lineWidth: 0.7, lineColor: '#5b6578' }] },
      { text: role, fontSize: 8.5, color: '#5b6578', alignment: 'center', margin: [0, 3, 0, 0] },
    ],
    width: 150,
  });
  const content = [
    { image: crest, width: 52, alignment: 'center', margin: [0, 0, 0, 3] },
    { text: 'UNIQUE STAR INTERNATIONAL SCHOOL', bold: true, fontSize: 17.5, color: NAVY, alignment: 'center', characterSpacing: 0.6 },
    { text: 'Elijiji Estate, Off East/West Road, Near Orian Hotel, Rumuodara, Port Harcourt', fontSize: 8.5, color: '#4a5468', alignment: 'center', margin: [0, 2, 0, 0] },
    { text: 'www.uniquestarschools.com', fontSize: 8.5, color: '#4a5468', alignment: 'center' },
    { text: 'Creativity through Knowledge', italics: true, fontSize: 8.5, color: GOLD, alignment: 'center', margin: [0, 2, 0, 6] },
    { canvas: [rule(0, NAVY, 1.2), rule(3, GOLD, 0.6)], margin: [0, 0, 0, 12] },
    { text: 'TRANSFER CERTIFICATE', bold: true, fontSize: 19, color: NAVY, alignment: 'center', characterSpacing: 3.5 },
    {
      canvas: [
        { type: 'line', x1: W / 2 - 70, y1: 5, x2: W / 2 - 10, y2: 5, lineWidth: 0.8, lineColor: GOLD },
        diamond(W / 2, 5, 3.5),
        { type: 'line', x1: W / 2 + 10, y1: 5, x2: W / 2 + 70, y2: 5, lineWidth: 0.8, lineColor: GOLD },
      ],
      margin: [0, 2, 0, 8],
    },
    {
      columns: [
        { text: [{ text: 'Certificate No.  ', color: '#6b7486' }, { text: d.serial || '', bold: true }], fontSize: 9.5 },
        { text: [{ text: 'Date of issue:  ', color: '#6b7486' }, { text: d.issue_date ? longDate(d.issue_date).replace(/^\w+, /, '') : '', bold: true }], fontSize: 9.5, alignment: 'right' },
      ],
      margin: [0, 0, 0, 10],
    },
    photoBox ? { columns: [statement, photoBox], columnGap: 16 } : statement,
    {
      table: {
        widths: [150, '*'],
        body: rows.map((r) => [
          { text: r.label.toUpperCase(), fontSize: 7.5, color: '#5b6578', characterSpacing: 0.6, margin: [0, 2, 0, 0] },
          { stack: [{ text: r.value, bold: true, fontSize: 10 }, r.words ? { text: r.words, italics: true, fontSize: 8.5, color: '#4a5468' } : null].filter(Boolean) },
        ]),
      },
      layout: {
        hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 1 : 0.5),
        hLineColor: (i, node) => (i === 0 || i === node.table.body.length ? NAVY : '#d5dae4'),
        vLineWidth: () => 0,
        paddingTop: () => 3.4, paddingBottom: () => 3.4, paddingLeft: () => 2, paddingRight: () => 2,
      },
      margin: [0, 10, 0, 9],
    },
    { text: tcClosing(d), italics: true, fontSize: 10.5, alignment: 'center', color: '#2d3648' },
    {
      columns: [
        sig('', d.teacher_title || 'Class Teacher'),
        {
          width: '*',
          stack: [
            { canvas: [{ type: 'ellipse', x: (W - 300) / 2, y: 30, r1: 32, r2: 32, lineWidth: 0.7, lineColor: '#b6bdca', dash: { length: 3, space: 2 } }], margin: [0, -18, 0, 0] },
            { text: 'SCHOOL\nSTAMP', fontSize: 6.5, color: '#b6bdca', alignment: 'center', characterSpacing: 1, margin: [0, -38, 0, 0] },
          ],
        },
        sig(d.signed_by, d.signed_title || 'Proprietress'),
      ],
      margin: [0, 26, 0, 0],
    },
  ];
  return makePdf(content, {
    title: 'Transfer certificate',
    head: null,
    watermark: true,
    frame: certificateFrame(),
    margins: [60, 42, 60, 54],
    footer: () => ({ text: 'Not valid without the school stamp and an authorised signature. Any alteration renders this certificate invalid.', italics: true, fontSize: 7, color: '#8a93a3', alignment: 'center', margin: [0, 16, 0, 0] }),
  });
}
