import React, { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { naira } from '../lib/messages.js';
import { ACTIONS, MIN_TERMS_FOR_EXCELLENT, SERIOUS_BALANCE_PCT, actionAllowed, guidance } from '../lib/credit.js';

/** "92 · Excellent" */
export function CreditChip({ credit, long }) {
  if (!credit) return null;
  return <span className={`tag credit ${credit.band.tone}`} title="Parent credit score">★ {credit.score}{long ? ` · ${credit.band.label}` : ''}</span>;
}

/** Shown at the top of a family before anyone acts on what they owe. */
export function CreditBanner({ credit, balance, onOpen }) {
  if (!credit) return null;
  return (
    <button className={`banner ${credit.band.tone} tap credit-banner`} onClick={onOpen}>
      <b>Credit score {credit.score} · {credit.band.label}</b>
      <span>{guidance(credit, balance)}</span>
    </button>
  );
}

const fmtDay = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const PROMISE = { kept: ['Kept', 'ok'], broken: ['Broken', 'bad'], pending: ['Not yet due', ''] };

export default function CreditPanel({ ctx, row, credit, prior, onChanged }) {
  const { notify, isSuper } = ctx;
  const [log, setLog] = useState([]);
  const [action, setAction] = useState('reminder');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState({ prior_on_time: prior?.prior_on_time ?? 0, prior_late: prior?.prior_late ?? 0, prior_defaulted: prior?.prior_defaulted ?? 0, note: prior?.note ?? '' });

  async function loadLog() {
    const { data } = await supabase.from('fee_actions').select('*').eq('family_id', row.family_id).order('created_at', { ascending: false }).limit(30);
    setLog(data || []);
  }
  useEffect(() => { loadLog(); }, [row.family_id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!credit) return <p className="note">No score for this family yet.</p>;
  const allowed = actionAllowed(action, credit);
  const balance = Math.max(0, Number(row.balance));

  async function record() {
    if (!allowed && reason.trim().length < 10) return notify('Write why this action is needed despite the credit score.');
    if (ACTIONS[action].severe && !window.confirm(`Record "${ACTIONS[action].label}" for the ${row.surname} family?`)) return;
    setBusy(true);
    const { error } = await supabase.from('fee_actions').insert({
      family_id: row.family_id, term_id: row.term_id, action, score: credit.score, band: credit.band.key,
      balance, within_policy: allowed, override_reason: allowed ? null : reason.trim(), note: note.trim() || null,
    });
    setBusy(false);
    if (error) return notify(error.message);
    notify('Action recorded ✓');
    setNote(''); setReason('');
    loadLog();
  }
  async function remove(a) {
    if (!window.confirm('Delete this record?')) return;
    const { error } = await supabase.from('fee_actions').delete().eq('id', a.id);
    if (error) return notify(error.message);
    loadLog();
  }
  async function saveRecord() {
    const n = (v) => Math.max(0, parseInt(v, 10) || 0);
    const { error } = await supabase.from('family_credit').upsert({
      family_id: row.family_id, prior_on_time: n(rec.prior_on_time), prior_late: n(rec.prior_late),
      prior_defaulted: n(rec.prior_defaulted), note: rec.note.trim() || null, updated_by: ctx.session.user.id,
    });
    if (error) return notify(error.message);
    notify('Record saved ✓ — score updated');
    onChanged();
  }
  const setN = (k) => (e) => setRec({ ...rec, [k]: e.target.value.replace(/\D/g, '') });

  return (
    <>
      <div className={`card pad credit-card ${credit.band.tone}`}>
        <div className="credit-score"><b>{credit.score}</b><span>/ 100</span><em>{credit.band.label}</em></div>
        <p style={{ margin: '6px 0 0' }}>{guidance(credit, balance)}</p>
        {credit.capped && <p className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>Excellent needs at least {MIN_TERMS_FOR_EXCELLENT} terms on record — add the family's record from before the app below.</p>}
      </div>

      <div className="card pad">
        {credit.parts.map((p) => (
          <div key={p.key} className="credit-part">
            <div className="score-top"><span>{p.label}</span><b>{Math.round(p.points)} / {p.max}</b></div>
            <div className="progress"><i style={{ width: `${(100 * p.points) / p.max}%` }} /></div>
            <small className="muted">{p.reason}</small>
          </div>
        ))}
      </div>

      <div className={`banner ${credit.severeAllowed ? 'bad' : 'ok'}`} style={{ display: 'block' }}>
        {credit.severeAllowed
          ? <>Withholding privileges or a fee drive <b>may be considered</b>: serious and persistent default ({credit.persistent.join(', ')}; {credit.balancePct}% of the fees unpaid).</>
          : <>Withholding privileges or a fee drive is <b>not allowed</b> for this family: {credit.severeBlockedBecause.join('; ')}.</>}
      </div>

      <div className="section-title">Record an action</div>
      <label className="field"><span>Action</span>
        <select value={action} onChange={(e) => setAction(e.target.value)}>
          {Object.entries(ACTIONS).map(([k, a]) => <option key={k} value={k}>{a.label}{actionAllowed(k, credit) ? '' : ' — not allowed by the score'}</option>)}
        </select>
      </label>
      <label className="field"><span>Note (optional)</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Spoke to the mother, paying Friday" /></label>
      {!allowed && (isSuper ? (
        <label className="field"><span>Why go outside the credit-score policy? (super admin)</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} style={{ minHeight: 70 }} placeholder="This is kept with the record." /></label>
      ) : (
        <p className="error" style={{ textAlign: 'left' }}>The credit score does not allow this for the {row.surname} family. Only a super admin can override it, with a written reason.</p>
      ))}
      <button className="btn btn-soft" disabled={busy || (!allowed && !isSuper)} onClick={record}>Record action</button>

      {credit.promises.length > 0 && (
        <>
          <div className="section-title">Promises</div>
          <table className="mini-table"><tbody>
            {credit.promises.map((p) => (
              <tr key={p.id}><td>{p.promised_amount ? naira(p.promised_amount) : 'A payment'} by {fmtDay(p.promised_on)}</td>
                <td style={{ width: 'auto' }}><span className={`tag ${PROMISE[p.status][1]}`}>{PROMISE[p.status][0]}</span></td></tr>
            ))}
          </tbody></table>
        </>
      )}

      <div className="section-title">Actions taken</div>
      {!log.length && <p className="note" style={{ textAlign: 'left' }}>None recorded.</p>}
      <div className="timeline">
        {log.map((a) => (
          <div key={a.id} className="tl note-item">
            <small>{new Date(a.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · score {a.score ?? '–'} {a.band || ''} · balance {naira(a.balance)}
              {isSuper && <button className="link danger" style={{ marginLeft: 8, padding: 0 }} onClick={() => remove(a)}>Delete</button>}</small>
            <div><b>{ACTIONS[a.action]?.label || a.action}</b>{a.note ? ` — ${a.note}` : ''}</div>
            {!a.within_policy && <div className="muted" style={{ fontSize: 13 }}>⚠ Outside the policy. Reason: {a.override_reason}</div>}
          </div>
        ))}
      </div>

      <div className="section-title">Record before the app</div>
      <p className="note" style={{ textAlign: 'left', marginTop: 0 }}>From the old ledgers: how this family paid in earlier terms. It counts in the payment history.</p>
      <div className="three">
        <label className="field"><span>Terms paid on time</span><input inputMode="numeric" value={rec.prior_on_time} onChange={setN('prior_on_time')} /></label>
        <label className="field"><span>Paid, but late</span><input inputMode="numeric" value={rec.prior_late} onChange={setN('prior_late')} /></label>
        <label className="field"><span>Mostly unpaid</span><input inputMode="numeric" value={rec.prior_defaulted} onChange={setN('prior_defaulted')} /></label>
      </div>
      <label className="field"><span>Note</span><input value={rec.note} onChange={(e) => setRec({ ...rec, note: e.target.value })} placeholder="e.g. Always paid in full since 2021" /></label>
      <button className="btn btn-soft" onClick={saveRecord}>Save record</button>
      <p className="note">Serious measures need a Poor score, a balance of {SERIOUS_BALANCE_PCT}% or more of the fees, and a pattern of default.</p>
    </>
  );
}
