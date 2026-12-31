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

/**
 * What the server said about a photo of a shelf with several pockets: {estimates, other, retake}.
 * estimates has one entry per pocket, in the pockets' order, each as readEstimate gives; a pocket the server
 * said nothing about has a null count. `other` names stock seen that belongs to no pocket.
 */
export function readShelfEstimate(data, pockets) {
  const none = (retake) => ({ count: null, low: null, high: null, exact: false, basis: '', retake, model: data?.model ?? null, examples: data?.examples_used ?? 0 });
  const list = Array.isArray(data?.pockets) ? data.pockets : null;
  if (!list) return { estimates: pockets.map(() => none('')), other: '', retake: data?.retake || 'The photo could not be read. Try again, or count by hand.' };
  const estimates = pockets.map((_, i) => {
    const got = list.find((p) => Number(p.n) === i + 1);
    return got ? readEstimate({ ...got, retake: got.retake || 'Not clear in the photo.', model: data.model, examples_used: data.examples_used }) : none('Not found in the photo.');
  });
  return { estimates, other: String(data.other ?? '').trim(), retake: estimates.some((e) => e.count !== null) ? '' : String(data.retake ?? '').trim() || 'Nothing could be counted in that photo.' };
}

/** What a teaching photo of a shelf records: one line per pocket a person counted. */
export const shelfExampleNote = (rows) => rows.map(({ bin, qty, n }) => `${n ? `outline ${n}, ` : ''}${bin.code} ${bin.name}: ${qty} ${unitWord(bin.unit, qty)}`).join('; ').slice(0, 1500);

/** The newest count of each bin: {bin_id: count}. */
export function latestCounts(counts) {
  const out = {};
  for (const c of counts) if (!out[c.bin_id] || c.counted_at > out[c.bin_id].counted_at) out[c.bin_id] = c;
  return out;
}

/** What to say to the server's reader about a bin, for a server that only takes a note about the photo. */
export const binHint = (bin) => `This photo is of one storage bin, ${bin.code}, which holds ${bin.name}. Count only that product, in ${unitWord(bin.unit, 2)}.`.slice(0, 300);

const DAY = 86_400_000;

/**
 * What to order to bring every bin back to PAR, from the newest count of each bin.
 * - reorder: below PAR. `order` is how many bring it back up to PAR.
 * - check: a photo estimate whose range reaches both sides of PAR. `order` is given as a range: none if the
 *   most there could be is there, PAR less the fewest if not.
 * - uncounted: has a PAR but no count, or none within `maxAgeDays` (null for any age). An old count says
 *   what was there then, not what to order now; `count` is that old count, when there is one.
 * - noPar: nothing to compare with.
 * - ok: how many bins are at or above PAR.
 * Bins come in the order given (by code); `locationId` keeps one place only.
 */
export function reorderList(bins, onHand, { locationId = '', maxAgeDays = null, now = new Date() } = {}) {
  const out = { reorder: [], check: [], uncounted: [], noPar: [], ok: 0 };
  const oldest = maxAgeDays === null ? -Infinity : now.getTime() - maxAgeDays * DAY;
  for (const bin of bins) {
    if (locationId && bin.location_id !== locationId) continue;
    const count = onHand[bin.id] ?? null;
    if (bin.par === null || bin.par === undefined) {
      out.noPar.push({ bin, count });
      continue;
    }
    if (!count || Date.parse(count.counted_at) < oldest) {
      out.uncounted.push({ bin, count });
      continue;
    }
    const status = parStatus(bin.par, count);
    if (status === 'below') out.reorder.push({ bin, count, order: bin.par - count.qty });
    else if (status === 'unsure') out.check.push({ bin, count, orderMost: Math.max(0, bin.par - (count.low ?? count.qty)) });
    else out.ok++;
  }
  return out;
}

/** The reorder list as rows for a spreadsheet: what to order first, then what to check, then what was not counted. */
export function reorderRows(list, placeName = () => '') {
  const head = ['Status', 'Location', 'Bin', 'Contents', 'Item number', 'On hand', 'Could be', 'PAR', 'Unit', 'Order', 'How counted', 'Counted at', 'Counted by', 'Note'];
  const row = (status, { bin, count, order = '' }) => [
    status, placeName(bin.location_id), bin.code, bin.name, bin.item_no ?? '',
    count ? count.qty : '', count ? (rangeText(count) ?? '') : '', bin.par ?? '', bin.unit ?? 'each', order,
    count ? (count.method === 'photo' ? 'photo estimate' : 'counted by hand') : '', count?.counted_at ?? '', count?.counted_by_name ?? '', count?.note ?? '',
  ];
  return [
    head,
    ...list.reorder.map((r) => row('Reorder', r)),
    ...list.check.map((r) => row('Count by hand', { ...r, order: r.orderMost ? `0 to ${r.orderMost}` : 0 })),
    ...list.uncounted.map((r) => row(r.count ? 'Count is old' : 'Not counted', r)),
  ];
}

