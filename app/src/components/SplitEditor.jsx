import React, { useState } from 'react';
import { PURPOSES, naira } from '../lib/messages.js';
import { splitOf, splitProblem } from '../lib/split.js';

const EXTRA = ['uniform', 'lesson', 'books', 'other'];

export { splitOf, splitProblem };

export default function SplitEditor({ total, items, onChange, disabled }) {
  const [focus, setFocus] = useState(-1); // the row just added: its amount box gets the cursor
  const split = splitOf(total, items);
  const { fees } = split;
  const set = (i, k, v) => onChange(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  return (
    <div className="split">
      <div className="split-head">Part of it for something else? <span className="muted">The rest counts as school fees.</span></div>
      <div className="chips">
        {EXTRA.map((p) => <button key={p} type="button" className="chip" disabled={disabled} onClick={() => { onChange([...items, { purpose: p, amount: '', description: '' }]); setFocus(items.length); }}>＋ {PURPOSES[p]}</button>)}
      </div>
      {items.map((it, i) => (
        <div key={i} className="split-row">
          <b>{PURPOSES[it.purpose]}</b>
          <input className="split-amount" disabled={disabled} inputMode="numeric" placeholder="Amount ₦" autoFocus={focus === i}
            value={it.amount ? Number(it.amount).toLocaleString('en-NG') : ''} onChange={(e) => set(i, 'amount', e.target.value.replace(/[^\d]/g, ''))} aria-label={`${PURPOSES[it.purpose]} amount`} />
          <input disabled={disabled} placeholder={it.purpose === 'other' ? 'What for? e.g. excursion' : 'Note (optional)'} value={it.description || ''} onChange={(e) => set(i, 'description', e.target.value)} aria-label={`${PURPOSES[it.purpose]} note`} />
          {!disabled && <button type="button" className="link danger" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove">✕</button>}
        </div>
      ))}
      {items.length > 0 && Number(total) > 0 && (
        <p className={`note ${fees < 0 ? 'bad-text' : ''}`} style={{ textAlign: 'left', margin: '4px 0 0' }}>
          {fees < 0 ? `The parts add up to ${naira(-fees)} more than the amount received.`
            : <>School fees: <b>{naira(fees)}</b>{split.items.map((x) => <span key={`${x.purpose}${x.amount}`}> · {PURPOSES[x.purpose]}: <b>{naira(x.amount)}</b></span>)}</>}
          {split.missing.length > 0 && <><br /><span className="bad-text">Type the amount for {split.missing.join(', ').toLowerCase()}.</span></>}
        </p>
      )}
    </div>
  );
}

