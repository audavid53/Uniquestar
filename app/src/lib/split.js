import { PURPOSES } from './messages.js';

const onlyNumber = (t) => /^[\s₦N,.\d]*\d[\s,.\d]*$/i.test(t || '');

/**
 * The school fees part is whatever is left after the other parts. A number typed in the note box
 * (with the amount box empty) is taken as the amount. `missing`: parts with no amount yet.
 */
export function splitOf(total, items) {
  const read = items.map((i) => {
    const description = String(i.description || '').trim();
    const typedInNote = !Number(i.amount) && onlyNumber(description);
    return { ...i, amount: Number(typedInNote ? description.replace(/[^\d.]/g, '') : i.amount) || 0, description: typedInNote ? '' : description };
  });
  const clean = read.filter((i) => i.amount > 0);
  return {
    items: clean,
    missing: read.filter((i) => !(i.amount > 0)).map((i) => PURPOSES[i.purpose] || i.purpose),
    fees: (Number(total) || 0) - clean.reduce((a, i) => a + i.amount, 0),
  };
}
/** A message when the split cannot be saved yet, or null. */
export function splitProblem(split) {
  if (split.missing.length) return `Type the amount for ${split.missing.join(', ').toLowerCase()} (or remove it with ✕).`;
  if (split.fees < 0) return 'The uniform, lesson and other parts add up to more than the amount paid.';
  if (split.items.some((i) => i.purpose === 'other' && !i.description)) return 'Say what the “other” part is for.';
  return null;
}

/** "Part of it is for…": uniform, lesson fee, books or anything else; the rest is school fees. */