// --- What is in stock: one row per bin, for the people who do not walk the shelves ---------------------

/**
 * Every bin with what is on hand. Each row: {bin, count, status, total, expiry, age}.
 * - status: 'below' | 'ok' | 'unsure' (a photo could not settle it) | 'uncounted' | 'none' (no PAR).
 * - total: single items on hand when the bin says how many are in each box, else null.
 * - expiry: 'expired' | 'soon' (within `soonDays`) | ''.
 * - age: whole days since the count, or null.
 * `query` keeps rows whose code, contents, item number, lot or note has every word typed.
 * `only` keeps one kind: 'below' | 'expiring' (expired or soon) | 'uncounted' | 'old' (not counted in `oldDays`).
 */
export function stockRows(bins, onHand, { locationId = '', query = '', only = '', now = new Date(), soonDays = 90, oldDays = 7 } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  // The day on the wall where the stock is, not the day in Greenwich.
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const out = [];
  for (const bin of bins) {
    if (locationId && bin.location_id !== locationId) continue;
    const text = [bin.code, bin.name, bin.item_no, bin.lot, bin.note].filter(Boolean).join(' ').toLowerCase();
    if (!words.every((w) => text.includes(w))) continue;
    const count = onHand[bin.id] ?? null;
    const hasPar = bin.par !== null && bin.par !== undefined;
    const status = !count ? 'uncounted' : hasPar ? parStatus(bin.par, count) : 'none';
    const left = bin.expiry ? Math.round((Date.parse(bin.expiry) - Date.parse(today)) / DAY) : null;
    const expiry = left === null || Number.isNaN(left) ? '' : left < 0 ? 'expired' : left <= soonDays ? 'soon' : '';
    const age = count ? Math.max(0, Math.floor((now.getTime() - Date.parse(count.counted_at)) / DAY)) : null;
    const row = { bin, count, status, total: count && bin.per_pack ? count.qty * bin.per_pack : null, expiry, age };
    if (only === 'below' && status !== 'below') continue;
    if (only === 'expiring' && !expiry) continue;
    if (only === 'uncounted' && count) continue;
    if (only === 'old' && !(age === null || age > oldDays)) continue;
    out.push(row);
  }
  return out;
}

/** How many of each kind are in a set of stock rows, for the figures at the top. */
export const stockTally = (rows, oldDays = 7) => ({
  bins: rows.length,
  below: rows.filter((r) => r.status === 'below').length,
  expiring: rows.filter((r) => r.expiry).length,
  expired: rows.filter((r) => r.expiry === 'expired').length,
  old: rows.filter((r) => r.age === null || r.age > oldDays).length,
});

const STATUS_WORDS = { below: 'Below PAR', ok: 'OK', unsure: 'Count by hand', uncounted: 'Not counted', none: 'No PAR' };
export const statusWord = (status) => STATUS_WORDS[status] ?? '';

/** The stock rows for a spreadsheet. */
export function stockCsvRows(rows, placeName = () => '') {
  const head = ['Location', 'Bin', 'Contents', 'Item number', 'On hand', 'Unit', 'In each', 'In all', 'PAR', 'Status', 'Lot', 'Expiry', 'How counted', 'Could be', 'Counted at', 'Counted by', 'Note'];
  return [head, ...rows.map(({ bin, count, status, total }) => [
    placeName(bin.location_id), bin.code, bin.name, bin.item_no ?? '', count ? count.qty : '', bin.unit ?? 'each', bin.per_pack ?? '', total ?? '',
    bin.par ?? '', statusWord(status), bin.lot ?? '', bin.expiry ?? '',
    count ? (count.method === 'photo' ? 'photo estimate' : 'counted by hand') : '', count ? (rangeText(count) ?? '') : '', count?.counted_at ?? '', count?.counted_by_name ?? '', count?.note ?? bin.note ?? '',
  ])];
}
