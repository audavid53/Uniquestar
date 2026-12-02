// Marks are written to the phone first (localStorage, synchronously, on every keystroke) and
// then sent to the server in the background. A mark leaves the phone's list only once the
// server has confirmed it, so closing the page, losing signal or reloading never loses it.
import { supabase } from '../supabase.js';
import { backoff, isEmptyRow, isRetryable, rowKey } from './scoreDrafts.js';

const STORE = 'uq:pending-scores:v1';
const listeners = new Set();
let uid = null;
let timer = null;
let tries = 0;
let running = null;
let status = { sending: false, offline: false, problem: '' };

function readAll() {
  try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; }
}
function writeAll(all) {
  try { localStorage.setItem(STORE, JSON.stringify(all)); return true; } catch { return false; }
}
function emit() { for (const fn of listeners) fn(); }

/** Keep one child's marks on the phone and send them soon. Returns false if the phone couldn't store them. */
export function queueScore(row) {
  const all = readAll();
  all[rowKey(row)] = { ...row, v: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  const ok = writeAll(all);
  emit();
  schedule(700);
  return ok;
}

/** Marks for one term and subject that the server doesn't have yet. */
export function pendingFor(termId, subjectId) {
  return Object.values(readAll()).filter((r) => r.updated_by === uid && r.term_id === termId && r.subject_id === subjectId);
}

/** How many children's marks (any class, subject or term) are still only on this phone. */
export function pendingCount() {
  return Object.values(readAll()).filter((r) => r.updated_by === uid).length;
}

export const syncStatus = () => status;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setStatus(patch) {
  status = { ...status, ...patch };
  emit();
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => { flush(); }, ms);
}

/** Send everything waiting. Safe to call at any time; concurrent calls share one run. */
export function flush() {
  if (!uid) return Promise.resolve();
  if (running) return running;
  running = (async () => {
    clearTimeout(timer);
    const mine = Object.entries(readAll()).filter(([, r]) => r.updated_by === uid);
    if (!mine.length) { tries = 0; setStatus({ sending: false, offline: false }); return; }
    setStatus({ sending: true });
    let retry = false;
    for (const [key, entry] of mine) {
      const { v, ...row } = entry;
      const match = { student_id: row.student_id, term_id: row.term_id, subject_id: row.subject_id };
      let error;
      try {
        ({ error } = isEmptyRow(row)
          ? await supabase.from('scores').delete().match(match)
          : await supabase.from('scores').upsert(row, { onConflict: 'student_id,term_id,subject_id' }));
      } catch (e) {
        error = { message: String(e?.message || e) };
      }
      if (error && isRetryable(error)) { retry = true; break; }
      // Sent, or refused for good: drop it, unless it was changed again while we were sending.
      const now = readAll();
      if (now[key]?.v === v) { delete now[key]; writeAll(now); }
      if (error) setStatus({ problem: `A mark could not be saved: ${error.message}` });
    }
    if (retry) {
      tries += 1;
      setStatus({ sending: false, offline: true });
      schedule(backoff(tries));
    } else {
      tries = 0;
      setStatus({ sending: false, offline: false });
      // anything typed while this run was sending goes in the next one
      if (Object.values(readAll()).some((r) => r.updated_by === uid)) schedule(300);
    }
  })().finally(() => { running = null; });
  return running;
}

export const clearProblem = () => setStatus({ problem: '' });

/** Start sending for the signed-in teacher; returns a stop function. Called once by the app shell. */
export function startScoreSync(userId) {
  uid = userId;
  const kick = () => { tries = 0; flush(); };
  const onVisible = () => { if (document.visibilityState === 'visible') kick(); else flush(); };
  window.addEventListener('online', kick);
  document.addEventListener('visibilitychange', onVisible);
  const every = setInterval(() => { if (pendingCount()) flush(); }, 30_000);
  emit();
  flush();
  return () => {
    window.removeEventListener('online', kick);
    document.removeEventListener('visibilitychange', onVisible);
    clearInterval(every);
    clearTimeout(timer);
    uid = null;
  };
}
