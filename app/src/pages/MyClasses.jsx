import React, { useState } from 'react';
import { supabase } from '../supabase.js';
import TeachPicker from '../components/TeachPicker.jsx';
import { groupByClass, keyOf, normalise, parseKey } from '../lib/teaching.js';

const ASK = <>Open each class you teach and tick <b>class teacher</b> (<b>form teacher</b> in JSS and SS) and/or your subjects there. Everything goes to the admin in one request.</>;

/** Teacher lists everything they teach (classes, and subjects in each) and sends it in one request. */
export default function MyClasses({ ctx, waiting }) {
  const { profile, classes, subjects, links, notify, reload } = ctx;
  const [adding, setAdding] = useState(false);
  const groups = groupByClass(links, classes, subjects);
  const pending = links.filter((l) => !l.approved).length;

  async function withdraw(line) {
    if (!window.confirm(`Withdraw "${line.label}" from your request?`)) return;
    const { error } = await supabase.from('teacher_assignments').delete().eq('id', line.id);
    if (error) return notify(error.message);
    reload();
  }

  return (
    <>
      {waiting && (
        <p className="hello">
          Welcome{profile?.full_name ? <>, <b>{profile.full_name}</b></> : ''}! Tick every class and subject you teach and send them together.
          The school admin approves them, then your classes appear here.
        </p>
      )}
      {pending > 0 && <div className="sync warn">{pending} waiting for the admin to approve.</div>}
      {groups.length === 0 && <div className="card"><div className="empty">You have not added any class yet.</div></div>}
      {groups.map((g) => (
        <div key={g.cls.id} className="card">
          <div className="section-title" style={{ margin: '12px 0 2px' }}>{g.cls.name}</div>
          {g.lines.map((l) => (
            <div key={l.id} className="row" style={{ cursor: 'default', minHeight: 52 }}>
              <span className={`dot ${l.approved ? 'ok' : 'warn'}`} />
              <div className="main"><div className="name" style={{ fontSize: 15 }}>{l.label}</div></div>
              <span className={`tag ${l.approved ? 'ok' : 'warn'}`}>{l.approved ? 'Approved' : 'Waiting'}</span>
              {!l.approved && <button className="x" onClick={() => withdraw(l)} aria-label={`Withdraw ${l.label}`}>✕</button>}
            </div>
          ))}
        </div>
      ))}
      {waiting && links.length > 0 && <button className="btn btn-soft" onClick={reload}>Check if approved</button>}
      <button className={waiting ? 'btn btn-primary' : 'btn btn-primary fab'} style={waiting ? { marginTop: 12 } : undefined} onClick={() => setAdding(true)}>
        + Add classes and subjects
      </button>
      {adding && <AddTeaching ctx={ctx} onClose={() => setAdding(false)} onDone={(n) => { setAdding(false); notify(`${n} sent to the admin for approval.`); reload(); }} />}
    </>
  );
}

function AddTeaching({ ctx, onClose, onDone }) {
  const { profile, classes, subjects, links, notify } = ctx;
  const held = new Set(links.map(keyOf));
  const [picked, setPicked] = useState(new Set());
  const [busy, setBusy] = useState(false);
  // anything already in a class this teacher leads is covered, so don't send it again
  const fresh = [...normalise(new Set([...held, ...picked]), classes)].filter((k) => !held.has(k));

  async function send() {
    if (!fresh.length) return notify('Tick at least one class or subject.');
    setBusy(true);
    const rows = fresh.map((k) => ({ teacher_id: profile.id, ...parseKey(k) }));
    const { error } = await supabase.from('teacher_assignments').insert(rows);
    setBusy(false);
    if (error) return notify(error.message);
    onDone(`${rows.length} ${rows.length === 1 ? 'line' : 'lines'}`);
  }

  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet">
        <div className="grabber" />
        <div className="sheet-head sticky"><h3>What do you teach?</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="hello">{ASK}</p>
        <TeachPicker classes={classes} subjects={subjects} value={picked} onChange={setPicked} fixed={held} />
        <button className="btn btn-primary fab-in-sheet" disabled={busy || !fresh.length} onClick={send}>
          {busy ? 'Sending…' : fresh.length ? `Send for approval (${fresh.length})` : 'Tick what you teach'}
        </button>
      </div>
    </div>
  );
}
