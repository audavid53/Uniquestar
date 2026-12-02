import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, naira, fullName, waLink } from '../supabase.js';

const RESUME_PCT = 60; // fee schedule: at least 60% paid before resuming classes

export default function Fees({ ctx }) {
  const { classes, currentTerm: term, notify } = ctx;
  const [scope, setScope] = useState('school'); // 'school' or a class id
  const [rows, setRows] = useState(null);
  const [kids, setKids] = useState({});
  const [q, setQ] = useState('');
  const [show, setShow] = useState('owing');
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    let sq = supabase.from('students').select('id, family_id, surname, first_name, other_names, classes(name)').eq('active', true);
    if (scope !== 'school') sq = sq.eq('class_id', scope);
    const [st, fs] = await Promise.all([sq, supabase.from('fee_status').select('*').eq('term_id', term.id).order('surname')]);
    if (st.error || fs.error) return notify((st.error || fs.error).message);
    const byFam = {};
    for (const s of st.data) if (s.family_id) (byFam[s.family_id] ||= []).push(s);
    setKids(byFam);
    setRows(scope !== 'school' ? fs.data.filter((r) => byFam[r.family_id]) : fs.data);
  }, [scope, term.id, notify]);
  useEffect(() => { load(); }, [load]);

  const filters = {
    owing: (r) => r.balance > 0,
    below: (r) => r.pct_paid < RESUME_PCT,
    paid: (r) => r.balance <= 0,
    all: () => true,
  };
  const shown = useMemo(() => (rows || []).filter((r) => filters[show](r) && (!q ||
    `${r.surname} ${(kids[r.family_id] || []).map(fullName).join(' ')}`.toLowerCase().includes(q.toLowerCase()))),
  [rows, show, q, kids]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows) return <div className="loading">Loading…</div>;
  const due = rows.reduce((a, r) => a + Number(r.total_due), 0);
  const paid = rows.reduce((a, r) => a + Number(r.paid), 0);
  const count = (k) => rows.filter(filters[k]).length;

  return (
    <>
      <select className="select-big" value={scope} onChange={(e) => { setRows(null); setScope(e.target.value); }} aria-label="Class">
        <option value="school">Whole school</option>
        {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <div className="summary">
        <div><b>{naira(paid)}</b><span>paid of {naira(due)}</span>
          <div className="progress"><i style={{ width: `${due ? Math.min(100, (100 * paid) / due) : 0}%` }} /></div></div>
        <div><b>{naira(due - paid)}</b><span>still owed</span></div>
      </div>
      <input className="search" type="search" placeholder="🔍  Search a parent or child" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pills">
        {[['owing', 'Owing'], ['below', `Below ${RESUME_PCT}%`], ['paid', 'Paid'], ['all', 'All']].map(([k, l]) => (
          <button key={k} className={`pill ${show === k ? 'on' : ''}`} onClick={() => setShow(k)}>{l} ({count(k)})</button>
        ))}
      </div>
      <div className="card">
        {shown.length === 0 && <div className="empty">Nobody here.</div>}
        {shown.map((r) => (
          <div key={r.family_id} className="row" onClick={() => setOpen(r)}>
            <span className={`dot ${r.balance <= 0 ? 'ok' : r.pct_paid >= RESUME_PCT ? 'warn' : 'bad'}`} />
            <div className="main">
              <div className="name">{r.surname}</div>
              <div className="sub">{(kids[r.family_id] || []).map((k) => k.first_name || k.classes?.name).join(', ')}</div>
            </div>
            <div className="end"><b>{r.balance > 0 ? naira(r.balance) : 'Paid'}</b><div className="sub">{Math.round(r.pct_paid)}% paid</div></div>
          </div>
        ))}
      </div>
      {open && <Family ctx={ctx} row={open} kids={kids[open.family_id] || []} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load(); }} />}
    </>
  );
}

