import React, { useEffect, useMemo, useState } from 'react';
import { supabase, fullName, waLink } from '../supabase.js';
import { RESUME_PCT, ago, discountedBill, followUpOrder } from '../lib/fees.js';
import { PURPOSES, familyVars, forRecipient, itemLabel, naira, recipients, renderTemplate, titleCase } from '../lib/messages.js';
import { billFor, childrenOf, feesTermId, loadSettings, termWord, useFinance, wa } from '../lib/financeData.js';
import { blobToBase64, feesBreakdownPdf, makePdf } from '../lib/pdf.js';
import { saveBlob } from '../lib/docx.js';
import ConfirmPayment from '../components/ConfirmPayment.jsx';
import { CatchUpButton, ReceiptUpload } from '../components/WhatsAppCatchUp.jsx';
import SplitEditor, { splitOf, splitProblem } from '../components/SplitEditor.jsx';
import CreditPanel, { CreditBanner, CreditChip } from '../components/CreditPanel.jsx';

const VIEWS = [
  ['follow', 'Follow up'], ['lastterm', 'Owe last term'], ['below', `Below ${RESUME_PCT}%`], ['serious', '⚠ Serious default'],
  ['owing', 'Owing'], ['paid', 'Paid'], ['all', 'All'], ['whatsapp', '📥 WhatsApp payments'],
];

export default function Finance({ ctx }) {
  const { terms, notify } = ctx;
  const [settings, setSettings] = useState(null);
  const [termId, setTermId] = useState(null);
  const [view, setView] = useState('follow');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null); // family_id
  const [paying, setPaying] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    loadSettings().then(async (s) => { setSettings(s); setTermId(await feesTermId(s, terms)); }).catch((e) => notify(e.message));
  }, [terms, notify]);
  const { data, error, reload } = useFinance(termId, terms);

  const filters = {
    follow: null,
    lastterm: (r) => Number(r.outstanding_left) > 0,
    below: (r) => Number(r.balance) > 0 && Number(r.pct_paid) < RESUME_PCT,
    serious: (r) => Number(r.balance) > 0 && !!data?.credit[r.family_id]?.severeAllowed,
    owing: (r) => Number(r.balance) > 0,
    paid: (r) => Number(r.balance) <= 0,
    all: () => true,
  };
  const shown = useMemo(() => {
    if (!data || view === 'whatsapp') return [];
    const base = view === 'follow' ? followUpOrder(data.rows) : data.rows.filter(filters[view]);
    if (view === 'lastterm') base.sort((a, b) => b.outstanding_left - a.outstanding_left);
    if (view === 'serious') base.sort((a, b) => data.credit[a.family_id].score - data.credit[b.family_id].score);
    if (!q) return base;
    const needle = q.toLowerCase();
    return base.filter((r) => `${r.surname} ${(data.kids[r.family_id] || []).map(fullName).join(' ')}`.toLowerCase().includes(needle));
  }, [data, view, q]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <div className="empty">{error}</div>;
  if (!data || !settings) return <div className="loading">Loading…</div>;

  const due = sum(data.rows, 'total_due');
  const paid = sum(data.rows, 'paid');
  const lastTermLeft = sum(data.rows, 'outstanding_left');
  const lastTermFamilies = data.rows.filter((r) => Number(r.outstanding_left) > 0).length;
  const lastTermBilled = sum(data.rows, 'brought_forward');
  const waiting = data.claims.length;
  const count = (k) => (k === 'follow' ? followUpOrder(data.rows).length : k === 'whatsapp' ? waiting : data.rows.filter(filters[k]).length);
  const prevWord = termWord(data.previousTerm) || 'Last term';

  async function exportList() {
    const rows = shown.length ? shown : data.rows;
    const title = `${VIEWS.find(([k]) => k === view)?.[1] || 'Fees'} — ${termWord(data.term)} ${data.term?.session}`;
    const body = [
      ['#', 'Family', 'Children', 'Phone', `${prevWord} left`, 'Paid', 'Balance'].map((t) => ({ text: t, style: 'th' })),
      ...rows.map((r, i) => {
        const f = data.families[r.family_id] || {};
        return [String(i + 1), r.surname, childrenOf(data, r.family_id).map((k) => `${titleCase(k.first_name)} (${k.className})`).join(', '),
          f.mother_phone || f.father_phone || '', Number(r.outstanding_left) ? naira(r.outstanding_left) : '', naira(r.paid),
          { text: naira(Math.max(0, r.balance)), bold: true }];
      }),
      [{ text: 'Total', colSpan: 4, bold: true }, {}, {}, {}, naira(sum(rows, 'outstanding_left')), naira(sum(rows, 'paid')), { text: naira(sum(rows, 'balance')), bold: true }],
    ];
    const blob = await makePdf([
      { text: title, style: 'title' },
      { text: `Printed ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · ${rows.length} families`, margin: [0, 0, 0, 10], color: '#666' },
      { table: { headerRows: 1, widths: [16, 70, '*', 70, 58, 52, 58], body }, fontSize: 8, layout: 'lightHorizontalLines' },
    ], { title, margins: [36, 136, 36, 50] });
    saveBlob(blob, `${title.replace(/[\\/:*?"<>|]/g, '-')}.pdf`);
  }

  return (
    <>
      <div className="term-row">
        <select value={termId} onChange={(e) => setTermId(e.target.value)} aria-label="Term">
          {terms.map((t) => <option key={t.id} value={t.id}>{t.name} {t.session}</option>)}
        </select>
        <button className="link" onClick={() => setShowSettings(true)}>⚙ Settings</button>
      </div>
      {!data.rows.length && <div className="empty">No bills for this term yet.</div>}
      {data.rows.length > 0 && (
        <>
          <div className="summary">
            <div><b>{naira(paid)}</b><span>collected of {naira(due)}</span>
              <div className="progress"><i style={{ width: `${due ? Math.min(100, (100 * paid) / due) : 0}%` }} /></div></div>
            <div><b>{naira(due - paid)}</b><span>still to collect</span></div>
          </div>
          {lastTermBilled > 0 && (
            <button className={`lastterm ${lastTermLeft ? '' : 'ok'}`} onClick={() => setView('lastterm')}>
              <span className="k">{prevWord} outstanding</span>
              <b>{naira(lastTermLeft)}</b>
              <span>{lastTermLeft ? `${lastTermFamilies} ${lastTermFamilies === 1 ? 'family' : 'families'} still owe · ${naira(lastTermBilled - lastTermLeft)} of ${naira(lastTermBilled)} cleared` : 'All cleared ✓'}</span>
            </button>
          )}
          {waiting > 0 && view !== 'whatsapp' && (
            <button className="banner warn tap" onClick={() => setView('whatsapp')}>📥 {waiting} payment{waiting === 1 ? '' : 's'} from WhatsApp to check →</button>
          )}
        </>
      )}

      <div className="pills">
        {VIEWS.map(([k, l]) => <button key={k} className={`pill ${view === k ? 'on' : ''}`} onClick={() => setView(k)}>{l} ({count(k)})</button>)}
      </div>

      {view === 'whatsapp' ? <Claims ctx={ctx} data={data} onChanged={reload} /> : (
        <>
          <input className="search" type="search" placeholder="🔍  Search a parent or child" value={q} onChange={(e) => setQ(e.target.value)} />
          {view === 'serious' && <p className="hello">The only families for whom withholding privileges or a fee drive may be considered: a Poor credit score, a serious balance and a pattern of default. Everyone else gets reminders, a call or a payment plan.</p>}
          {view === 'follow' && <p className="hello">Who to chase first: families who still owe {prevWord.toLowerCase()}, then those below {RESUME_PCT}%. Families who promised a date or were reminded in the last 3 days move down.</p>}
          <div className="card">
            {shown.length === 0 && <div className="empty">Nobody here.</div>}
            {shown.map((r) => <FamilyRow key={r.family_id} r={r} data={data} onOpen={() => setOpen(r.family_id)} prevWord={prevWord} />)}
          </div>
          {shown.length > 0 && <p className="note"><button className="link" onClick={exportList}>⬇ Download this list (PDF)</button></p>}
          <div className="fab fab-row">
            <button className="btn btn-primary" onClick={() => setPaying(true)}>＋ Record a payment</button>
            <ReceiptUpload notify={notify} className="btn btn-gold" label="📎 Upload receipt" onDone={() => { reload(); setView('whatsapp'); }} />
          </div>
        </>
      )}

      {open && <Family ctx={ctx} data={data} settings={settings} row={data.rows.find((r) => r.family_id === open)} onClose={() => setOpen(null)} onChanged={reload} />}
      {paying && <PickFamily data={data} onClose={() => setPaying(false)} onPick={(id) => { setPaying(false); setOpen(id); }} />}
      {showSettings && <Settings ctx={ctx} settings={settings} onClose={() => setShowSettings(false)} onSaved={(s) => { setSettings(s); setShowSettings(false); if (s.fees_term_id) setTermId(s.fees_term_id); }} />}
    </>
  );
}

