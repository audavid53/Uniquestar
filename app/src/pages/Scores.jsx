import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { supabase, fullName } from '../supabase.js';
import { LIMITS, gradeOf, totalOf } from '../lib/grading.js';
import { invalidField, mergeBoxes, num as n, fmt, toRow } from '../lib/scoreDrafts.js';
import { flush, pendingCount, pendingFor, queueScore, subscribe, syncStatus } from '../lib/scoreQueue.js';
import TermPills from '../components/TermPills.jsx';
import { recall, remember } from '../lib/memory.js';

const LABEL = { ca1: 'CA 1 (20)', ca2: 'CA 2 (20)', exam: 'Exam (60)' };

export default function Scores({ ctx }) {
  const { cls, full, subjectIds, subjects: allSubjects, terms, notify, profile } = ctx;
  const [scores, setScores] = useState(null); // null while this subject's marks load
  const [termId, setTermIdRaw] = useState(ctx.currentTerm.id);
  const setTermId = (id) => { setScores(null); setTermIdRaw(id); };
  const currentTerm = terms.find((t) => t.id === termId) || ctx.currentTerm;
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
    const { data, error } = await supabase.from('scores').select('student_id, ca1, ca2, exam')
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

  function set(sid, k, raw) {
    const boxes = { ...scores?.[sid], [k]: raw.replace(/[^\d.]/g, '') };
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
  const done = students.filter((s) => totalOf(marks[s.id]) !== null && n(marks[s.id]?.exam) !== null).length;

  return (
    <>
      {full && <div className="stepbar"><b>Step 2 of 3</b> · Enter scores</div>}
      <TermPills terms={terms} value={currentTerm.id} onChange={setTermId} />
      <div className="pills">
        {subjects.map((s) => (
          <button key={s.id} className={`pill ${s.id === subjectId ? 'on' : ''}`} onClick={() => setSubjectId(s.id)}>{s.name}</button>
        ))}
      </div>
      <div className="summary"><div>
        <b>{done} of {students.length}</b><span>children have exam marks in this subject</span>
        <div className="progress"><i style={{ width: `${(100 * done) / students.length}%` }} /></div>
      </div></div>
      <SaveStatus waiting={waiting} status={status} offlineLoad={offlineLoad} onRetry={() => { flush(); loadScores(); }} />
      {!scores ? <div className="loading">Loading marks…</div> : (
      <div className="card">
        {students.map((st) => {
          const sc = marks[st.id] || {};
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
                  return (
                    <label key={k}><span>{LABEL[k]}</span>
                      <input inputMode="decimal" enterKeyHint="next" value={sc[k] ?? ''} className={v !== null && v > LIMITS[k] ? 'bad' : ''}
                        onChange={(e) => set(st.id, k, e.target.value)} onBlur={() => leave(st.id)} aria-label={`${LABEL[k]} for ${st.first_name || st.surname}`} />
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      )}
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
