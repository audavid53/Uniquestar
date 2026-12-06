import React, { useEffect, useMemo, useState } from 'react';
import { familyBill, neighbourTerm } from '../lib/fees.js';
import { PURPOSES, familyVars, itemLabel, naira, paymentVars, renderTemplate } from '../lib/messages.js';
import { wa } from '../lib/financeData.js';
import SplitEditor, { splitOf, splitProblem } from './SplitEditor.jsx';

/**
 * The proprietress checks a payment, previews the parent's confirmation and sends it.
 * Opened from her WhatsApp link (token) or by an admin in the app (claimId).
 */
export default function ConfirmPayment({ token, claimId, onDone }) {
  const who = token ? { token } : { claim_id: claimId };
  const [view, setView] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const [form, setForm] = useState(null);
  const [edited, setEdited] = useState(null); // message text once she changes it by hand
  const [items, setItems] = useState([]); // parts that are not school fees
  const [instructions, setInstructions] = useState('');

  async function load() {
    try {
      const v = await wa({ action: 'claim.get', ...who });
      setView(v);
      setItems((v.claim.items || []).map((i) => ({ ...i, amount: String(Math.round(Number(i.amount))), description: i.description || '' })));
      setForm({
        amount: String(Math.round(Number(v.claim.amount || 0))), method: v.claim.method || 'Transfer',
        paid_on: v.claim.paid_on || new Date().toISOString().slice(0, 10), reference: v.claim.reference || '',
        payoff_date: v.claim.payoff_date || v.settings.payoff_date || v.settings.resumption_date || '', carry_forward: !!v.claim.carry_forward,
        both: true,
      });
      setErr('');
    } catch (e) { setErr(e.message); }
  }
  useEffect(() => { load(); }, [token, claimId]); // eslint-disable-line react-hooks/exhaustive-deps

  const numbers = useMemo(() => {
    if (!view?.status || !form) return null;
    const amount = Number(form.amount) || 0;
    // only the school fees part moves the fees balance; uniform, lesson and books are listed in the message
    const split = splitOf(amount, items);
    const fees = Math.max(0, split.fees);
    // a payment already recorded is in the tracker with the split it was saved with
    const savedFees = Math.max(0, Number(view.claim.amount || 0) - (view.claim.items || []).reduce((a, i) => a + Number(i.amount), 0));
    const paidBefore = Number(view.status.paid) - (view.claim.recorded ? savedFees : 0);
    const bill = { fees_after_discount: view.status.fees_after_discount, brought_forward: view.status.brought_forward };
    return { amount, items: split.items, over: split.fees < 0, problem: splitProblem(split), fees, before: familyBill({ bill, paid: paidBefore }), after: familyBill({ bill, paid: paidBefore + fees }) };
  }, [view, form, items]);

  const draft = useMemo(() => {
    if (!numbers) return '';
    const prev = neighbourTerm(view.terms || [], view.term, -1);
    const next = neighbourTerm(view.terms || [], view.term, 1);
    const base = familyVars({
      family: view.family, to: view.family.to, children: view.children.map((c) => ({ first_name: c.first_name, className: c.class })),
      term: view.term, previousTerm: prev, nextTerm: next, settings: { ...view.settings, payoff_date: form.payoff_date },
    });
    const current = (view.terms || []).find((t) => t.is_current);
    const vars = paymentVars(base, { amount: numbers.amount, items: numbers.items, after: numbers.after, before: numbers.before,
      payoffDate: form.payoff_date, carryForward: form.carry_forward, nextTerm: base.next_term,
      feesTermIsCurrent: !current || current.id === view.term?.id,
      paidOn: form.paid_on, resumption: view.settings?.resumption_date, term: view.term || {} });
    return renderTemplate(view.template, vars);
  }, [numbers, view, form]);
  const message = edited ?? draft;

  async function confirm(resend = false) {
    if (numbers.problem) { setErr(numbers.problem); return; }
    setBusy('Recording and sending…');
    try {
      const r = await wa({
        action: 'claim.approve', ...who, resend, message, amount: numbers.amount, method: form.method, paid_on: form.paid_on,
        reference: form.reference, payoff_date: form.payoff_date || null, carry_forward: form.carry_forward,
        expected_balance: numbers.after.balance, items: numbers.items.map(({ purpose, amount, description }) => ({ purpose, amount, description: description || null })), both: form.both,
      });
      if (r.changed) { setErr(r.error); await load(); setEdited(null); } else setResult(r);
      if (!r.changed) onDone?.(r);
    } catch (e) { setErr(e.message); }
    setBusy('');
  }
  /** Gemini rewrites the message to her instructions, keeping every figure. */
  async function rewrite() {
    setBusy('Rewriting…');
    try { setEdited((await wa({ action: 'ai.confirmation', ...who, draft: message, instructions })).text || message); setErr(''); } catch (e) { setErr(e.message); }
    setBusy('');
  }
  async function reject() {
    const note = window.prompt('Not received — add a note for the office (optional):', '');
    if (note === null) return;
    setBusy('Saving…');
    try { await wa({ action: 'claim.reject', ...who, note }); setResult({ rejected: true }); onDone?.({ rejected: true }); } catch (e) { setErr(e.message); }
    setBusy('');
  }

  if (!view) return err ? <div className="empty">{err}</div> : <div className="loading">Loading…</div>;
  const c = view.claim;
  const done = result || ['sent'].includes(c.status);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  if (done) {
    const text = result?.rejected ? null : (c.confirmation_text || message);
    return (
      <div className="confirm">
        <div className={`banner ${result?.rejected ? 'bad' : result?.sent === false ? 'warn' : 'ok'}`}>
          {result?.rejected ? 'Marked as not received. The office has been told.'
            : result?.sent === false ? result.error
              : result?.already ? 'This payment was already confirmed.'
                : `Payment confirmed and the message sent to ${result?.sent_to?.length ? result.sent_to.join(' and ') : 'the parent'} ✓`}
        </div>
        {result?.warning && <div className="banner warn">{result.warning}</div>}
        {result?.sent === false && <button className="btn btn-primary" disabled={!!busy} onClick={() => confirm(true)}>{busy || 'Try sending again'}</button>}
        {text && <><div className="section-title">Message sent</div><pre className="wa-bubble">{text}</pre></>}
        {numbers && !result?.rejected && <p className="note">Balance now {naira(Math.max(0, result?.balance ?? numbers.after.balance))}</p>}
      </div>
    );
  }
  if (c.status === 'rejected') return <div className="empty">This payment was marked as not received.</div>;

  return (
    <div className="confirm">
      <h3 className="confirm-title">{view.family.surname} family</h3>
      <p className="hello" style={{ margin: '0 0 10px' }}>{view.children.map((k) => `${k.name} (${k.class})`).join(' · ')}</p>
      {err && <div className="banner bad">{err}</div>}
      {c.warnings?.map((w) => <div key={w} className="banner warn">⚠️ {w}</div>)}

      <div className="summary">
        <div><b>{naira(numbers?.amount)}</b><span>{c.source === 'whatsapp' ? 'sent on WhatsApp' : 'recorded at the office'}</span></div>
        <div><b>{naira(Math.max(0, numbers?.after.balance ?? 0))}</b><span>balance after this</span></div>
      </div>
      {numbers?.items.length > 0 && <p className="note" style={{ textAlign: 'left' }}>Only the school fees part ({naira(numbers.fees)}) counts towards the fees balance; {numbers.items.map(itemLabel).join(', ')} are recorded separately.</p>}
      {numbers?.before.outstandingLeft > 0 && (
        <p className="hello">Last term outstanding: <b>{naira(numbers.before.outstandingLeft)}</b>{numbers.after.outstandingLeft === 0 ? ' — cleared by this payment ✓' : ` — ${naira(numbers.after.outstandingLeft)} still unpaid`}</p>
      )}

      {view.receipt_url && (
        /\.pdf(\?|$)/i.test(view.receipt_url)
          ? <a className="btn btn-soft" href={view.receipt_url} target="_blank" rel="noreferrer">Open the receipt (PDF)</a>
          : <a href={view.receipt_url} target="_blank" rel="noreferrer"><img className="receipt" src={view.receipt_url} alt="Payment receipt" /></a>
      )}
      {(c.message_text || c.summary) && (
        <div className="card pad" style={{ marginTop: 10 }}>
          {c.message_text && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>“{c.message_text}”</p>}
          {c.summary && <p className="note" style={{ textAlign: 'left' }}>{c.sender_name || c.sender_phone}: {c.summary}</p>}
        </div>
      )}

      <div className="section-title">Payment</div>
      <div className="two">
        <label className="field"><span>Amount (₦)</span><input inputMode="numeric" value={form.amount} onChange={(e) => { setForm({ ...form, amount: e.target.value.replace(/[^\d]/g, '') }); }} disabled={c.recorded} /></label>
        <label className="field"><span>Date paid</span><input type="date" value={form.paid_on} onChange={set('paid_on')} disabled={c.recorded} /></label>
      </div>
      <div className="choice" style={{ marginBottom: 16 }}>
        {['Transfer', 'Cash', 'POS'].map((m) => <button key={m} className={form.method === m ? 'on' : ''} disabled={c.recorded} onClick={() => setForm({ ...form, method: m })}>{m}</button>)}
      </div>
      <SplitEditor total={form.amount} items={items} onChange={(v) => { setItems(v); setEdited(null); }} />
      {numbers?.items.length > 0 && numbers.fees > 0 && <p className="note" style={{ textAlign: 'left', marginTop: 4 }}>The confirmation names each part.</p>}
      {numbers?.after.balance > 0 && (
        <>
          <label className="field"><span>Parent should clear the balance by</span><input type="date" value={form.payoff_date} onChange={set('payoff_date')} /></label>
          <label className="check"><input type="checkbox" checked={form.carry_forward} onChange={set('carry_forward')} /> Say the remaining balance moves to {neighbourTerm(view.terms || [], view.term, 1)?.name || 'next term'}'s fees</label>
        </>
      )}

      <div className="section-title">Message to the parent {edited !== null && <button className="link" onClick={() => setEdited(null)}>· undo my changes</button>}</div>
      <textarea className="wa-edit" value={message} onChange={(e) => setEdited(e.target.value)} rows={Math.min(22, message.split('\n').length + 2)} />
      <div className="rewrite">
        <input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Instructions, e.g. warmer, mention the uniform is ready" />
        <button className="btn btn-soft" disabled={!!busy || !message.trim()} onClick={rewrite}>{busy === 'Rewriting…' ? 'Writing…' : '✨ Rewrite'}</button>
      </div>
      {!view.family.has_phone && <p className="note">This family has no WhatsApp number: the payment will be recorded but no message can be sent.</p>}
      {view.recipients?.length > 0 && (
        <p className="note" style={{ textAlign: 'left' }}>
          Goes to {(form.both ? view.recipients : view.recipients.slice(0, 1)).map((r) => `${r.name} (…${r.ending})`).join(', then ')}
          {form.both && view.recipients.length > 1 ? ' — each greeted by their own name.' : '.'}
        </p>
      )}
      {view.recipients?.length > 1 && <label className="check"><input type="checkbox" checked={form.both} onChange={set('both')} /> Send to both parents, one after the other</label>}

      <button className="btn btn-primary" style={{ marginTop: 14 }} disabled={!!busy || !(numbers?.amount > 0) || numbers?.over} onClick={() => confirm(false)}>
        {busy || '✓ Confirm payment and send'}
      </button>
      <button className="btn btn-soft" style={{ marginTop: 10 }} disabled={!!busy} onClick={reject}>✗ This money has not come in</button>
    </div>
  );
}