function Family({ ctx, row, kids, onClose, onChanged }) {
  const { notify, session, currentTerm: term } = ctx;
  const isAdmin = true; // only financial administrators reach this page
  const [payments, setPayments] = useState([]);
  const [family, setFamily] = useState(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Transfer');
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0, 10));
  const [editBill, setEditBill] = useState(false);
  const [bill, setBill] = useState({ fees_after_discount: row.fees_after_discount, discount: row.discount, brought_forward: row.brought_forward });

  useEffect(() => {
    supabase.from('payments').select('*').eq('family_id', row.family_id).eq('term_id', row.term_id).order('paid_on').then(({ data }) => setPayments(data || []));
    supabase.from('families').select('*').eq('id', row.family_id).maybeSingle().then(({ data }) => setFamily(data));
  }, [row]);

  async function record() {
    const amt = Number(amount);
    if (!(amt > 0)) return notify('Type the amount paid.');
    const { error } = await supabase.from('payments').insert({ family_id: row.family_id, term_id: row.term_id, amount: amt, paid_on: paidOn, method, recorded_by: session.user.id });
    if (error) return notify(error.message);
    notify(`${naira(amt)} recorded for ${row.surname}.`);
    onChanged();
  }
  async function undo(p) {
    if (!window.confirm(`Delete the payment of ${naira(p.amount)}?`)) return;
    const { error } = await supabase.from('payments').delete().eq('id', p.id);
    if (error) return notify(error.message);
    onChanged();
  }
  async function saveBill() {
    const { error } = await supabase.from('fee_bills').update({
      fees_after_discount: Number(bill.fees_after_discount) || 0, discount: Number(bill.discount) || 0, brought_forward: Number(bill.brought_forward) || 0,
    }).eq('family_id', row.family_id).eq('term_id', row.term_id);
    if (error) return notify(error.message);
    onChanged();
  }

  const names = kids.map((k) => k.first_name || k.surname).join(', ') || 'your child(ren)';
  const msg = `Dear Parent, this is a kind reminder from Unique Star International School. ${term.name} ${term.session} school fees for ${names}: total ${naira(row.total_due)}, paid ${naira(row.paid)}, balance ${naira(row.balance)}. Thank you.`;
  const phone = family?.mother_phone || family?.father_phone;

  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label="Family fees">
        <div className="grabber" />
        <div className="sheet-head"><h3>{row.surname} family</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="summary">
          <div><b>{naira(row.balance)}</b><span>balance</span></div>
          <div><b>{naira(row.paid)}</b><span>paid of {naira(row.total_due)}</span></div>
        </div>
        <p className="hello" style={{ margin: 0 }}>{kids.map((k) => `${fullName(k)} (${k.classes?.name})`).join(' · ')}</p>

        {row.balance > 0 && phone && (
          <a className="btn btn-gold" style={{ marginTop: 14 }} href={waLink(phone, msg)} target="_blank" rel="noreferrer">Send reminder on WhatsApp</a>
        )}
        {row.balance > 0 && family?.father_phone && family?.mother_phone && (
          <p className="note">Goes to the mother. <a href={waLink(family.father_phone, msg)} target="_blank" rel="noreferrer">Send to father instead</a></p>
        )}

        <div className="section-title">Payments this term</div>
        {payments.length === 0 && <p className="note" style={{ textAlign: 'left' }}>No payment yet.</p>}
        <table className="mini-table"><tbody>
          {payments.map((p) => (
            <tr key={p.id}><td>{new Date(p.paid_on).toLocaleDateString('en-GB')} · {p.method || ''}</td><td style={{ width: 'auto' }}><b>{naira(p.amount)}</b></td>
              {isAdmin && <td style={{ width: 40 }}><button className="link danger" onClick={() => undo(p)} aria-label="Delete payment">✕</button></td>}</tr>
          ))}
        </tbody></table>

        {isAdmin && (
          <>
            <div className="section-title">Record a payment</div>
            <label className="field"><span>Amount paid (₦)</span><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))} placeholder="e.g. 50000" /></label>
            <div className="two">
              <label className="field"><span>How</span><select value={method} onChange={(e) => setMethod(e.target.value)}><option>Transfer</option><option>Cash</option><option>POS</option></select></label>
              <label className="field"><span>Date</span><input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
            </div>
            <button className="btn btn-primary" onClick={record}>Save payment</button>
            <p className="note"><button className="link" onClick={() => setEditBill(!editBill)}>{editBill ? 'Hide bill' : 'Change the bill'}</button></p>
            {editBill && (
              <>
                <label className="field"><span>Fees after discount</span><input inputMode="numeric" value={bill.fees_after_discount} onChange={(e) => setBill({ ...bill, fees_after_discount: e.target.value })} /></label>
                <label className="field"><span>Discount given</span><input inputMode="numeric" value={bill.discount} onChange={(e) => setBill({ ...bill, discount: e.target.value })} /></label>
                <label className="field"><span>Owed from last term</span><input inputMode="numeric" value={bill.brought_forward} onChange={(e) => setBill({ ...bill, brought_forward: e.target.value })} /></label>
                <button className="btn btn-soft" onClick={saveBill}>Save bill</button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
