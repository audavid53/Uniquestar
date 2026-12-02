// Pure helpers for marks that are kept on the phone until the server has them.
// No browser or Supabase imports, so they run under `node --test`.
import { LIMITS } from './grading.js';

export const FIELDS = ['ca1', 'ca2', 'exam'];

/** '' / null / undefined -> null, otherwise a number (NaN when it isn't one). */
export const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

/** One stored mark rounded to 2 places, as the text a box shows. */
export const fmt = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 100) / 100));

export const rowKey = (r) => `${r.student_id}|${r.term_id}|${r.subject_id}`;

/** The first box that can't be saved (not a number, or above its highest mark), or null. */
export function invalidField(boxes) {
  for (const k of FIELDS) {
    const v = num(boxes?.[k]);
    if (v !== null && (Number.isNaN(v) || v < 0 || v > LIMITS[k])) return k;
  }
  return null;
}

/** The row to send for one child's boxes. All three empty means "remove the row". */
export function toRow(boxes, { studentId, termId, subjectId, userId }) {
  return {
    student_id: studentId,
    term_id: termId,
    subject_id: subjectId,
    ca1: num(boxes?.ca1),
    ca2: num(boxes?.ca2),
    exam: num(boxes?.exam),
    updated_by: userId,
  };
}

export const isEmptyRow = (r) => r.ca1 === null && r.ca2 === null && r.exam === null;

/**
 * What the page shows: the server's rows, with anything still waiting on this phone on top
 * (the phone's copy is newer: it hasn't reached the server yet).
 */
export function mergeBoxes(serverRows, pendingRows) {
  const out = {};
  for (const r of serverRows || []) out[r.student_id] = { ca1: fmt(r.ca1), ca2: fmt(r.ca2), exam: fmt(r.exam) };
  for (const r of pendingRows || []) out[r.student_id] = { ca1: fmt(r.ca1), ca2: fmt(r.ca2), exam: fmt(r.exam) };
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
