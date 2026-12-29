// Count entries: making them, adding them up, exporting them. No storage or network here.

import { hyphen11 } from './ndc.js';
import { daysUntil } from './gs1.js';

export const uuid = () => crypto.randomUUID();

/** A new entry, marked as not yet sent to the server. */
export function newEntry({ sessionId, locationId, ndc11 = null, description = null, lot = null, expiry = null, qty, unit, method, note = null, countedByName = null }, now = new Date()) {
  const q = Number(qty);
  if (!Number.isFinite(q) || q < 0) throw new Error('Quantity must be zero or more');
  if (!ndc11 && !description) throw new Error('An entry needs an NDC or a description');
  if (!['package', 'each'].includes(unit)) throw new Error(`Unknown unit "${unit}"`);
  return {
    id: uuid(),
    session_id: sessionId,
    location_id: locationId ?? null,
    ndc11,
    description: ndc11 ? null : description,
    lot: lot || null,
    expiry: expiry || null,
    qty: q,
    unit,
    method,
    note: note || null,
    counted_by_name: countedByName,
    counted_at: now.toISOString(),
    voided_at: null,
    _dirty: 'new',
  };
}

// Lots are compared without regard to capitals or stray spaces, so a typed "a1b2" and a scanned "A1B2" are one line.
const lotKey = (lot) => (lot ?? '').trim().toUpperCase();
/** Which line of the totals an entry belongs to: entries alike in place, drug, lot, expiry and unit share one. */
export const keyOf = (e) => [e.location_id ?? '', e.ndc11 ?? `d:${(e.description ?? '').trim().toLowerCase()}`, lotKey(e.lot), e.expiry ?? '', e.unit].join('|');

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(iso) {
  const m = typeof iso === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** The calendar day (YYYY-MM-DD) of a timestamp where the phone is, not in UTC. */
export function localDay(timestamp) {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Totals of the entries that are not voided, one row per location, drug, lot, expiry and unit.
 * `items` maps ndc11 to what is known about the drug; `locations` maps id to name.
 * Each row also says when it was counted (`earliest` to `last`) and by whom (`counted_by`, a list of names).
 */
export function summarize(entries, items = {}, locations = {}) {
  const rows = new Map();
  for (const e of entries) {
    if (e.voided_at) continue;
    const k = keyOf(e);
    let row = rows.get(k);
    if (!row) {
      const item = e.ndc11 ? items[e.ndc11] : null;
      row = {
        key: k,
        location_id: e.location_id,
        location: locations[e.location_id] ?? '',
        ndc11: e.ndc11,
        name: item?.name ?? e.description ?? (e.ndc11 ? `NDC ${hyphen11(e.ndc11)}` : ''),
        strength: item?.strength ?? '',
        form: item?.form ?? '',
        package_description: item?.package_description ?? '',
        lot: e.lot ? e.lot.trim() || null : null,
        expiry: e.expiry,
        unit: e.unit,
        qty: 0,
        entries: 0,
        earliest: e.counted_at,
        last: e.counted_at,
        counted_by: [],
      };
      rows.set(k, row);
    }
    row.qty += e.qty;
    row.entries++;
    if (e.counted_at > row.last) row.last = e.counted_at;
    if (e.counted_at < row.earliest) row.earliest = e.counted_at;
    if (e.counted_by_name && !row.counted_by.includes(e.counted_by_name)) row.counted_by.push(e.counted_by_name);
  }
  for (const row of rows.values()) row.qty = Math.round(row.qty * 1000) / 1000; // 0.1 + 0.2 is 0.3, not 0.30000000000000004
  return [...rows.values()].sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name) ||
    (a.expiry ?? '').localeCompare(b.expiry ?? '') || (a.lot ?? '').localeCompare(b.lot ?? ''));
}

/** 'expired', 'soon' (within `soonDays`) or '' for an ISO date. A date is good through its own day. */
export function expiryFlag(iso, today = new Date(), soonDays = 90) {
  if (!isIsoDate(iso)) return '';
  const d = daysUntil(iso, today);
  return d < 0 ? 'expired' : d <= soonDays ? 'soon' : '';
}

export const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[\t\r]|^\s*[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // keep spreadsheets from running a cell as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function summaryCsv(rows) {
  const head = ['Location', 'NDC', 'Name', 'Strength', 'Form', 'Package', 'Lot', 'Expiry', 'Quantity', 'Unit', 'Entries', 'Last counted', 'Counted by'];
  const lines = rows.map((r) => [r.location, r.ndc11 ? hyphen11(r.ndc11) : '', r.name, r.strength, r.form, r.package_description, r.lot, r.expiry, r.qty, r.unit, r.entries, r.last, (r.counted_by ?? []).join('; ')]);
  return [head, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/**
 * A list to post on a cart or cabinet: summary rows ordered by expiry, soonest first (rows with no usable
 * expiry last), with the first item to expire picked out. Rows counted as zero are left off: nothing is there.
 *
 * Returns {rows, first, next, nextRows, expired, soon, noExpiry, noLot, missing, checkedFrom, checkedTo, checkedBy}:
 *   first     the earliest dated row, expired or not
 *   next      the earliest dated row that has not expired: the date to post as "first to expire"
 *   nextRows  every row sharing that date
 *   missing   rows with no lot or no usable expiry (noExpiry and noLot count each on its own)
 *   checkedFrom, checkedTo  the first and last local day (YYYY-MM-DD) the rows were counted, '' if unknown
 *   checkedBy the names of those who counted them
 */
export function expiryReport(rows, today = new Date()) {
  const dated = (r) => isIsoDate(r.expiry);
  const sorted = rows.filter((r) => r.qty !== 0).sort((a, b) =>
    (dated(a) ? 0 : 1) - (dated(b) ? 0 : 1) || (dated(a) ? a.expiry.localeCompare(b.expiry) : 0) || a.name.localeCompare(b.name) || (a.lot ?? '').localeCompare(b.lot ?? ''));
  const next = sorted.find((r) => dated(r) && expiryFlag(r.expiry, today) !== 'expired') ?? null;
  const times = sorted.flatMap((r) => [r.earliest, r.last]).filter(Boolean).sort();
  return {
    rows: sorted,
    first: sorted.find(dated) ?? null,
    next,
    nextRows: next ? sorted.filter((r) => r.expiry === next.expiry) : [],
    expired: sorted.filter((r) => expiryFlag(r.expiry, today) === 'expired').length,
    soon: sorted.filter((r) => expiryFlag(r.expiry, today) === 'soon').length,
    noExpiry: sorted.filter((r) => !dated(r)).length,
    noLot: sorted.filter((r) => !r.lot).length,
    missing: sorted.filter((r) => !dated(r) || !r.lot).length,
    checkedFrom: times.length ? localDay(times[0]) : '',
    checkedTo: times.length ? localDay(times[times.length - 1]) : '',
    checkedBy: [...new Set(sorted.flatMap((r) => r.counted_by ?? []))],
  };
}

/**
 * "March 31, 2027" from an ISO date, without time-zone drift; "Mar 31, 2027" with month = 'short'.
 * Anything that is not a real date comes back as it was given, so a bad value is seen, not hidden.
 */
export function longDate(iso, month = 'long') {
  if (!iso) return '';
  if (!isIsoDate(iso)) return String(iso);
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { year: 'numeric', month, day: 'numeric' });
}
