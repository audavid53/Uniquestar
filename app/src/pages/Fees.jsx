import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, naira, fullName, waLink } from '../supabase.js';

const RESUME_PCT = 60; // fee schedule: at least 60% paid before resuming classes

export default function Fees({ ctx }) {
  const { cls, isAdmin, terms, currentTerm, notify } = ctx;
  const [termId, setTermId] = useState(currentTerm?.id);
  const [scope, setScope] = useState(isAdmin ? 'all' : 'class');
  const [rows, setRows] = useState(null);
  const [kids, setKids] = useState({});
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    let studentsQ = supabase.from('students').select('id, family_id, surname, first_name, other_names, class_id, classes(name)').eq('active', true);
    if (scope === 'class') studentsQ = studentsQ.eq('class_id', cls.id);
    const [st, fs] = await Promise.all([studentsQ, supabase.from('fee_status').select('*').eq('term_id', termId).order('surname')]);
    if (st.error || fs.error) return notify((st.error || fs.error).message);
    const byFam = {};
    for (const s of st.data) if (s.family_id) (byFam[s.family_id] ||= []).push(s);
    setKids(byFam);
    setRows(scope === 'class' ? fs.data.filter((r) => byFam[r.family_id]) : fs.data);
  }, [scope, cls.id, termId, notify]);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (rows || []).filter((r) =>
    (!status || r.status === status || (status === 'below' && r.pct_paid < RESUME_PCT)) &&
    (!q || r.surname.toLowerCase().includes(q.toLowerCase()) ||
      (kids[r.family_id] || []).some((k) => fullName(k).toLowerCase().includes(q.toLowerCase())))), [rows, status, q, kids]);

  if (!rows) return <div className="loading">Loading fees…</div>;
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  const due = sum('total_due'); const paid = sum('paid');
  const term = terms.find((t) => t.id === termId);

  return (
    <>
      <div className="toolbar">
        <select value={termId} onChange={(e) => setTermId(e.target.value)} aria-label="Term">
          {terms.map((t) => <option key={t.id} value={t.id}>{t.name} {t.session}</option>)}
        </select>
        {isAdmin && (
          <div className="seg">
            <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>All families</button>
            <button className={scope === 'class' ? 'on' : ''} onClick={() => setScope('class')}>{cls.name}</button>
          </div>
        )}
      </div>
      <div className="stats">
        <div className="stat"><div className="k">Expected</div><div className="v">{naira(due)}</div></div>
        <div className="stat"><div className="k">Collected</div><div className="v">{naira(paid)}</div>
          <div className="bar"><i style={{ width: `${due ? Math.min(100, (100 * paid) / due) : 0}%` }} /></div></div>
        <div className="stat"><div className="k">Outstanding</div><div className="v">{naira(due - paid)}</div></div>
        <div className="stat"><div className="k">Families</div><div className="v">{rows.length}</div>
          <div className="muted">{rows.filter((r) => r.status === 'Paid').length} paid · {rows.filter((r) => r.pct_paid < RESUME_PCT).length} below {RESUME_PCT}%</div></div>
      </div>
      <div className="toolbar">
        <input type="search" placeholder="Search parent or child" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Any status</option><option>Unpaid</option><option>Part-paid</option><option>Paid</option>
          <option value="below">Below {RESUME_PCT}% (cannot resume)</option>
        </select>
      </div>
      {rows.length === 0 && <div className="empty">No fee bills for {term?.name} {term?.session} yet.</div>}
      <div className="card">
        {shown.map((r) => (
          <div key={r.family_id} className="list-item" onClick={() => setOpen(r)}>
            <div className="main">
              <div className="title">{r.surname}</div>
              <div className="meta">{(kids[r.family_id] || []).map((k) => `${k.first_name || '?'} (${k.classes?.name})`).join(', ') || '—'}</div>
            </div>
            <div className="num">
              <div><b>{naira(r.balance)}</b></div>
              <span className={`chip ${r.status === 'Paid' ? 'ok' : r.status === 'Part-paid' ? 'warn' : 'bad'}`}>{r.status} · {Math.round(r.pct_paid)}%</span>
            </div>
          </div>
        ))}
      </div>
      {open && <FamilyFees ctx={ctx} row={open} kids={kids[open.family_id] || []} term={term}
        onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load(); }} />}
    </>
  );
}

