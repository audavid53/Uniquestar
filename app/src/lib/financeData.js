// Loading the fees picture for one term, shared by Finance and Messages.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { familyBill, neighbourTerm, TERM_WORDS } from './fees.js';
import { functionError } from './functionError.js';

/** Call the "whatsapp" edge function; throws with a readable message. */
export async function wa(body) {
  const r = await supabase.functions.invoke('whatsapp', { body });
  const err = await functionError(r);
  if (err) throw new Error(err);
  return r.data;
}

export async function loadSettings() {
  const { data, error } = await supabase.from('school_settings').select('*').eq('id', 1).maybeSingle();
  if (error) throw error;
  return data || {};
}

/** The term fees are collected for: the one in settings, else the latest term with bills. */
export async function feesTermId(settings, terms) {
  if (settings?.fees_term_id) return settings.fees_term_id;
  const { data } = await supabase.from('fee_bills').select('term_id').limit(1000);
  const billed = new Set((data || []).map((b) => b.term_id));
  const withBills = terms.filter((t) => billed.has(t.id));
  return (withBills[withBills.length - 1] || terms.find((t) => t.is_current) || terms[0])?.id;
}

export function useFinance(termId, terms) {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!termId) return;
    const [st, fs, rt, fam, cl] = await Promise.all([
      supabase.from('students').select('id, family_id, child_order, surname, first_name, other_names, classes(name, fee_band, sort_order)').eq('active', true),
      supabase.from('fee_followup_status').select('*').eq('term_id', termId).order('surname'),
      supabase.from('fee_rates').select('fee_band, total_fees, tuition').eq('term_id', termId),
      supabase.from('families').select('id, surname, father_name, mother_name, father_phone, mother_phone, email, notes, status'),
      supabase.from('payment_claims').select('id, status').in('status', ['new', 'awaiting_approval', 'approved']),
    ]);
    const bad = [st, fs, rt, fam, cl].find((r) => r.error);
    if (bad) { setError(bad.error.message); return; }
    const kids = {};
    for (const s of st.data) if (s.family_id) (kids[s.family_id] ||= []).push(s);
    for (const list of Object.values(kids)) list.sort((a, b) => (a.child_order ?? 9) - (b.child_order ?? 9));
    const rates = Object.fromEntries(rt.data.map((r) => [r.fee_band, r]));
    const families = Object.fromEntries(fam.data.map((f) => [f.id, f]));
    const term = terms.find((t) => t.id === termId);
    setState({
      rows: fs.data, kids, rates, families, term,
      previousTerm: neighbourTerm(terms, term, -1), nextTerm: neighbourTerm(terms, term, 1),
      claims: cl.data,
    });
    setError('');
  }, [termId, terms]);
  useEffect(() => { load(); }, [load]);
  return { data: state, error, reload: load };
}

export function childrenOf(data, familyId) {
  return (data.kids[familyId] || []).map((k) => ({
    name: [k.first_name, k.surname].filter(Boolean).join(' '), first_name: k.first_name || k.surname,
    className: k.classes?.name || '', band: k.classes?.fee_band,
  }));
}

/** familyBill() for a fee_status row, optionally with an extra payment. */
export function billFor(data, row, extraPaid = 0) {
  return familyBill({ children: childrenOf(data, row.family_id), rates: data.rates, bill: row, paid: Number(row.paid) + Number(extraPaid || 0) });
}

export const termWord = (t) => (t ? TERM_WORDS[t.name] || t.name : '');