const sum = (rows, k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);

function FamilyRow({ r, data, onOpen, prevWord }) {
  const bits = [];
  if (Number(r.outstanding_left) > 0) bits.push(<span key="o" className="tag bad">{prevWord}: {naira(r.outstanding_left)}</span>);
  if (r.promised_on) bits.push(<span key="p" className="tag">Promised {new Date(r.promised_on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>);
  if (r.last_reminded_at) bits.push(<span key="r" className="tag">Reminded {ago(r.last_reminded_at)}</span>);
  if (Number(r.claims_waiting)) bits.push(<span key="c" className="tag warn">Payment to check</span>);
  const credit = data.credit[r.family_id];
  if (credit && Number(r.balance) > 0) bits.unshift(<CreditChip key="s" credit={credit} long />);
  return (
    <div className="row" onClick={onOpen}>
      <span className={`dot ${r.balance <= 0 ? 'ok' : r.pct_paid >= RESUME_PCT ? 'warn' : 'bad'}`} />
      <div className="main">
        <div className="name">{r.surname}</div>
        <div className="sub">{(data.kids[r.family_id] || []).map((k) => k.first_name || k.classes?.name).join(', ')}</div>
        {bits.length > 0 && <div className="tags">{bits}</div>}
      </div>
      <div className="end"><b>{r.balance > 0 ? naira(r.balance) : 'Paid'}</b><div className="sub">{Math.round(r.pct_paid)}% paid</div></div>
    </div>
  );
}

function PickFamily({ data, onClose, onPick }) {
  const [q, setQ] = useState('');
  const list = data.rows.filter((r) => !q || `${r.surname} ${(data.kids[r.family_id] || []).map(fullName).join(' ')}`.toLowerCase().includes(q.toLowerCase())).slice(0, 30);
  return (
    <Sheet title="Record a payment — whose?" onClose={onClose}>
      <input className="search" autoFocus type="search" placeholder="🔍  Parent's surname or child's name" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="card">
        {list.map((r) => (
          <div key={r.family_id} className="row" onClick={() => onPick(r.family_id)}>
            <div className="main"><div className="name">{r.surname}</div><div className="sub">{(data.kids[r.family_id] || []).map((k) => `${k.first_name || ''} (${k.classes?.name})`).join(', ')}</div></div>
            <div className="end"><b>{naira(Math.max(0, r.balance))}</b></div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

export function Sheet({ title, onClose, children, wide }) {
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="grabber" />
        <div className="sheet-head"><h3>{title}</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ one family
function Family({ ctx, data, settings, row, onClose, onChanged }) {
  const { notify, session, isSuper } = ctx;
  const [payments, setPayments] = useState([]);
  const [items, setItems] = useState([]); // parts of the amount that are not school fees
  const [editing, setEditing] = useState(null);
  const [splitting, setSplitting] = useState(null);
  const [history, setHistory] = useState([]);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Transfer');
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [justPaid, setJustPaid] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [writing, setWriting] = useState(null); // instructions to start the message to the parent with
  const [tab, setTab] = useState('pay');
  const [busy, setBusy] = useState('');
  const family = data.families[row.family_id] || {};
  const calc = billFor(data, row);
  const kids = data.kids[row.family_id] || [];

  async function loadMore() {
    const [p, m, n] = await Promise.all([
      supabase.from('payments').select('*').eq('family_id', row.family_id).eq('term_id', row.term_id).order('paid_on'),
      supabase.from('wa_messages').select('id, created_at, direction, kind, body, file_name, file_path, status, error').eq('family_id', row.family_id).order('created_at', { ascending: false }).limit(30),
      supabase.from('fee_followups').select('*').eq('family_id', row.family_id).order('created_at', { ascending: false }).limit(30),
    ]);
    setPayments(p.data || []);
    setHistory([...(m.data || []).map((x) => ({ ...x, type: 'msg' })), ...(n.data || []).map((x) => ({ ...x, type: 'note' }))]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)));
  }
  useEffect(() => { loadMore(); }, [row.family_id, row.paid]); // eslint-disable-line react-hooks/exhaustive-deps

  const split = splitOf(amount, items);
  async function record() {
    const amt = Number(amount);
    if (!(amt > 0)) return notify('Type the amount paid.');
    if (splitProblem(split)) return notify(splitProblem(split));
    setBusy('Saving…');
    const group = crypto.randomUUID();
    const base = { family_id: row.family_id, term_id: row.term_id, paid_on: paidOn, method, reference: reference || null, recorded_by: session.user.id, group_id: group };
    const rows = [
      ...(split.fees > 0 ? [{ ...base, amount: split.fees, purpose: 'school_fees' }] : []),
      ...split.items.map((i) => ({ ...base, amount: i.amount, purpose: i.purpose, description: i.description || null })),
    ];
    const { data: saved, error } = await supabase.from('payments').insert(rows).select('*');
    setBusy('');
    if (error) return notify(error.message);
    notify(`${naira(amt)} ${method.toLowerCase()} recorded for ${row.surname}${split.items.length ? ` (${split.items.map(itemLabel).join(', ')} included)` : ''}.`);
    setAmount(''); setReference(''); setItems([]);
    setJustPaid(groupOf(saved));
    onChanged();
  }
  /** The parent's confirmation goes through the proprietress first (or a super admin confirms here). */
  async function confirmation(g, now) {
    setBusy('Preparing…');
    try {
      const fee = g.rows.find((p) => p.purpose === 'school_fees') || g.rows[0];
      const { data: claim, error } = await supabase.from('payment_claims').insert({
        source: 'office', family_id: row.family_id, term_id: row.term_id, amount: g.total, paid_on: fee.paid_on, method: fee.method,
        reference: fee.reference, payment_id: fee.id, group_id: fee.group_id || null, created_by: session.user.id, status: 'new',
        items: g.rows.filter((p) => p.purpose !== 'school_fees').map((p) => ({ purpose: p.purpose, amount: Number(p.amount), description: p.description })),
      }).select('id').single();
      if (error) throw error;
      if (now) setConfirming(claim.id);
      else { await wa({ action: 'claim.request', claim_id: claim.id }); notify(`Sent to ${settings.proprietress_name || 'the proprietress'} to approve ✓`); }
      setJustPaid(null);
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function undo(p) {
    if (!window.confirm(`Delete the ${PURPOSES[p.purpose]?.toLowerCase() || ''} payment of ${naira(p.amount)} on ${new Date(p.paid_on).toLocaleDateString('en-GB')}?`)) return;
    // confirmation requests waiting on this payment
    const waiting = (await supabase.from('payment_claims').select('id').in('status', ['new', 'awaiting_approval']).eq('family_id', p.family_id)
      .or(p.group_id ? `payment_id.eq.${p.id},group_id.eq.${p.group_id}` : `payment_id.eq.${p.id}`)).data || [];
    const { data: gone, error } = await supabase.from('payments').delete().eq('id', p.id).select('id');
    if (error) return notify(error.message);
    if (!gone?.length) return notify('This payment is confirmed. Only a super admin can delete it.');
    if (waiting.length) {
      // point them at what is left of the payment, or close them
      const left = p.group_id ? (await supabase.from('payments').select('id').eq('group_id', p.group_id).limit(1)).data || [] : [];
      await supabase.from('payment_claims').update(left.length ? { payment_id: left[0].id } : { status: 'rejected', note: 'Payment deleted at the office' })
        .in('id', waiting.map((c) => c.id));
    }
    if (justPaid?.rows.some((r) => r.id === p.id)) setJustPaid(null);
    loadMore();
    onChanged();
  }
  const groups = groupPayments(payments);

  return (
    <Sheet title={`${row.surname} family`} onClose={onClose}>
      <div className="summary">
        <div><b>{naira(Math.max(0, calc.balance))}</b><span>balance · {Math.round(calc.pct)}% paid</span></div>
        <div><b>{naira(calc.paid)}</b><span>paid of {naira(calc.grandTotal)}</span></div>
      </div>
      {calc.outstanding > 0 && (
        <div className={`banner ${calc.outstandingLeft ? 'bad' : 'ok'}`}>
          {termWord(data.previousTerm)} outstanding: {naira(calc.outstanding)} — {calc.outstandingLeft ? <b>{naira(calc.outstandingLeft)} still unpaid</b> : 'cleared ✓'}
        </div>
      )}
      <p className="hello" style={{ margin: '0 0 6px' }}>{kids.map((k) => `${fullName(k)} (${k.classes?.name})`).join(' · ')}</p>
      {calc.balance > 0 && tab !== 'credit' && <CreditBanner credit={data.credit[row.family_id]} balance={calc.balance} onOpen={() => setTab('credit')} />}

      <div className="pills">
        {[['pay', '💳 Payment'], ['remind', '💬 Remind'], ['breakdown', '📄 Breakdown'], ['credit', '★ Credit score'], ['history', '🕑 History'], ['bill', '✏️ Bill & contacts']].map(([k, l]) => (
          <button key={k} className={`pill ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'pay' && (
        <>
          {justPaid && (
            <div className="card pad">
              <b>Saved {naira(justPaid.total)} ✓</b>{justPaid.rows.length > 1 && <span className="muted"> · {justPaid.rows.map((p) => `${PURPOSES[p.purpose]} ${naira(p.amount)}`).join(' · ')}</span>}
              <p className="note" style={{ textAlign: 'left' }}>Send the parents a confirmation? It goes to {settings.proprietress_name || 'the proprietress'} first to approve, then to both parents.</p>
              <button className="btn btn-primary" disabled={!!busy} onClick={() => confirmation(justPaid, false)}>{busy || `Send to ${settings.proprietress_name || 'the proprietress'} to approve`}</button>
              {isSuper && <button className="btn btn-soft" style={{ marginTop: 8 }} disabled={!!busy} onClick={() => confirmation(justPaid, true)}>I am approving — preview and send now</button>}
              <button className="btn btn-soft" style={{ marginTop: 8 }} disabled={!!busy}
                onClick={() => setWriting(`Thank them for the ${naira(justPaid.total)} paid on ${new Date(justPaid.rows[0].paid_on).toLocaleDateString('en-GB')}; say the accountant will confirm it.`)}>✨ Write my own message to the parent</button>
              <p className="note"><button className="link" onClick={() => setJustPaid(null)}>Not now</button></p>
            </div>
          )}
          <label className="field"><span>Amount received (₦)</span><input className="big-amount" inputMode="numeric" value={amount ? Number(amount).toLocaleString('en-NG') : ''} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))} placeholder="0" /></label>
          <SplitEditor total={amount} items={items} onChange={setItems} />
          <div className="choice" style={{ marginBottom: 16 }}>
            {['Transfer', 'Cash', 'POS'].map((m) => <button key={m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>{m === 'Cash' ? '💵 Cash' : m === 'Transfer' ? '🏦 Transfer' : '💳 POS'}</button>)}
          </div>
          <div className="two">
            <label className="field"><span>Date</span><input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
            <label className="field"><span>{method === 'Cash' ? 'Receipt no. (optional)' : 'Reference (optional)'}</span><input value={reference} onChange={(e) => setReference(e.target.value)} /></label>
          </div>
          {split.fees > 0 && <p className="note" style={{ marginTop: -8, marginBottom: 12 }}>New school fees balance: <b>{naira(Math.max(0, calc.balance - split.fees))}</b>{calc.outstandingLeft > 0 && split.fees >= calc.outstandingLeft ? ` · clears ${termWord(data.previousTerm)}` : ''}</p>}
          <button className="btn btn-primary" disabled={!!busy} onClick={record}>{busy || 'Save payment'}</button>
          <button className="btn btn-soft" style={{ marginTop: 8 }} onClick={() => setWriting('')}>✨ Write a message to the parent</button>

          <div className="section-title">Money received this term</div>
          {groups.length === 0 && <p className="note" style={{ textAlign: 'left' }}>No payment yet.</p>}
          <div className="card">
            {groups.map((g) => (
              <div key={g.key} className="pay-group">
                <div className="pay-head">
                  <span>{new Date(g.rows[0].paid_on).toLocaleDateString('en-GB')} · {g.rows[0].method || ''}{g.rows[0].source === 'whatsapp' ? ' · 📥' : ''}{g.rows[0].reference ? <small className="muted"> · {g.rows[0].reference}</small> : null}</span>
                  <b>{naira(g.total)}</b>
                  {(!g.confirmed || isSuper) && <button className="link" onClick={() => setSplitting(g)} title="Split into school fees, uniform, lesson fee…">✂ Split</button>}
                  {g.confirmed ? <span className="tag ok" title="Confirmed by the proprietress">🔒 Confirmed</span>
                    : <button className="link" title="Send confirmation" onClick={() => confirmation(g, false)} aria-label="Send confirmation">✉ Confirm</button>}
                </div>
                {g.rows.map((p) => (
                  <div key={p.id} className="pay-line">
                    <span className={`tag ${p.purpose === 'school_fees' ? '' : 'warn'}`}>{PURPOSES[p.purpose] || p.purpose}</span>
                    <span className="muted">{p.description || ''}</span>
                    <span>{naira(p.amount)}</span>
                    {(!p.confirmed || isSuper) && (
                      <span className="acts">
                        <button className="link" onClick={() => setEditing(p)} aria-label="Change payment">✎</button>
                        <button className="link danger" onClick={() => undo(p)} aria-label="Delete payment">✕</button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {groups.some((g) => g.confirmed) && !isSuper && <p className="note">Confirmed payments can only be changed by a super admin.</p>}
        </>
      )}
      {tab === 'remind' && <Reminder ctx={ctx} data={data} settings={settings} row={row} family={family} calc={calc} onSent={loadMore} />}
      {tab === 'breakdown' && <Breakdown ctx={ctx} data={data} settings={settings} row={row} family={family} calc={calc} onSent={loadMore} />}
      {tab === 'credit' && <CreditPanel ctx={ctx} row={row} credit={data.credit[row.family_id]} prior={data.creditInputs.priors.find((p) => p.family_id === row.family_id)} onChanged={onChanged} />}
      {tab === 'history' && <History ctx={ctx} row={row} history={history} onAdded={() => { loadMore(); onChanged(); }} />}
      {tab === 'bill' && <BillAndContacts ctx={ctx} data={data} row={row} family={family} onChanged={onChanged} />}

      {confirming && (
        <Sheet title="Confirm payment" onClose={() => setConfirming(null)}>
          <ConfirmPayment claimId={confirming} onDone={() => { loadMore(); onChanged(); }} />
        </Sheet>
      )}
      {writing !== null && <ParentMessage ctx={ctx} row={row} family={family} start={writing} onClose={() => setWriting(null)} onSent={() => { setWriting(null); loadMore(); }} />}
      {splitting && <SplitPayment ctx={ctx} group={splitting} onClose={() => setSplitting(null)} onSaved={(rows) => { setSplitting(null); if (justPaid?.key === splitting.key) setJustPaid(groupOf(rows)); loadMore(); onChanged(); }} />}
      {editing && <EditPayment ctx={ctx} payment={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); loadMore(); onChanged(); }} />}
    </Sheet>
  );
}

// ------------------------------------------------------------------ split payments
/** Rows of one amount the parent paid (same group_id), with their total. */
/**
 * A message to the family written by Gemini from the staff member's instructions, using what the
 * school knows (payments this term, balance, children, recent messages). Edited, then sent.
 */
function ParentMessage({ ctx, row, family, start, onClose, onSent }) {
  const { notify } = ctx;
  const [hint, setHint] = useState(start || '');
  const [text, setText] = useState('');
  const [who, setWho] = useState('both');
  const [busy, setBusy] = useState('');
  const to = recipients(family, who);
  async function draft() {
    setBusy('draft');
    try { setText((await wa({ action: 'ai.reply', family_id: row.family_id, hint })).text || ''); } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function send() {
    if (!to.length) return notify('This family has no WhatsApp number.');
    if (!text.trim()) return notify('Write the message first.');
    setBusy('send');
    try {
      // written to the family; each parent is greeted by their own name
      for (const r of to) await wa({ action: 'send', phone: r.phone, text: forRecipient(text.trim(), family, null, r.to), family_id: row.family_id, kind: 'reply' });
      notify(`Sent to ${to.length === 2 ? 'both parents' : 'the parent'} ✓`);
      onSent();
    } catch (e) { notify(e.message); setBusy(''); }
  }
  return (
    <Sheet title={`Message to the ${row.surname} family`} onClose={onClose}>
      <label className="field"><span>Instructions for the message</span>
        <textarea rows={3} value={hint} onChange={(e) => setHint(e.target.value)}
          placeholder="e.g. thank them for the payment, remind them the balance is due before resumption, uniform is ready for collection" />
      </label>
      <button className="btn btn-soft" disabled={!!busy} onClick={draft}>{busy === 'draft' ? 'Writing…' : text ? '✨ Write it again' : '✨ Generate the message'}</button>
      <p className="note" style={{ textAlign: 'left' }}>Gemini uses this family's payments this term, balance, children and recent WhatsApp messages; it does not invent figures.</p>
      <label className="field" style={{ marginTop: 8 }}><span>Message</span>
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message, or tap Generate" />
      </label>
      {family.mother_phone && family.father_phone && (
        <div className="choice" style={{ marginBottom: 12 }}>
          {[['both', 'Both parents'], ['main', 'Mother'], ['father', 'Father']].map(([k, l]) => <button key={k} className={who === k ? 'on' : ''} onClick={() => setWho(k)}>{l}</button>)}
        </div>
      )}
      <p className="note">{to.length ? `Sends to ${to.map((r) => r.phone).join(' and ')}` : 'This family has no WhatsApp number.'}</p>
      <button className="btn btn-primary" disabled={!!busy || !to.length} onClick={send}>{busy === 'send' ? 'Sending…' : 'Send on WhatsApp'}</button>
    </Sheet>
  );
}

function groupOf(rows) {
  return { key: rows[0]?.group_id || rows[0]?.id, rows, total: rows.reduce((a, p) => a + Number(p.amount), 0), confirmed: rows.some((p) => p.confirmed) };
}
function groupPayments(payments) {
  const by = new Map();
  for (const p of payments) { const k = p.group_id || p.id; if (!by.has(k)) by.set(k, []); by.get(k).push(p); }
  return [...by.values()].map(groupOf);
}

/** Split a payment already saved: the parts are replaced in one step by the database. */
function SplitPayment({ ctx, group, onClose, onSaved }) {
  const { notify } = ctx;
  const [items, setItems] = useState(group.rows.filter((p) => p.purpose !== 'school_fees')
    .map((p) => ({ purpose: p.purpose, amount: String(Math.round(p.amount)), description: p.description || '' })));
  const [busy, setBusy] = useState(false);
  const split = splitOf(group.total, items);
  async function save() {
    if (splitProblem(split)) return notify(splitProblem(split));
    setBusy(true);
    const { data: rows, error } = await supabase.rpc('resplit_payment', {
      p_payment: group.rows[0].id,
      p_items: split.items.map(({ purpose, amount, description }) => ({ purpose, amount, description: description || null })),
    });
    setBusy(false);
    if (error) return notify(error.message);
    notify(`Saved: school fees ${naira(split.fees)}${split.items.length ? `, ${split.items.map((i) => `${itemLabel(i).toLowerCase()} ${naira(i.amount)}`).join(', ')}` : ''}.`);
    onSaved(rows || []);
  }
  return (
    <Sheet title={`Split ${naira(group.total)}`} onClose={onClose}>
      <p className="hello" style={{ margin: '0 0 8px' }}>Paid {new Date(group.rows[0].paid_on).toLocaleDateString('en-GB')}{group.rows[0].method ? ` · ${group.rows[0].method}` : ''}. Add the parts that were not school fees.</p>
      <SplitEditor total={group.total} items={items} onChange={setItems} />
      {group.confirmed && <p className="note">This payment is confirmed; the parent already has a confirmation for {naira(group.total)}.</p>}
      <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy || split.fees < 0} onClick={save}>{busy ? 'Saving…' : 'Save the split'}</button>
    </Sheet>
  );
}

/** Change one payment line. Confirmed payments reach this only for a super admin (the database checks too). */
function EditPayment({ ctx, payment, onClose, onSaved }) {
  const { notify } = ctx;
  const [p, setP] = useState({ ...payment, amount: String(Math.round(payment.amount)), description: payment.description || '', reference: payment.reference || '' });
  const set = (k) => (e) => setP({ ...p, [k]: e.target.value });
  async function save() {
    if (!(Number(p.amount) > 0)) return notify('Type the amount.');
    if (p.purpose === 'other' && !p.description.trim()) return notify('Say what it is for.');
    const { data, error } = await supabase.from('payments').update({
      amount: Number(p.amount), paid_on: p.paid_on, method: p.method, purpose: p.purpose, description: p.description.trim() || null, reference: p.reference || null,
    }).eq('id', p.id).select('id');
    if (error) return notify(error.message);
    if (!data?.length) return notify('This payment is confirmed. Only a super admin can change it.');
    notify('Payment changed ✓');
    onSaved();
  }
  return (
    <Sheet title="Change payment" onClose={onClose}>
      {payment.confirmed && <div className="banner warn">🔒 This payment was confirmed to the parent. Change it only to correct a mistake.</div>}
      <div className="two">
        <label className="field"><span>Amount (₦)</span><input inputMode="numeric" value={p.amount} onChange={(e) => setP({ ...p, amount: e.target.value.replace(/[^\d]/g, '') })} /></label>
        <label className="field"><span>Date</span><input type="date" value={p.paid_on} onChange={set('paid_on')} /></label>
      </div>
      <label className="field"><span>For</span><select value={p.purpose} onChange={set('purpose')}>{Object.entries(PURPOSES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="field"><span>{p.purpose === 'other' ? 'What for?' : 'Note (optional)'}</span><input value={p.description} onChange={set('description')} /></label>
      <div className="choice" style={{ marginBottom: 14 }}>
        {['Transfer', 'Cash', 'POS'].map((m) => <button key={m} className={p.method === m ? 'on' : ''} onClick={() => setP({ ...p, method: m })}>{m}</button>)}
      </div>
      <label className="field"><span>Reference</span><input value={p.reference} onChange={set('reference')} /></label>
      <button className="btn btn-primary" onClick={save}>Save</button>
    </Sheet>
  );
}

function useTemplate(key) {
  const [t, setT] = useState(null);
  useEffect(() => { supabase.from('comm_templates').select('*').eq('key', key).maybeSingle().then(({ data }) => setT(data)); }, [key]);
  return t;
}

function Reminder({ ctx, data, settings, row, family, calc, onSent }) {
  const { notify } = ctx;
  const tpl = useTemplate('fees_reminder');
  const [who, setWho] = useState(recipients(family, 'both').length > 1 ? 'both' : 'main');
  const [text, setText] = useState(null);
  const [busy, setBusy] = useState('');
  const to = recipients(family, who);
  const draft = tpl ? renderTemplate(tpl.body, familyVars({
    family, to: to[0]?.to, children: childrenOf(data, row.family_id), calc, term: data.term, previousTerm: data.previousTerm, nextTerm: data.nextTerm, settings,
  })) : '';
  const message = text ?? draft;

  async function send() {
    setBusy('Sending…');
    try {
      // one after the other; the second parent's greeting uses their own name
      for (const r of to) await wa({ action: 'send', phone: r.phone, text: forRecipient(message, family, to[0].to, r.to), family_id: row.family_id, kind: 'reminder' });
      notify(`Reminder sent on WhatsApp to ${to.map((r) => familyVars({ family, to: r.to }).parent_name).join(' and ')} ✓`);
      onSent();
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  if (!to.length) return <div className="empty">No WhatsApp number for this family. Add one under “Bill &amp; contacts”.</div>;
  return (
    <>
      <div className="choice" style={{ marginBottom: 12 }}>
        {[['both', 'Both parents'], ['main', family.mother_phone ? 'Mother only' : 'Father only']].map(([k, l]) => <button key={k} className={who === k ? 'on' : ''} onClick={() => setWho(k)} disabled={k === 'both' && !(family.mother_phone && family.father_phone)}>{l}</button>)}
      </div>
      <textarea className="wa-edit" value={message} onChange={(e) => setText(e.target.value)} rows={Math.min(20, message.split('\n').length + 2)} />
      <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={!!busy} onClick={send}>{busy || `Send from the school's WhatsApp`}</button>
      <p className="note">or <a href={waLink(to[0].phone, message)} target="_blank" rel="noreferrer">open in my own WhatsApp</a></p>
    </>
  );
}

function Breakdown({ ctx, data, settings, row, family, calc, onSent }) {
  const { notify } = ctx;
  const [busy, setBusy] = useState('');
  const to = recipients(family, 'both');
  async function pdf() {
    return feesBreakdownPdf({
      parentName: familyVars({ family, to: null }).parent_name, term: { word: termWord(data.term), session: data.term.session },
      calc, settings, previousTerm: termWord(data.previousTerm), children: childrenOf(data, row.family_id),
    });
  }
  const fileName = `Fees breakdown - ${row.surname} - ${termWord(data.term)} ${data.term.session}`.replace(/\//g, '-');
  async function download() {
    setBusy('Making the PDF…');
    try { saveBlob(await pdf(), `${fileName}.pdf`); } catch (e) { notify(e.message); }
    setBusy('');
  }
  async function send() {
    setBusy('Sending…');
    try {
      const base64 = await blobToBase64(await pdf());
      for (const r of to) {
        await wa({ action: 'send', phone: r.phone, family_id: row.family_id, kind: 'document',
          text: `Dear ${familyVars({ family, to: r.to }).parent_name}, please find attached your personal school fees breakdown for ${termWord(data.term)}, ${data.term.session} session.`,
          attachments: [{ base64, fileName: `${fileName}.pdf`, mimetype: 'application/pdf' }] });
      }
      notify(`Breakdown sent to ${to.length > 1 ? 'both parents' : familyVars({ family, to: to[0].to }).parent_name} ✓`);
      onSent();
    } catch (e) { notify(e.message); }
    setBusy('');
  }
  return (
    <>
      <p className="hello" style={{ margin: '0 0 6px' }}>Number of children: <b>{calc.lines.length}</b> (from the class lists)</p>
      <table className="mini-table"><tbody>
        {calc.lines.map((l) => <tr key={l.label}><td>{l.label} <b>({l.className})</b>{l.combined ? ' · 2nd & 3rd term' : ''}</td><td style={{ width: 'auto' }}>{l.fee === null ? 'no rate' : naira(l.fee)}</td></tr>)}
        <tr><td><i>Total scheduled fees</i></td><td style={{ width: 'auto' }}>{naira(calc.scheduled)}</td></tr>
        {calc.adjustment !== 0 && <tr><td><i>Approved adjustment</i></td><td style={{ width: 'auto' }}>{naira(calc.adjustment)}</td></tr>}
        {calc.discount > 0 && <tr><td><i>Discount</i></td><td style={{ width: 'auto' }}>-{naira(calc.discount)}</td></tr>}
        {calc.outstanding > 0 && <tr><td><i>Outstanding brought forward</i></td><td style={{ width: 'auto' }}>{naira(calc.outstanding)}</td></tr>}
        <tr><td><b>Grand total</b></td><td style={{ width: 'auto' }}><b>{naira(calc.grandTotal)}</b></td></tr>
        {calc.paid > 0 && <tr><td>Payments recorded</td><td style={{ width: 'auto' }}>{naira(calc.paid)}</td></tr>}
        <tr><td><b>Balance due</b></td><td style={{ width: 'auto' }}><b>{naira(Math.max(0, calc.balance))}</b></td></tr>
      </tbody></table>
      {calc.adjustment !== 0 && <p className="note">The ledger total differs from the class rates, so the PDF shows an approved adjustment of {naira(calc.adjustment)}. Check it before sending.</p>}
      <button className="btn btn-soft" style={{ marginTop: 14 }} disabled={!!busy} onClick={download}>{busy || '⬇ Download PDF'}</button>
      {to.length > 0 && <button className="btn btn-primary" style={{ marginTop: 10 }} disabled={!!busy} onClick={send}>Send PDF on WhatsApp{to.length > 1 ? ' to both parents' : ''}</button>}
    </>
  );
}

function History({ ctx, row, history, onAdded }) {
  const { notify, session } = ctx;
  const [note, setNote] = useState('');
  const [promised, setPromised] = useState('');
  const [amount, setAmount] = useState('');
  async function add() {
    if (!note.trim() && !promised) return notify('Write what the parent said.');
    const { error } = await supabase.from('fee_followups').insert({
      family_id: row.family_id, term_id: row.term_id, note: note.trim(), promised_on: promised || null,
      promised_amount: amount ? Number(amount) : null, created_by: session.user.id,
    });
    if (error) return notify(error.message);
    setNote(''); setPromised(''); setAmount('');
    onAdded();
  }
  return (
    <>
      <label className="field"><span>What did the parent say?</span><textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Called, will pay half on Friday" style={{ minHeight: 70 }} /></label>
      <div className="two">
        <label className="field"><span>Promised to pay by</span><input type="date" value={promised} onChange={(e) => setPromised(e.target.value)} /></label>
        <label className="field"><span>Amount promised</span><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))} /></label>
      </div>
      <button className="btn btn-soft" onClick={add}>Save note</button>
      <div className="section-title">History</div>
      {!history.length && <p className="note" style={{ textAlign: 'left' }}>Nothing yet.</p>}
      <div className="timeline">
        {history.map((h) => (
          <div key={`${h.type}${h.id}`} className={`tl ${h.type === 'note' ? 'note-item' : h.direction}`}>
            <small>{new Date(h.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {
              h.type === 'note' ? 'Note' : h.direction === 'in' ? 'From parent' : KIND[h.kind] || 'Sent'}{h.status === 'failed' ? ' · ❌ not sent' : ''}</small>
            {h.type === 'note'
              ? <div>{h.note}{h.promised_on && <b> · promised {naira(h.promised_amount || 0) !== '₦0' ? `${naira(h.promised_amount)} ` : ''}by {new Date(h.promised_on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</b>}</div>
              : <div className="clip">{h.file_name ? (h.file_path
                ? <button className="link" onClick={() => openFinanceFile(h.file_path, notify)}>📎 {h.file_name}</button> : `📎 ${h.file_name} `) : ''} {h.body}</div>}
          </div>
        ))}
      </div>
    </>
  );
}
export async function openFinanceFile(path, notify) {
  const { data, error } = await supabase.storage.from('finance').createSignedUrl(path, 600);
  if (error) return notify(error.message);
  window.open(data.signedUrl, '_blank', 'noopener');
}
const KIND = { reminder: 'Reminder', campaign: 'Message', document: 'Document', payment_confirmation: 'Payment confirmed', ack: 'Receipt thanks', approval_request: 'To proprietress' };

function BillAndContacts({ ctx, data, row, family, onChanged }) {
  const { notify } = ctx;
  const calc = billFor(data, row);
  const [bill, setBill] = useState({
    fees_after_discount: row.fees_after_discount, discount: row.discount, brought_forward: row.brought_forward,
    extra_discount_pct: Number(row.extra_discount_pct) || '', extra_discount_amount: Number(row.extra_discount_amount) || '', extra_discount_reason: row.extra_discount_reason || '',
  });
  const auto = discountedBill(calc.lines, { pct: bill.extra_discount_pct, amount: bill.extra_discount_amount });
  const outOfStep = auto && (Number(bill.discount) !== auto.discount || Number(bill.fees_after_discount) !== auto.feesAfterDiscount);
  const [fam, setFam] = useState({ mother_phone: family.mother_phone || '', father_phone: family.father_phone || '', mother_name: family.mother_name || '', father_name: family.father_name || '' });
  async function saveBill() {
    const extra = Number(bill.extra_discount_pct) > 0 || Number(bill.extra_discount_amount) > 0;
    if (extra && !bill.extra_discount_reason.trim()) return notify('Write the reason for the extra discount.');
    if (outOfStep && !window.confirm(`The bill does not match the class lists and discounts (${naira(auto.feesAfterDiscount)} after ${naira(auto.discount)} discount). Save it as typed?`)) return;
    const { error } = await supabase.from('fee_bills').update({
      fees_after_discount: Number(bill.fees_after_discount) || 0, discount: Number(bill.discount) || 0, brought_forward: Number(bill.brought_forward) || 0,
      extra_discount_pct: Math.min(100, Number(bill.extra_discount_pct) || 0), extra_discount_amount: Number(bill.extra_discount_amount) || 0,
      extra_discount_reason: extra ? bill.extra_discount_reason.trim() : null,
    }).eq('family_id', row.family_id).eq('term_id', row.term_id);
    if (error) return notify(error.message);
    notify('Bill saved ✓'); onChanged();
  }
  async function saveFamily() {
    const { error } = await supabase.from('families').update({
      mother_phone: fam.mother_phone || null, father_phone: fam.father_phone || null, mother_name: fam.mother_name || null, father_name: fam.father_name || null,
    }).eq('id', row.family_id);
    if (error) return notify(error.message);
    notify('Contacts saved ✓'); onChanged();
  }
  const set = (k) => (e) => setFam({ ...fam, [k]: e.target.value });
  return (
    <>
      <div className="section-title">WhatsApp numbers</div>
      <div className="two">
        <label className="field"><span>Mother's name</span><input value={fam.mother_name} onChange={set('mother_name')} /></label>
        <label className="field"><span>Mother's WhatsApp</span><input inputMode="tel" value={fam.mother_phone} onChange={set('mother_phone')} /></label>
        <label className="field"><span>Father's name</span><input value={fam.father_name} onChange={set('father_name')} /></label>
        <label className="field"><span>Father's WhatsApp</span><input inputMode="tel" value={fam.father_phone} onChange={set('father_phone')} /></label>
      </div>
      <button className="btn btn-soft" onClick={saveFamily}>Save contacts</button>
      <div className="section-title">Bill for this term</div>
      <div className="card pad" style={{ marginBottom: 12 }}>
        <div>Number of children: <b>{calc.lines.length}</b> <span className="muted">(from the class lists)</span></div>
        {calc.lines.map((l) => <div key={l.label} className="muted" style={{ fontSize: 13 }}>{l.label}: {l.name || ''} ({l.className}) — {l.fee === null ? 'no rate set' : `${naira(l.fee)} · tuition ${naira(l.tuition)}`}</div>)}
        {auto ? (
          <table className="mini-table" style={{ marginTop: 8 }}><tbody>
            <tr><td>Fees for all the children</td><td style={{ width: 'auto' }}>{naira(auto.scheduled)}</td></tr>
            <tr><td>Fee schedule discount{auto.schedule.reason && <div className="muted" style={{ fontSize: 12 }}>{auto.schedule.reason}</div>}</td><td style={{ width: 'auto' }}>{auto.schedule.amount ? `-${naira(auto.schedule.amount)}` : '–'}</td></tr>
            <tr><td>Extra discount{auto.extra.amount > 0 && <div className="muted" style={{ fontSize: 12 }}>{[auto.extra.pct && `${auto.extra.pct}% of total tuition ${naira(auto.extra.tuition)} = ${naira(auto.extra.fromPct)}`, auto.extra.fixed && `${naira(auto.extra.fixed)} fixed`].filter(Boolean).join(' + ')}</div>}</td>
              <td style={{ width: 'auto' }}>{auto.extra.amount ? `-${naira(auto.extra.amount)}` : '–'}</td></tr>
            <tr><td><b>Fees after discount</b></td><td style={{ width: 'auto' }}><b>{naira(auto.feesAfterDiscount)}</b></td></tr>
          </tbody></table>
        ) : <p className="note" style={{ textAlign: 'left' }}>Set the fee rates for every class to fill the bill in automatically.</p>}
        <div className="section-title" style={{ marginTop: 14 }}>Extra discount (on top of the above)</div>
        <div className="two">
          <label className="field"><span>% of total tuition</span><input inputMode="decimal" value={bill.extra_discount_pct} placeholder="e.g. 10" onChange={(e) => setBill({ ...bill, extra_discount_pct: e.target.value.replace(/[^\d.]/g, '') })} /></label>
          <label className="field"><span>and/or a fixed ₦ amount</span><input inputMode="numeric" value={bill.extra_discount_amount} placeholder="e.g. 5000" onChange={(e) => setBill({ ...bill, extra_discount_amount: e.target.value.replace(/[^\d]/g, '') })} /></label>
        </div>
        <label className="field"><span>Reason for the extra discount</span><input value={bill.extra_discount_reason} placeholder="e.g. Staff child, scholarship, approved by the proprietress" onChange={(e) => setBill({ ...bill, extra_discount_reason: e.target.value })} /></label>
        {outOfStep && (
          <button className="btn btn-soft" onClick={() => setBill({ ...bill, discount: auto.discount, fees_after_discount: auto.feesAfterDiscount })}>
            Fill in the bill below ({naira(auto.feesAfterDiscount)} after {naira(auto.discount)} discount)
          </button>
        )}
      </div>
      <label className="field"><span>Fees after discount</span><input inputMode="numeric" value={bill.fees_after_discount} onChange={(e) => setBill({ ...bill, fees_after_discount: e.target.value })} /></label>
      <div className="two">
        <label className="field"><span>Discount given (all of it)</span><input inputMode="numeric" value={bill.discount} onChange={(e) => setBill({ ...bill, discount: e.target.value })} /></label>
        <label className="field"><span>Owed from last term</span><input inputMode="numeric" value={bill.brought_forward} onChange={(e) => setBill({ ...bill, brought_forward: e.target.value })} /></label>
      </div>
      <button className="btn btn-soft" onClick={saveBill}>Save bill</button>
    </>
  );
}

// ------------------------------------------------------------------ payments that came in on WhatsApp
const CLAIM_STATUS = {
  new: ['To check', 'warn'], awaiting_approval: ['With proprietress', ''], approved: ['Recorded, message not sent', 'bad'],
  sent: ['Confirmed ✓', 'ok'], rejected: ['Not received', 'bad'], not_payment: ['Not a payment', ''],
};

function Claims({ ctx, data, onChanged }) {
  const { notify } = ctx;
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null);
  const [all, setAll] = useState(false);
  async function load() {
    let q = supabase.from('payment_claims').select('*').order('created_at', { ascending: false }).limit(60);
    if (!all) q = q.in('status', ['new', 'awaiting_approval', 'approved']);
    const { data: rows, error } = await q;
    if (error) return notify(error.message);
    setList(rows);
  }
  useEffect(() => { load(); }, [all]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list) return <div className="loading">Loading…</div>;
  return (
    <>
      <p className="hello">Receipts and “I have paid” messages sent to the school's WhatsApp are read automatically. Clear ones go straight to the proprietress; the rest wait here for you to check.</p>
      <div className="catchup">
        <CatchUpButton notify={notify} onDone={() => { load(); onChanged(); }} />
        <ReceiptUpload notify={notify} onDone={() => { load(); onChanged(); }} />
      </div>
      <div className="card">
        {list.length === 0 && <div className="empty">Nothing waiting.</div>}
        {list.map((c) => {
          const [label, tone] = CLAIM_STATUS[c.status] || [c.status, ''];
          const fam = c.family_id && data.families[c.family_id];
          return (
            <div key={c.id} className="row" onClick={() => setOpen(c)}>
              <div className="main">
                <div className="name">{fam ? fam.surname : c.sender_name || `+${c.sender_phone || ''}`}{c.source === 'office' ? ' · office' : ''}</div>
                <div className="sub">{new Date(c.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{c.ai?.summary ? ` · ${c.ai.summary}` : ''}</div>
              </div>
              <div className="end"><b>{c.amount ? naira(c.amount) : '—'}</b><div><span className={`tag ${tone}`}>{label}</span></div></div>
            </div>
          );
        })}
      </div>
      <p className="note"><button className="link" onClick={() => setAll(!all)}>{all ? 'Show only waiting' : 'Show recent, including done'}</button></p>
      {open && <Claim ctx={ctx} data={data} claim={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load(); onChanged(); }} />}
    </>
  );
}

function Claim({ ctx, data, claim, onClose, onChanged }) {
  const { notify, isSuper } = ctx;
  const [c, setC] = useState({ ...claim, amount: claim.amount ? String(Math.round(claim.amount)) : '' });
  const [items, setItems] = useState((claim.items || []).map((i) => ({ ...i, amount: String(Math.round(i.amount)) })));
  const [url, setUrl] = useState(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (claim.receipt_path) supabase.storage.from('finance').createSignedUrl(claim.receipt_path, 3600).then(({ data: d }) => setUrl(d?.signedUrl || null));
  }, [claim.receipt_path]);
  const fam = c.family_id && data.families[c.family_id];
  const matches = q ? data.rows.filter((r) => `${r.surname} ${(data.kids[r.family_id] || []).map(fullName).join(' ')}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  const editable = ['new', 'awaiting_approval'].includes(claim.status) && !claim.payment_id;

  async function save(patch = {}) {
    const next = { ...c, ...patch };
    const split = splitOf(next.amount, items);
    if (splitProblem(split)) { notify(splitProblem(split)); return false; }
    const { error } = await supabase.from('payment_claims').update({
      family_id: next.family_id || null, amount: Number(next.amount) || null, paid_on: next.paid_on || null, method: next.method, reference: next.reference || null,
      items: split.items.map(({ purpose, amount, description }) => ({ purpose, amount, description: description || null })),
    }).eq('id', claim.id);
    if (error) { notify(error.message); return false; }
    if (next.family_id && next.amount) await wa({ action: 'claim.recheck', claim_id: claim.id }).catch(() => null);
    return true;
  }
  async function request() {
    setBusy('Sending…');
    try {
      if (editable && !(await save())) return;
      await wa({ action: 'claim.request', claim_id: claim.id });
      notify('Sent to the proprietress ✓'); onChanged();
    } catch (e) { notify(e.message); } finally { setBusy(''); }
  }
  async function notPayment() {
    const { error } = await supabase.from('payment_claims').update({ status: 'not_payment' }).eq('id', claim.id);
    if (error) return notify(error.message);
    onChanged();
  }

  return (
    <Sheet title="Payment from WhatsApp" onClose={onClose}>
      {claim.ai?.duplicate && <div className="banner warn">⚠️ {claim.ai.duplicate}</div>}
      {claim.ai?.beneficiary_ok === false && <div className="banner warn">⚠️ The receipt does not show the school's account as the receiver.</div>}
      {claim.error && <div className="banner bad">{claim.error}</div>}
      {url && (/\.pdf$/i.test(claim.receipt_path) ? <a className="btn btn-soft" href={url} target="_blank" rel="noreferrer">Open the receipt (PDF)</a>
        : <a href={url} target="_blank" rel="noreferrer"><img className="receipt" src={url} alt="Receipt" /></a>)}
      <div className="card pad" style={{ marginTop: 10 }}>
        <small className="muted">From {claim.sender_name || ''} +{claim.sender_phone} · {new Date(claim.created_at).toLocaleString('en-GB')}</small>
        {claim.message_text && <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>“{claim.message_text}”</p>}
        {claim.ai?.summary && <p className="note" style={{ textAlign: 'left' }}>Gemini: {claim.ai.summary}{claim.ai.confidence !== undefined ? ` (${Math.round(claim.ai.confidence * 100)}% sure)` : ''}</p>}
      </div>

      <div className="section-title">Family</div>
      {fam ? (
        <div className="row" style={{ cursor: 'default' }}>
          <div className="main"><div className="name">{fam.surname}</div><div className="sub">{claim.match_note}</div></div>
          {editable && <button className="link" onClick={() => setC({ ...c, family_id: null })}>Change</button>}
        </div>
      ) : (
        <>
          {claim.match_note && <p className="note" style={{ textAlign: 'left' }}>{claim.match_note}</p>}
          <input className="search" type="search" placeholder="🔍  Find the family" value={q} onChange={(e) => setQ(e.target.value)} />
          {matches.map((r) => (
            <div key={r.family_id} className="row" onClick={() => { setC({ ...c, family_id: r.family_id }); setQ(''); }}>
              <div className="main"><div className="name">{r.surname}</div><div className="sub">{(data.kids[r.family_id] || []).map((k) => k.first_name).join(', ')}</div></div>
            </div>
          ))}
        </>
      )}

      <div className="section-title">Payment</div>
      <div className="two">
        <label className="field"><span>Amount (₦)</span><input inputMode="numeric" disabled={!editable} value={c.amount} onChange={(e) => setC({ ...c, amount: e.target.value.replace(/[^\d]/g, '') })} /></label>
        <label className="field"><span>Date</span><input type="date" disabled={!editable} value={c.paid_on || ''} onChange={(e) => setC({ ...c, paid_on: e.target.value })} /></label>
      </div>
      <div className="choice" style={{ marginBottom: 14 }}>
        {['Transfer', 'Cash', 'POS'].map((m) => <button key={m} disabled={!editable} className={c.method === m ? 'on' : ''} onClick={() => setC({ ...c, method: m })}>{m}</button>)}
      </div>
      <label className="field"><span>Reference</span><input disabled={!editable} value={c.reference || ''} onChange={(e) => setC({ ...c, reference: e.target.value })} /></label>
      {(editable || items.length > 0) && <SplitEditor total={c.amount} items={items} onChange={setItems} disabled={!editable} />}

      {['new', 'awaiting_approval'].includes(claim.status) && (
        <>
          <button className="btn btn-primary" disabled={!!busy || !c.family_id || !Number(c.amount)} onClick={request}>
            {busy || (claim.status === 'awaiting_approval' ? 'Send to the proprietress again' : 'Send to the proprietress to confirm')}
          </button>
          {isSuper && <button className="btn btn-soft" style={{ marginTop: 8 }} disabled={!c.family_id || !Number(c.amount)} onClick={async () => { if (await save()) setConfirming(true); }}>I am the proprietress — confirm here</button>}
          <p className="note"><button className="link danger" onClick={notPayment}>This is not a payment</button></p>
        </>
      )}
      {claim.status === 'approved' && isSuper && <button className="btn btn-primary" onClick={() => setConfirming(true)}>Send the confirmation again</button>}
      {claim.confirmation_text && <><div className="section-title">Confirmation message</div><pre className="wa-bubble">{claim.confirmation_text}</pre></>}

      {confirming && (
        <Sheet title="Confirm payment" onClose={() => setConfirming(false)}>
          <ConfirmPayment claimId={claim.id} onDone={() => onChanged()} />
        </Sheet>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------------ settings
function Settings({ ctx, settings, onClose, onSaved }) {
  const { notify, terms, isSuper } = ctx;
  const [s, setS] = useState({ ...settings, app_url: settings.app_url || `${window.location.origin}${window.location.pathname}`.replace(/\/+$/, '') });
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => { wa({ action: 'status' }).then(setStatus).catch((e) => setStatus({ whatsapp: e.message })); }, []);
  const set = (k) => (e) => setS({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  async function save() {
    const patch = Object.fromEntries(['proprietress_name', 'proprietress_phone', 'accountant_phone', 'bank_name', 'bank_account', 'account_name',
      'resumption_date', 'payoff_date', 'fees_term_id', 'app_url', 'auto_ack', 'ack_delay_seconds'].map((k) => [k, s[k] === '' ? null : s[k]]));
    const { data, error } = await supabase.from('school_settings').update(patch).eq('id', 1).select('*').single();
    if (error) return notify(error.message);
    notify('Settings saved ✓');
    onSaved(data);
  }
  async function connect() {
    setBusy('Connecting…');
    try { await wa({ action: 'connect' }); setStatus(await wa({ action: 'status' })); notify('Incoming WhatsApp messages now reach the app ✓'); } catch (e) { notify(e.message); }
    setBusy('');
  }
  return (
    <Sheet title="Finance settings" onClose={onClose}>
      <div className="section-title">WhatsApp ({status?.instance || 'uniquestar'})</div>
      {!status ? <p className="note">Checking…</p> : (
        <div className="card pad">
          <div>WhatsApp: {status.whatsapp ? <span className="tag bad">{status.whatsapp}</span> : <span className={`tag ${status.state === 'open' ? 'ok' : 'warn'}`}>{status.state === 'open' ? 'connected' : status.state}</span>}</div>
          <div style={{ marginTop: 6 }}>Incoming messages: <span className={`tag ${status.webhook === 'connected' ? 'ok' : 'warn'}`}>{status.webhook === 'connected' ? 'reaching the app' : status.webhook === 'elsewhere' ? 'going to another address' : 'not connected'}</span></div>
          <div style={{ marginTop: 6 }}>Gemini: {status.gemini ? <span className="tag bad">{status.gemini}</span> : <span className="tag ok">ready</span>}</div>
          {isSuper && !status.whatsapp && status.webhook !== 'connected' && <button className="btn btn-soft" style={{ marginTop: 10 }} disabled={!!busy} onClick={connect}>{busy || 'Send incoming messages to the app'}</button>}
        </div>
      )}
      <div className="section-title">Payment confirmations</div>
      <div className="two">
        <label className="field"><span>Proprietress</span><input value={s.proprietress_name || ''} onChange={set('proprietress_name')} /></label>
        <label className="field"><span>Her WhatsApp</span><input inputMode="tel" value={s.proprietress_phone || ''} onChange={set('proprietress_phone')} /></label>
      </div>
      <label className="field"><span>Accountant's number (in messages)</span><input inputMode="tel" value={s.accountant_phone || ''} onChange={set('accountant_phone')} /></label>
      <label className="check"><input type="checkbox" checked={!!s.auto_ack} onChange={set('auto_ack')} /> Thank parents when their receipt arrives (“we will make confirmation and update our record”)</label>
      {s.auto_ack && (
        <label className="field"><span>Wait before thanking</span>
          <select value={s.ack_delay_seconds ?? 60} onChange={(e) => setS({ ...s, ack_delay_seconds: Number(e.target.value) })}>
            {[[30, '30 seconds'], [60, '1 minute'], [90, '1½ minutes'], [110, 'About 2 minutes']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></label>
      )}
      <div className="section-title">Payment details</div>
      <label className="field"><span>Bank</span><input value={s.bank_name || ''} onChange={set('bank_name')} /></label>
      <div className="two">
        <label className="field"><span>Account number</span><input inputMode="numeric" value={s.bank_account || ''} onChange={set('bank_account')} /></label>
        <label className="field"><span>Account name</span><input value={s.account_name || ''} onChange={set('account_name')} /></label>
      </div>
      <div className="section-title">Term</div>
      <label className="field"><span>Fees are being collected for</span>
        <select value={s.fees_term_id || ''} onChange={set('fees_term_id')}>{terms.map((t) => <option key={t.id} value={t.id}>{t.name} {t.session}</option>)}</select></label>
      <div className="two">
        <label className="field"><span>Resumption date</span><input type="date" value={s.resumption_date || ''} onChange={set('resumption_date')} /></label>
        <label className="field"><span>Clear balance by</span><input type="date" value={s.payoff_date || ''} onChange={set('payoff_date')} /></label>
      </div>
      <label className="field"><span>App address (for the proprietress's link)</span><input value={s.app_url || ''} onChange={set('app_url')} /></label>
      <button className="btn btn-primary" onClick={save}>Save settings</button>
    </Sheet>
  );
}

