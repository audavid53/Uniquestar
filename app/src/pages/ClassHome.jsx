import React from 'react';
import { mySubjects, statusOf, useClassRows } from '../components/ClassStatus.jsx';
import { DATA_ITEMS } from '../lib/classProgress.js';

/** My class: how far this class's results are, at a glance, and the one thing to do next. */
export default function ClassHome({ ctx }) {
  const { cls, full, currentTerm, go } = ctx;
  const mine = mySubjects(ctx);
  const [rows] = useClassRows(ctx);
  const d = statusOf(ctx, rows);

  if (!d) return <div className="loading">Loading…</div>;
  if (!d.kids) return <div className="empty">No children in {cls.name} yet.</div>;

  const [s1, s2, s3] = d.stages;
  const next = full && d.checked < d.kids ? { key: 'children', label: 'Check children' }
    : !d.scoresDone ? { key: 'scores', label: 'Enter scores' }
    : full && !s3.ok ? { key: 'results', label: 'Write comments & behaviour' }
    : full ? { key: 'results', label: 'Download results' } : { key: 'scores', label: 'Review scores' };
  const gaps = DATA_ITEMS.filter((g) => d.gaps[g]).map((g) => `${d.gaps[g]} no ${g}`).join(' · ');

  return (
    <>
      <div className={`dash ${d.allDone ? 'done' : ''}`}>
        <div className="ring" style={{ '--p': d.percent }}><b>{d.percent}%</b></div>
        <div className="main">
          <h3>{d.allDone ? (full ? 'All results ready' : 'All scores in') : full ? 'Results' : 'Your scores'}</h3>
          <p><b>{d.complete} of {d.of}</b> {full ? 'children have a complete result' : 'children have every mark'}</p>
          <p className="sub">{cls.name} · {currentTerm.name}</p>
        </div>
      </div>

      {full ? (
        <>
          <div className="section-title">Preparing the results</div>
          <div className="card stage-list">
            <StageRow n={1} s={s1} onClick={() => go('children')}
              lines={[`${d.checked} of ${d.kids} children checked`, `${d.dataComplete} of ${d.kids} have all their details${gaps ? ` (${gaps})` : ''}`]} />
            <StageRow n={2} s={s2} onClick={() => go('scores')}
              lines={[`${d.subjectsComplete} of ${d.subjects} subjects recorded`, d.marksMissing ? `${d.marksMissing} ${d.marksMissing === 1 ? 'child is' : 'children are'} still missing a mark` : 'Every child has every mark']} />
            <StageRow n={3} s={s3} onClick={() => go('results')}
              lines={[`${d.comments} of ${d.of} comments written`, `${d.behaviour} of ${d.of} have behaviour ratings`, `${d.complete} of ${d.of} results ready to print (marks, comment and behaviour)`]} />
          </div>
        </>
      ) : (
        <div className="stats">
          <Stat label="My subjects done" done={d.subjectsComplete} of={mine.length} onClick={() => go('scores')} />
        </div>
      )}

      {d.unmarked.length > 0 && (
        <p className="hello">{d.unmarked.length} {d.unmarked.length === 1 ? 'child has' : 'children have'} no marks in any subject yet, so {d.unmarked.length === 1 ? 'is' : 'are'} not counted.
          {full && ' If a child has left, tell the school office to remove them from the class.'}</p>
      )}

      <div className="section-title">Marks by subject</div>
      <div className="card">
        {d.perSubject.length === 0 && <div className="empty">No subjects set for {cls.name} yet.</div>}
        {d.perSubject.map((s) => (
          <div key={s.id} className="row subj" onClick={() => go('scores')}>
            <div className="main">
              <div className="name">{s.name}</div>
              <div className="progress"><i className={s.complete ? 'ok' : ''} style={{ width: `${s.of ? (100 * s.done) / s.of : 0}%` }} /></div>
            </div>
            <span className={`tag ${s.complete ? 'ok' : s.done ? 'warn' : ''}`}>{s.complete ? '✓ Done' : s.done ? `${s.done}/${s.of}` : 'Not started'}</span>
          </div>
        ))}
      </div>

      <button className="btn btn-primary fab" onClick={() => go(next.key)}>{next.label} →</button>
    </>
  );
}

function StageRow({ n, s, lines, onClick }) {
  return (
    <button className={`stage-row ${s.ok ? 'ok' : s.done ? 'warn' : ''}`} onClick={onClick}>
      <span className="num">{s.ok ? '✓' : n}</span>
      <span className="main">
        <b>{s.label}</b>
        {lines.map((l) => <small key={l}>{l}</small>)}
      </span>
      <span className={`tag ${s.ok ? 'ok' : s.done ? 'warn' : 'bad'}`}>{s.ok ? 'Done' : s.done ? 'In progress' : 'Not started'}</span>
      <span className="chev">›</span>
    </button>
  );
}

function Stat({ label, done, of, onClick }) {
  const ok = of > 0 && done >= of;
  return (
    <button className={`stat ${ok ? 'ok' : ''}`} onClick={onClick}>
      <b>{ok ? '✓' : `${done}/${of}`}</b>
      <span>{label}</span>
    </button>
  );
}
