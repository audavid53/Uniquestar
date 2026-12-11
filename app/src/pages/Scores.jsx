import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { supabase, fullName } from '../supabase.js';
import { LETTERS, LIMITS, gradeOf, hasLetterMarks, totalOf } from '../lib/grading.js';
import { invalidField, mergeBoxes, num as n, fmt, toRow } from '../lib/scoreDrafts.js';
import { flush, pendingCount, pendingFor, queueScore, subscribe, syncStatus } from '../lib/scoreQueue.js';
import { recall, remember } from '../lib/memory.js';
import { recordsAllSubjects } from '../lib/classProgress.js';
import { StageBar, statusOf, useClassRows } from '../components/ClassStatus.jsx';

const LABEL = { ca1: 'CA 1 (20)', ca2: 'CA 2 (20)', exam: 'Exam (60)' };
const missed = (sc, k) => !!sc?.absent?.includes(k);

export default function Scores({ ctx }) {
  const { cls, full, subjectIds, subjects: allSubjects, notify, profile } = ctx;
  // pre-nursery and crèche: a letter for CA and exam, and a comment for each subject
  const letters = cls.template_key === 'pre_nursery';
  const [scores, setScores] = useState(null); // null while this subject's marks load
  // marks are always for the current term (the admin moves the school to the next term)
  const currentTerm = ctx.currentTerm;
  const subjects = allSubjects.filter((s) => s.class_id === cls.id && (full || subjectIds?.includes(s.id)));
  // carry on with the subject this class was last on
  const [subjectId, setSubjectIdRaw] = useState(() => {
    const last = recall(`subject:${cls.id}`);
    return subjects.some((x) => x.id === last) ? last : subjects[0]?.id;
  });
  // clear the boxes in the same render, so one subject's marks never show under another
  const setSubjectId = (id) => { remember(`subject:${cls.id}`, id); setScores(null); setSubjectIdRaw(id); };
  const [students, setStudents] = useState(null);
  const [offlineLoad, setOfflineLoad] = useState(false);
  const [classRows] = useClassRows(ctx); // every subject's marks in the class, for the summary
  // what the boxes held in each subject opened here, newer than classRows
  const [typed, setTyped] = useState({});
  useEffect(() => {
    if (!scores || !subjectId || offlineLoad) return;
    const live = Object.entries(scores).filter(([, b]) => hasAnything(b)).map(([sid, b]) => ({ student_id: sid, subject_id: subjectId, ...b }));
    setTyped((t) => ({ ...t, [subjectId]: live }));
  }, [scores, subjectId, offlineLoad]);
  const status = useSyncExternalStore(subscribe, syncStatus);
  const waiting = useSyncExternalStore(subscribe, pendingCount);
  const waitingHere = useSyncExternalStore(subscribe, () => pendingFor(currentTerm.id, subjectId).map((r) => r.student_id).join(','));

  useEffect(() => {
    supabase.from('students').select('id, surname, first_name, other_names').eq('class_id', cls.id).eq('active', true)
      .order('surname').order('first_name').then(({ data, error }) => (error ? notify(error.message) : setStudents(data)));
  }, [cls.id, notify]);

  const latest = useRef('');
  const loadScores = useCallback(async () => {
    if (!subjectId || !students?.length) return;
    const want = `${currentTerm.id}|${subjectId}`;
    latest.current = want;
    const { data, error } = await supabase.from('scores').select('student_id, ca1, ca2, exam, absent, ca_grade, exam_grade, note, not_offered')
      .eq('term_id', currentTerm.id).eq('subject_id', subjectId).in('student_id', students.map((s) => s.id));
    // A slow answer for a subject or term the teacher has already left must not fill this one's boxes.
    if (latest.current !== want) return;
    // Marks still on this phone go on top of the server's, so nothing typed is ever hidden.
    setOfflineLoad(!!error);
    setScores(mergeBoxes(error ? [] : data, pendingFor(currentTerm.id, subjectId)));
  }, [subjectId, students, currentTerm.id]);
  useEffect(() => { setScores(null); loadScores(); }, [loadScores]);
  // Opened without a connection: fetch the school's copy again as soon as it's back.
  useEffect(() => {
    if (!offlineLoad) return undefined;
    if (!status.offline && !status.sending) loadScores();
    window.addEventListener('online', loadScores);
    return () => window.removeEventListener('online', loadScores);
  }, [offlineLoad, status, loadScores]);

  function set(sid, k, raw) { change(sid, { [k]: raw.replace(/[^\d.]/g, '') }); }
  /** Missed this CA or exam: the box empties and the sheet shows "-". Tap again to undo. */
  function toggleAbsent(sid, k) {
    const sc = scores?.[sid] || {};
    const absent = missed(sc, k) ? sc.absent.filter((x) => x !== k) : [...(sc.absent || []), k];
    const clear = missed(sc, k) ? {} : (letters ? { [k === 'ca' ? 'ca_grade' : 'exam_grade']: '' } : { [k]: '' });
    change(sid, { absent, ...clear });
    flush();
  }
  /** The child does not take this subject: no marks, not on the sheet, not waited for. Tap again to undo. */
  function toggleOffer(st) {
    const sc = scores?.[st.id] || {};
    if (sc.not_offered) { change(st.id, { not_offered: false }); flush(); return; }
    const name = st.first_name || st.surname;
    const subject = subjects.find((x) => x.id === subjectId)?.name.toLowerCase();
    if (hasAnything(sc) && !window.confirm(`${name} does not offer ${subject}? The marks typed for ${name} in it will be removed.`)) return;
    change(st.id, { ca1: '', ca2: '', exam: '', absent: [], ca_grade: '', exam_grade: '', note: '', not_offered: true });
    flush();
  }
  function change(sid, patch) {
    const boxes = { ...scores?.[sid], ...patch };
    setScores((p) => ({ ...p, [sid]: boxes }));
    if (invalidField(boxes)) return; // shown in red; kept out of the queue until it's fixed
    const ok = queueScore(toRow(boxes, { studentId: sid, termId: currentTerm.id, subjectId, userId: profile.id }));
    if (!ok) notify('This phone is out of storage space, so marks are only sent while online.');
  }
  function leave(sid) {
    const bad = invalidField(scores?.[sid]);
    if (bad) notify(`${LABEL[bad]}: the highest mark is ${LIMITS[bad]}.`);
    flush();
  }

  if (!subjects.length) return <div className="empty">No subjects set for {cls.name} yet.</div>;
  if (!students) return <div className="loading">Loading…</div>;
  if (!students.length) return <div className="empty">No children in {cls.name} yet.</div>;
  const marks = scores || {};
  const unsent = new Set(waitingHere ? waitingHere.split(',') : []);
  const examDone = (sc) => missed(sc, 'exam') || (letters ? !!sc?.exam_grade : n(sc?.exam) !== null);
  // the class's marks, with what is in this subject's boxes right now
  const progress = statusOf(ctx, classRows, classRows && [
    ...classRows.scores.filter((r) => !typed[r.subject_id]),
    ...Object.values(typed).flat(),
  ]);
  const here = progress?.perSubject.find((x) => x.id === subjectId);
  const done = here ? here.done : students.filter((s) => examDone(marks[s.id])).length;
  const of = here ? here.of : students.length;
  const recorded = new Set(progress ? progress.perSubject.filter((x) => x.complete).map((x) => x.id) : []);
  const lead = full && !recordsAllSubjects(cls); // JSS / SS: subject teachers record, the form teacher follows them

  return (
    <>
      {full && <StageBar status={progress} page="scores" go={ctx.go} />}
      {lead && progress && <WhoHasRecorded cls={cls} perSubject={progress.perSubject} onPick={setSubjectId} />}
      <div className="pills">
        {subjects.map((s) => (
          <button key={s.id} className={`pill ${s.id === subjectId ? 'on' : ''} ${recorded.has(s.id) ? 'done' : ''}`} onClick={() => setSubjectId(s.id)}>
            {recorded.has(s.id) && <span aria-label="recorded">✓ </span>}{s.name}
          </button>
        ))}
      </div>
      <div className="summary">
        {progress && (
          <div>
            <b>{progress.subjectsComplete} of {progress.subjects}</b><span>{full ? 'subjects recorded' : 'of your subjects recorded'}</span>
            <div className="progress"><i className={progress.scoresDone ? 'ok' : ''} style={{ width: `${progress.subjects ? (100 * progress.subjectsComplete) / progress.subjects : 0}%` }} /></div>
          </div>
        )}
        <div>
          <b>{done} of {of}</b><span>children have {letters ? 'an exam grade' : 'exam marks'} in this subject</span>
          <div className="progress"><i className={of && done >= of ? 'ok' : ''} style={{ width: `${of ? (100 * done) / of : 0}%` }} /></div>
        </div>
      </div>
      {here?.notTaking > 0 && <p className="note" style={{ marginTop: -6 }}>{here.notTaking} {here.notTaking === 1 ? 'child does' : 'children do'} not take this subject (marked “does not offer”, or no marks in it in SS).</p>}
      {progress?.unmarked.length > 0 && <p className="note" style={{ marginTop: -6 }}>{progress.unmarked.length} {progress.unmarked.length === 1 ? 'child has' : 'children have'} no marks in any subject, so {progress.unmarked.length === 1 ? 'is' : 'are'} not counted.</p>}
      <SaveStatus waiting={waiting} status={status} offlineLoad={offlineLoad} onRetry={() => { flush(); loadScores(); }} />
      {!scores ? <div className="loading">Loading marks…</div> : (
      <div className="card">
        {students.map((st) => {
          const sc = marks[st.id] || {};
          const who = st.first_name || st.surname;
          const offerToggle = (
            <button type="button" className="link offer-toggle" onClick={() => toggleOffer(st)}>Does not offer this subject</button>
          );
          if (sc.not_offered) {
            return (
              <div key={st.id} className="score-card not-offered">
                <div className="score-top">
                  <span className="name">{unsent.has(st.id) && <span className="dot warn" title="Not sent yet" />}{fullName(st) || st.surname}</span>
                  <span className="tag">Not offering</span>
                </div>
                <p className="offer-note">Does not offer this subject: no marks needed, and it is left off the result sheet.
                  {' '}<button type="button" className="link" onClick={() => toggleOffer(st)}>Undo</button></p>
              </div>
            );
          }
          if (letters) {
            return (
              <div key={st.id} className="score-card">
                <div className="score-top">
                  <span className="name">{unsent.has(st.id) && <span className="dot warn" title="Not sent yet" />}{fullName(st) || st.surname}</span>
                  {hasLetterMarks(sc) && <span className="result">✓</span>}
                </div>
                {[['ca', 'ca_grade', 'CA'], ['exam', 'exam_grade', 'Exam']].map(([k, field, label]) => (
                  <div key={k} className="letters" role="group" aria-label={`${label} for ${who}`}>
                    <span>{label}</span>
                    {LETTERS.map((l) => (
                      <button key={l} type="button" className={`letter ${sc[field] === l ? 'on' : ''}`} aria-pressed={sc[field] === l}
                        onClick={() => { change(st.id, { [field]: sc[field] === l ? '' : l, absent: (sc.absent || []).filter((x) => x !== k) }); flush(); }}>{l}</button>
                    ))}
                    <button type="button" className={`letter absent ${missed(sc, k) ? 'on' : ''}`} aria-pressed={missed(sc, k)} onClick={() => toggleAbsent(st.id, k)}>Absent</button>
                  </div>
                ))}
                <textarea className="subject-note" rows={2} maxLength={400} placeholder={`Comment on ${who.toLowerCase()} in this subject, e.g. can count from 1 to 10`}
                  value={sc.note || ''} onChange={(e) => change(st.id, { note: e.target.value })} onBlur={() => flush()} aria-label={`Comment for ${who}`} />
                {offerToggle}
              </div>
            );
          }
          const total = totalOf(sc);
          const g = gradeOf(total);
          return (
            <div key={st.id} className="score-card">
              <div className="score-top">
                <span className="name">{unsent.has(st.id) && <span className="dot warn" title="Not sent yet" />}{fullName(st) || st.surname}</span>
                {total !== null && <span className="result">{fmt(total)}<span className={`g g-${g}`}>{g}</span></span>}
              </div>
              <div className="boxes">
                {['ca1', 'ca2', 'exam'].map((k) => {
                  const v = n(sc[k]);
                  const away = missed(sc, k);
                  return (
                    <div key={k} className="box">
                      <label><span>{LABEL[k]}</span>
                        <input inputMode="decimal" enterKeyHint="next" value={away ? '–' : sc[k] ?? ''} disabled={away} className={`${v !== null && v > LIMITS[k] ? 'bad' : ''} ${away ? 'away' : ''}`}
                          onChange={(e) => set(st.id, k, e.target.value)} onBlur={() => leave(st.id)} aria-label={`${LABEL[k]} for ${who}`} />
                      </label>
                      <button type="button" className={`absent-toggle ${away ? 'on' : ''}`} aria-pressed={away} onClick={() => toggleAbsent(st.id, k)}>
                        {away ? '✓ Absent' : 'Absent'}
                      </button>
                    </div>
                  );
                })}
              </div>
              {offerToggle}
            </div>
          );
        })}
      </div>
      )}
      <p className="note">{letters ? 'Tap a letter for CA and for the exam, and write a short comment for each child: the subject is recorded when every child has both.' : 'A child who missed a CA or the exam: tap Absent under that box. It counts as 0 and shows “-” on the result sheet.'}</p>
      <p className="note">A child who does not take this subject: tap “Does not offer this subject” under their marks. They are not waited for, and the subject is left off their result sheet.</p>
      <p className="note">Marks are kept on this phone as you type and sent to the school by themselves, even after a lost connection.</p>
      {(() => {
        const i = subjects.findIndex((x) => x.id === subjectId);
        if (i < subjects.length - 1) return <button className="btn btn-primary fab" onClick={() => { setSubjectId(subjects[i + 1].id); window.scrollTo(0, 0); }}>Next subject: {subjects[i + 1].name.toLowerCase()} →</button>;
        return full ? <button className="btn btn-primary fab" onClick={() => ctx.go('results')}>Next: Results & comments →</button> : null;
      })()}
    </>
  );
}

