// Pure helpers for marks that are kept on the phone until the server has them.
// No browser or Supabase imports, so they run under `node --test`.
import { LIMITS } from './grading.js';

export const FIELDS = ['ca1', 'ca2', 'exam'];
/** Pre-nursery: a letter for CA and for the exam, and a comment for the subject. */
export const LETTER_FIELDS = { ca: 'ca_grade', exam: 'exam_grade' };

/** '' / null / undefined -> null, otherwise a number (NaN when it isn't one). */
export const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

/** One stored mark rounded to 2 places, as the text a box shows. */
export const fmt = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 100) / 100));

export const rowKey = (r) => `${r.student_id}|${r.term_id}|${r.subject_id}`;

/** The first box that can't be saved (not a number, or above its highest mark), or null. */
export function invalidField(boxes) {
  for (const k of FIELDS) {
    if (boxes?.absent?.includes(k)) continue;
    const v = num(boxes?.[k]);
    if (v !== null && (Number.isNaN(v) || v < 0 || v > LIMITS[k])) return k;
  }
  return null;
}

/**
 * The row to send for one child's boxes. Nothing at all means "remove the row".
 * A box marked absent is sent empty: absent lists it, and it prints as "-".
 * A child who does not offer the subject is sent with no marks and not_offered (left off the sheet).
 * not_offered is only sent once the toggle has been used (true, or false after undoing it).
 */
export function toRow(boxes, { studentId, termId, subjectId, userId }) {
  if (boxes?.not_offered) {
    return {
      student_id: studentId, term_id: termId, subject_id: subjectId, ca1: null, ca2: null, exam: null, absent: [],
      ca_grade: null, exam_grade: null, note: null, not_offered: true, updated_by: userId,
    };
  }
  const absent = [...new Set(boxes?.absent || [])];
  const mark = (k) => (absent.includes(k) ? null : num(boxes?.[k]));
  const letter = (k) => (absent.includes(k === 'ca_grade' ? 'ca' : 'exam') ? null : boxes?.[k] || null);
  return {
    student_id: studentId,
    term_id: termId,
    subject_id: subjectId,
    ca1: mark('ca1'),
    ca2: mark('ca2'),
    exam: mark('exam'),
    absent,
    ca_grade: letter('ca_grade'),
    exam_grade: letter('exam_grade'),
    note: String(boxes?.note || '').trim() || null,
    ...(boxes?.not_offered === false ? { not_offered: false } : {}),
    updated_by: userId,
  };
}

export const isEmptyRow = (r) => r.ca1 === null && r.ca2 === null && r.exam === null
  && !r.absent?.length && !r.ca_grade && !r.exam_grade && !r.note && !r.not_offered;

/** What one stored row shows in the boxes. */
export const boxesOf = (r) => ({
  ca1: fmt(r.ca1), ca2: fmt(r.ca2), exam: fmt(r.exam),
  absent: r.absent || [], ca_grade: r.ca_grade || '', exam_grade: r.exam_grade || '', note: r.note || '',
  ...(r.not_offered ? { not_offered: true } : {}),
});

const pick = (b) => (b ? { absent: b.absent, ca_grade: b.ca_grade, exam_grade: b.exam_grade, note: b.note } : {});

/**
 * What the page shows: the server's rows, with anything still waiting on this phone on top
 * (the phone's copy is newer: it hasn't reached the server yet).
 */
export function mergeBoxes(serverRows, pendingRows) {
  const out = {};
  for (const r of serverRows || []) out[r.student_id] = boxesOf(r);
  // a mark queued before the pre-nursery fields existed keeps the school's copy of them
  for (const r of pendingRows || []) {
    const box = { ...out[r.student_id], ...boxesOf(r), ...(r.absent ? {} : pick(out[r.student_id])) };
    // the phone's copy also decides "not offering"
    if (r.not_offered === true) box.not_offered = true;
    else if (r.not_offered === false) box.not_offered = false;
    else delete box.not_offered;
    out[r.student_id] = box;
  }
  return out;
}

/**
 * A failed save is worth retrying when the phone couldn't reach the server (no code from
 * the database) or the sign-in had expired. Anything the database itself refused is final.
 */
export function isRetryable(error) {
  if (!error) return false;
  const code = String(error.code || '');
  if (!code) return true; // fetch failed: offline, timeout, connection dropped
  if (code === 'PGRST301' || code === 'PGRST300' || code === '401') return true; // expired sign-in
  if (/^5\d\d$/.test(code) || code === '57014' || code === '40001' || code === '40P01') return true; // server busy / timeout / conflict
  return false;
}

/** Wait before the next try: 3 s, 6 s, 12 s … up to a minute. */
export const backoff = (tries) => Math.min(60_000, 3_000 * 2 ** Math.max(0, tries - 1));