function FamilyFees({ ctx, row, kids, term, onClose, onChanged }) {
  const { isAdmin, notify, session } = ctx;
  const [payments, setPayments] = useState([]);
  const [family, setFamily] = useState(null);
  const [pay, setPay] = useState({ amount: '', paid_on: new Date().toISOString().slice(0, 10), method: 'Transfer', reference: '' });
  const [bill, setBill] = useState({ fees_after_discount: row.fees_after_discount, discount: row.discount, brought_forward: row.brought_forward });

  useEffect(() => {
    supabase.from('payments').select('*').eq('family_id', row.family_id).eq('term_id', row.term_id).order('paid_on')
      .then(({ data }) => setPayments(data || []));
    supabase.from('families').select('*').eq('id', row.family_id).maybeSingle().then(({ data }) => setFamily(data));
  }, [row]);

  async function record() {
    const amount = Number(pay.amount);
    if (!(amount > 0)) return notify('Enter an amount.');
    const { error } = await supabase.from('payments').insert({ ...pay, amount, family_id: row.family_id, term_id: row.term_id, recorded_by: session.user.id });
    if (error) return notify(error.message);
    notify(`Recorded ${naira(amount)} for ${row.surname}.`);
    onChanged();
  }
  async function delPayment(p) {
    if (!window.confirm(`Delete payment of ${naira(p.amount)}?`)) return;
    const { error } = await supabase.from('payments').delete().eq('id', p.id);
    if (error) return notify(error.message);
    onChanged();
  }
  async function saveBill() {
    const { error } = await supabase.from('fee_bills').update({
      fees_after_discount: Number(bill.fees_after_discount) || 0, discount: Number(bill.discount) || 0, brought_forward: Number(bill.brought_forward) || 0,
    }).eq('family_id', row.family_id).eq('term_id', row.term_id);
    if (error) return notify(error.message);
    notify('Bill updated.');
    onChanged();
  }

  const msg = `Dear Parent, this is a reminder from Unique Star International School. ${term?.name} ${term?.session} fees for ${kids.map((k) => k.first_name || k.surname).join(', ') || 'your child(ren)'}: total ${naira(row.total_due)}, paid ${naira(row.paid)}, balance ${naira(row.balance)}. Thank you.`;

  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label="Family fees">
        <div className="sheet-head"><h3>{row.surname} family</h3><button className="close" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="stats">
          <div className="stat"><div className="k">Total due</div><div className="v">{naira(row.total_due)}</div>
            <div className="muted">Fees {naira(row.fees_after_discount)} + b/f {naira(row.brought_forward)} · discount {naira(row.discount)}</div></div>
          <div className="stat"><div className="k">Paid</div><div className="v">{naira(row.paid)}</div></div>
          <div className="stat"><div className="k">Balance</div><div className="v">{naira(row.balance)}</div></div>
        </div>
        <h3>Children</h3>
        {kids.length ? kids.map((k) => <div key={k.id} className="muted">• {fullName(k)} — {k.classes?.name}</div>) : <div className="muted">Not visible to you.</div>}
        <div className="toolbar" style={{ marginTop: 10 }}>
          {waLink(family?.father_phone) && <a className="chip" href={waLink(family.father_phone, msg)} target="_blank" rel="noreferrer">Remind father on WhatsApp</a>}
          {waLink(family?.mother_phone) && <a className="chip" href={waLink(family.mother_phone, msg)} target="_blank" rel="noreferrer">Remind mother on WhatsApp</a>}
        </div>

        <h3 style={{ marginTop: 14 }}>Payments</h3>
        {payments.length === 0 && <div className="muted">No payments yet.</div>}
        {payments.map((p) => (
          <div key={p.id} className="list-item" style={{ cursor: 'default' }}>
            <div className="main"><div className="title">{naira(p.amount)}</div><div className="meta">{p.paid_on} · {p.method || ''} {p.reference || ''}</div></div>
            {isAdmin && <button className="linkish" onClick={() => delPayment(p)}>Delete</button>}
          </div>
        ))}

        {isAdmin && (
          <>
            <h3 style={{ marginTop: 14 }}>Record payment</h3>
            <div className="grid2">
              <label className="field"><span>Amount (₦)</span><input inputMode="numeric" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value.replace(/[^\d.]/g, '') })} /></label>
              <label className="field"><span>Date</span><input type="date" value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></label>
              <label className="field"><span>Method</span>
                <select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option>Transfer</option><option>Cash</option><option>POS</option><option>Cheque</option></select></label>
              <label className="field"><span>Reference</span><input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></label>
            </div>
            <button className="btn btn-primary" onClick={record}>Record payment</button>

            <h3 style={{ marginTop: 18 }}>Bill</h3>
            <div className="grid2">
              <label className="field"><span>Fees after discount</span><input inputMode="numeric" value={bill.fees_after_discount} onChange={(e) => setBill({ ...bill, fees_after_discount: e.target.value })} /></label>
              <label className="field"><span>Discount</span><input inputMode="numeric" value={bill.discount} onChange={(e) => setBill({ ...bill, discount: e.target.value })} /></label>
              <label className="field"><span>Brought forward</span><input inputMode="numeric" value={bill.brought_forward} onChange={(e) => setBill({ ...bill, brought_forward: e.target.value })} /></label>
            </div>
            <button className="btn btn-ghost" onClick={saveBill}>Update bill</button>
          </>
        )}
      </div>
    </div>
  );
}
