import React from 'react';
import { PURPOSES, naira } from '../lib/messages.js';

const EXTRA = ['uniform', 'lesson', 'books', 'other'];

/** The school fees part is whatever is left after the other parts. */
export function splitOf(total, items) {
  const clean = items.map((i) => ({ ...i, amount: Number(i.amount) || 0, description: (i.description || '').trim() })).filter((i) => i.amount > 0);
  return { items: clean, fees: (Number(total) || 0) - clean.reduce((a, i) => a + i.amount, 0) };
}

/** "Part of it is for…": uniform, lesson fee, books or anything else; the rest is school fees. */
export default function SplitEditor({ total, items, onChange, disabled }) {
  const { fees } = splitOf(total, items);
  const set = (i, k, v) => onChange(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  return (
    <div className="split">
      <div className="split-head">Part of it for something else? <span className="muted">The rest counts as school fees.</span></div>
      <div className="chips">
        {EXTRA.map((p) => <button key={p} type="button" className="chip" disabled={disabled} onClick={() => onChange([...items, { purpose: p, amount: '', description: '' }])}>＋ {PURPOSES[p]}</button>)}
      </div>
      {items.map((it, i) => (
        <div key={i} className="split-row">
          <b>{PURPOSES[it.purpose]}</b>
          <input disabled={disabled} placeholder={it.purpose === 'other' ? 'What for? e.g. excursion' : 'Note (optional)'} value={it.description || ''} onChange={(e) => set(i, 'description', e.target.value)} aria-label={`${PURPOSES[it.purpose]} note`} />
          <input disabled={disabled} inputMode="numeric" placeholder="₦" value={it.amount ? Number(it.amount).toLocaleString('en-NG') : ''} onChange={(e) => set(i, 'amount', e.target.value.replace(/[^\d]/g, ''))} aria-label={`${PURPOSES[it.purpose]} amount`} />
          {!disabled && <button type="button" className="link danger" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove">✕</button>}
        </div>
      ))}
      {items.length > 0 && Number(total) > 0 && (
        <p className={`note ${fees < 0 ? 'bad-text' : ''}`} style={{ textAlign: 'left', margin: '4px 0 0' }}>
          {fees < 0 ? `The parts add up to ${naira(-fees)} more than the amount received.` : <>School fees: <b>{naira(fees)}</b></>}
        </p>
      )}
    </div>
  );
}