function SaveStatus({ waiting, status, offlineLoad, onRetry }) {
  if (status.problem) return <div className="sync bad">{status.problem}</div>;
  if (offlineLoad) {
    return (
      <div className="sync warn">
        No connection: showing the marks kept on this phone. Marks already at the school will appear when you're back online.
        <button className="link" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  if (!waiting) return <div className="sync ok">✓ All marks are saved at the school</div>;
  if (status.sending) return <div className="sync warn">Sending {waiting} {waiting === 1 ? 'child' : 'children'}’s marks…</div>;
  return (
    <div className="sync warn">
      {waiting} {waiting === 1 ? 'child' : 'children'}’s marks are kept safely on this phone and will be sent when the connection is back.
      {status.offline && <button className="link" onClick={onRetry}>Send now</button>}
    </div>
  );
}

const hasAnything = (b) => !!b && (!!b.not_offered || ['ca1', 'ca2', 'exam'].some((k) => n(b[k]) !== null) || !!b.ca_grade || !!b.exam_grade || !!b.note?.trim() || !!b.absent?.length);

/**
 * For the form teacher (JSS / SS): which subject teachers have recorded their marks this term.
 * A subject is recorded when every child who takes it has an exam mark; a teacher, when all their subjects are.
 */
function WhoHasRecorded({ cls, perSubject, onPick }) {
  const [teacher, setTeacher] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    supabase.rpc('class_subject_teachers', { p_class: cls.id }).then(({ data }) => {
      if (live) setTeacher(Object.fromEntries((data || []).map((r) => [r.subject_id, r.teacher])));
    });
    return () => { live = false; };
  }, [cls.id]);

  if (!teacher) return null;
  const rows = perSubject.map((s) => ({ ...s, teacher: teacher[s.id] || null }));
  const recorded = rows.filter((r) => r.complete).length;
  const started = rows.filter((r) => r.done > 0 && !r.complete).length;
  const who = (r) => r.teacher || 'Form teacher';
  const all = [...new Set(rows.map(who))];
  const teachers = all.filter((t) => rows.filter((r) => who(r) === t).every((r) => r.complete)).length;
  return (
    <div className={`who ${recorded === rows.length ? 'ok' : ''}`}>
      <button className="who-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span><b>{teachers} of {all.length}</b> teachers have recorded their scores · {recorded}/{rows.length} subjects{started ? ` · ${started} in progress` : ''}</span>
        <span className="caret">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="who-list">
          {rows.map((r) => (
            <button key={r.id} className="who-row" onClick={() => { onPick(r.id); setOpen(false); }}>
              <span className="main"><b>{r.name}</b><small>{r.teacher || 'No subject teacher (form teacher)'}</small></span>
              <span className={`tag ${r.complete ? 'ok' : r.done ? 'warn' : 'bad'}`}>{r.complete ? '✓ Recorded' : r.done ? `${r.done}/${r.of}` : 'Not started'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
