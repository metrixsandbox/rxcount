// Bins: the places stock is kept in (a pocket in a fridge, a bin on a cart), each with what belongs in it and
// its PAR, the amount to keep on hand. No storage or network here.

import { uuid } from './counts.js';

/** What a bin's printed 2D label says. The id, not the code: codes repeat from one fridge to the next. */
const PREFIX = 'RXBIN:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const binLabelText = (bin) => `${PREFIX}${bin.id}`;

/** The bin id in a scanned label, or null when what was scanned is not a bin label. */
export function parseBinLabel(text) {
  const t = String(text ?? '').trim();
  if (t.slice(0, PREFIX.length).toUpperCase() !== PREFIX) return null;
  const id = t.slice(PREFIX.length).trim().toLowerCase();
  return UUID.test(id) ? id : null;
}

const UNITS = { ea: 'each', each: 'each', unit: 'each', units: 'each', box: 'box', boxes: 'box', bx: 'box', case: 'case', cases: 'case', cs: 'case', bag: 'bag', bags: 'bag', vial: 'vial', vials: 'vial', pack: 'pack', packs: 'pack', pk: 'pack', kit: 'kit', kits: 'kit' };
export const UNIT_CHOICES = ['each', 'box', 'case', 'bag', 'vial', 'pack', 'kit'];
const unitOf = (text) => {
  const t = String(text ?? '').trim().toLowerCase();
  return t ? (UNITS[t] ?? t.slice(0, 20)) : null;
};

/** "4", "PAR: 12 BOXES", "par 6" -> {par, unit}. par is null when no number is there. */
export function parsePar(text) {
  const m = /(\d+(?:\.\d+)?)\s*([a-z]+)?/i.exec(String(text ?? '').replace(/par\s*[:=-]?\s*/i, ''));
  if (!m) return { par: null, unit: null };
  return { par: Number(m[1]), unit: unitOf(m[2]) };
}

/** Tidies what was typed for a bin. Throws, in words a person can act on, when it cannot be saved. */
export function cleanBin(fields) {
  const code = String(fields.code ?? '').trim().toUpperCase();
  const name = String(fields.name ?? '').trim();
  if (!code) throw new Error('A bin needs a code, such as 03-04-02');
  if (!name) throw new Error('Say what is kept in the bin');
  const blank = fields.par === '' || fields.par === null || fields.par === undefined;
  const par = blank ? null : Number(fields.par);
  if (par !== null && (!Number.isFinite(par) || par < 0)) throw new Error('PAR must be a number, zero or more');
  return {
    code,
    name,
    par,
    unit: unitOf(fields.unit) ?? 'each',
    item_no: String(fields.item_no ?? '').trim() || null,
    note: String(fields.note ?? '').trim() || null,
    location_id: fields.location_id || null,
  };
}

/** A new bin, marked as not yet sent to the server. */
export const newBin = (fields, now = new Date()) => ({ id: uuid(), ...cleanBin(fields), active: true, updated_at: now.toISOString(), _dirty: true });

/** A bin already in the same place under the same code, other than the one being edited. */
export const duplicateOf = (bins, { location_id, code }, exceptId = null) =>
  bins.find((b) => b.id !== exceptId && b.active !== false && (b.location_id ?? null) === (location_id || null) && b.code === String(code ?? '').trim().toUpperCase()) ?? null;

// "2-10" sorts after "2-9": the numbers in a code are compared as numbers.
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const sortBins = (bins) => [...bins].sort((a, b) => collator.compare(a.code, b.code) || collator.compare(a.name, b.name));

/** One line of a pasted list, split on tabs (from a spreadsheet) or commas, with "quoted, cells" kept whole. */
function cells(line, tab) {
  if (tab) return line.split('\t').map((c) => c.trim());
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') (out.push(cur.trim()), (cur = ''));
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const HEADINGS = [
  ['code', /^(shelf|bin|pocket|code|location)/],
  ['par', /^par/],
  ['unit', /^(unit|uom)/],
  ['item_no', /^(item|sku|catalog|product)\s*(no|num|#|id)|^(sku|mfr)/],
  ['brand', /^brand/],
  ['name', /^(generic|name|drug|description|contents|medication|item)/],
];

/**
 * Reads a list pasted from a spreadsheet: one bin per line. With a heading row the columns may be in any
 * order (code, name or generic, brand, PAR, unit, item number); without one they are taken as code, name,
 * PAR, unit, item number. Returns {rows, problems}: rows are ready for newBin, problems name the lines left out.
 */
export function parseBinRows(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => l.trim());
  const rows = [], problems = [];
  if (!lines.length) return { rows, problems };
  const tab = lines.some(({ l }) => l.includes('\t'));
  let columns = ['code', 'name', 'par', 'unit', 'item_no'];
  const first = cells(lines[0].l, tab).map((c) => c.toLowerCase());
  const named = first.map((c) => HEADINGS.find(([, re]) => re.test(c))?.[0] ?? null);
  const isHeading = named.includes('code') && (named.includes('name') || named.includes('par'));
  if (isHeading) {
    // The first column to match a heading keeps it; a second "name"-like column is not read twice.
    columns = named.map((c, i) => (c && named.indexOf(c) === i ? c : null));
    lines.shift();
  }
  const seen = new Set();
  for (const { l, n } of lines) {
    const got = {};
    cells(l, tab).forEach((c, i) => columns[i] && (got[columns[i]] = c));
    const { par, unit } = parsePar(got.par);
    const name = got.name || got.brand || '';
    try {
      // Rows of a printed pocket list that hold nothing ("***") are not bins to count.
      if (/^\W*$/.test(name)) throw new Error('no contents');
      const row = cleanBin({ code: got.code, name, par, unit: got.unit || unit, item_no: got.item_no, note: got.name && got.brand && !/^\W*$/.test(got.brand) ? `Brand: ${got.brand}` : null });
      if (seen.has(row.code)) throw new Error(`the code ${row.code} is in the list twice`);
      seen.add(row.code);
      rows.push(row);
    } catch (e) {
      problems.push({ line: n, text: l.trim().slice(0, 60), why: e.message });
    }
  }
  return { rows, problems };
}
