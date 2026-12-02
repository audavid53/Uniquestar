import { createClient } from '@supabase/supabase-js';

// The publishable key is meant to ship in browser code; row-level security
// in the database decides what each signed-in teacher can read or change.
const url = import.meta.env.VITE_SUPABASE_URL || 'https://yudxtsirkpmhneyfjkyi.supabase.co';
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_AtDpWcXm49Buorj2MbbLng_CZeFRAUs';

export const supabase = createClient(url, key);

export const naira = (n) =>
  n === null || n === undefined ? '' : '₦' + Number(n).toLocaleString('en-NG', { maximumFractionDigits: 0 });

export function fullName(s) {
  return [s.surname, s.first_name, s.other_names].filter(Boolean).join(' ').trim().toUpperCase();
}

export function waLink(phone, text) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text || '')}` : null;
}

export async function signedUrls(paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data } = await supabase.storage.from('photos').createSignedUrls(list, 3600);
  return Object.fromEntries((data || []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}
