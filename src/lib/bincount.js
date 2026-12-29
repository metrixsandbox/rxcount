// Counting a bin against its PAR: what a photo estimate means, and whether the bin needs reordering.
// No storage or network here.

import { uuid } from './counts.js';

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const whole = (v) => (num(v) === null ? null : Math.max(0, Math.round(num(v))));

/**
 * What the server said about a photo, in one shape: {count, low, high, exact, basis, retake, model, examples}.
 * count is null when the photo could not be counted (retake says what would work). high is null when only
 * what is visible was counted and there may be more underneath.
 * A server that has not been updated answers with a list of items, as for the Photo tab; that is read too.
 */
export function readEstimate(data) {
  if (!data || typeof data !== 'object') return { count: null, low: null, high: null, exact: false, basis: '', retake: 'The photo could not be read. Try again, or count by hand.', model: null, examples: 0 };
  const base = { model: data.model ?? null, examples: data.examples_used ?? 0 };
  if (Array.isArray(data.items)) {
    const counted = data.items.filter((i) => num(i.quantity) !== null);
    if (!counted.length) return { ...base, count: null, low: null, high: null, exact: false, basis: '', retake: (data.problems ?? [])[0] ?? 'Nothing could be counted in that photo. Photograph the one bin from above, or count by hand.' };
    const count = whole(counted.reduce((a, i) => a + Number(i.quantity), 0));
    const exact = counted.every((i) => i.quantity_is_exact);
    return { ...base, count, low: count, high: exact ? count : null, exact, basis: counted.map((i) => i.note).filter(Boolean).join(' ') || (exact ? '' : 'Only what is visible was counted; there may be more underneath.'), retake: null };
  }
  const count = whole(data.count);
  if (count === null) return { ...base, count: null, low: null, high: null, exact: false, basis: '', retake: data.retake || 'That photo could not be counted. Photograph the one bin from above, or count by hand.' };
  const exact = !!data.exact;
  // The range always holds the count, whatever came back.
  const low = exact ? count : Math.min(count, whole(data.low) ?? count);
  const high = exact ? count : Math.max(count, whole(data.high) ?? count);
  return { ...base, count, low, high, exact: exact || low === high, basis: String(data.basis ?? '').trim(), retake: null };
}

/**
 * Where a bin stands against its PAR: 'none' (no PAR set), 'below' (reorder), 'ok', or 'unsure' when the
 * range of an estimate reaches both sides of PAR and only a hand count can say. A bin is below PAR when
 * fewer than PAR are on hand.
 */
export function parStatus(par, { qty, low = null, high = null, method = 'hand' } = {}) {
  if (num(par) === null || num(qty) === null) return 'none';
  if (method !== 'photo') return qty < par ? 'below' : 'ok';
  const lo = num(low) ?? qty;
  const hi = high === null || high === undefined ? Infinity : Number(high);
  if (hi < par) return 'below';
  if (lo >= par) return 'ok';
  return 'unsure';
}

/** "12 to 18", or "at least 9" when only what is visible was counted, or null when the count is exact. */
export function rangeText({ low, high, qty, count }) {
  const n = qty ?? count;
  if (low === null || low === undefined || (low === high && low === n)) return null;
  return high === null || high === undefined ? `at least ${low}` : `${low} to ${high}`;
}

/** "bags" for 3 bags, "bag" for 1; "each" stays as it is. */
export const unitWord = (unit, n) => (!unit || unit === 'each' ? (n === 1 ? 'unit' : 'units') : n === 1 ? unit : unit.endsWith('s') || unit.endsWith('x') ? `${unit}es` : `${unit}s`);

/**
 * A new bin count, marked as not yet sent. `estimate` is what readEstimate gave for the photo, if one was
 * taken; `counted` says the person counted the bin themselves, whatever the estimate was.
 */
export function newBinCount({ bin, qty, counted, estimate = null, note = null, countedByName = null }, now = new Date()) {
  const q = num(qty);
  if (q === null || q < 0) throw new Error('Enter how many are in the bin');
  if (!bin?.id) throw new Error('No bin was chosen');
  const est = estimate && estimate.count !== null ? estimate : null;
  const photo = !counted && !!est && q === est.count;
  return {
    id: uuid(),
    bin_id: bin.id,
    qty: q,
    unit: bin.unit ?? 'each',
    method: photo ? 'photo' : 'hand',
    low: photo ? est.low : null,
    high: photo ? est.high : null,
    ai_qty: est?.count ?? null,
    ai_low: est?.low ?? null,
    ai_high: est?.high ?? null,
    ai_exact: est ? est.exact : null,
    ai_model: est?.model ?? null,
    note: String(note ?? '').trim() || null,
    counted_by_name: countedByName,
    counted_at: now.toISOString(),
    _dirty: 'new',
  };
}

/** The newest count of each bin: {bin_id: count}. */
export function latestCounts(counts) {
  const out = {};
  for (const c of counts) if (!out[c.bin_id] || c.counted_at > out[c.bin_id].counted_at) out[c.bin_id] = c;
  return out;
}

/** What to say to the server's reader about a bin, for a server that only takes a note about the photo. */
export const binHint = (bin) => `This photo is of one storage bin, ${bin.code}, which holds ${bin.name}. Count only that product, in ${unitWord(bin.unit, 2)}.`.slice(0, 300);
