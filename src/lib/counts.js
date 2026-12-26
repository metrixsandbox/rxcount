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

const keyOf = (e) => [e.location_id ?? '', e.ndc11 ?? `d:${(e.description ?? '').toLowerCase()}`, e.lot ?? '', e.expiry ?? '', e.unit].join('|');

/**
 * Totals of the entries that are not voided, one row per location, drug, lot, expiry and unit.
 * `items` maps ndc11 to what is known about the drug; `locations` maps id to name.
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
        lot: e.lot,
        expiry: e.expiry,
        unit: e.unit,
        qty: 0,
        entries: 0,
        last: e.counted_at,
      };
      rows.set(k, row);
    }
    row.qty += e.qty;
    row.entries++;
    if (e.counted_at > row.last) row.last = e.counted_at;
  }
  return [...rows.values()].sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name) ||
    (a.expiry ?? '').localeCompare(b.expiry ?? '') || (a.lot ?? '').localeCompare(b.lot ?? ''));
}

/** 'expired', 'soon' (within `soonDays`) or '' for an ISO date. */
export function expiryFlag(iso, today = new Date(), soonDays = 90) {
  if (!iso) return '';
  const d = daysUntil(iso, today);
  return d < 0 ? 'expired' : d <= soonDays ? 'soon' : '';
}

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // keep spreadsheets from running a cell as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function summaryCsv(rows) {
  const head = ['Location', 'NDC', 'Name', 'Strength', 'Form', 'Package', 'Lot', 'Expiry', 'Quantity', 'Unit', 'Entries', 'Last counted'];
  const lines = rows.map((r) => [r.location, r.ndc11 ? hyphen11(r.ndc11) : '', r.name, r.strength, r.form, r.package_description, r.lot, r.expiry, r.qty, r.unit, r.entries, r.last]);
  return [head, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/**
 * A list to post on a cart or cabinet: summary rows ordered by expiry, soonest first (rows with no expiry
 * last), with the first item to expire picked out. Returns {rows, first, expired, missing}.
 */
export function expiryReport(rows, today = new Date()) {
  const sorted = [...rows].sort((a, b) =>
    (a.expiry ? 0 : 1) - (b.expiry ? 0 : 1) || (a.expiry ?? '').localeCompare(b.expiry ?? '') || a.name.localeCompare(b.name) || (a.lot ?? '').localeCompare(b.lot ?? ''));
  return {
    rows: sorted,
    first: sorted.find((r) => r.expiry) ?? null,
    expired: sorted.filter((r) => expiryFlag(r.expiry, today) === 'expired').length,
    missing: sorted.filter((r) => !r.expiry || !r.lot).length,
  };
}

/** "March 31, 2027" from an ISO date, without time-zone drift. */
export function longDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}
