// Bins: the places stock is kept in (a pocket in a fridge, a bin on a cart), each with what belongs in it and
// its PAR, the amount to keep on hand. No storage or network here.

import { uuid, isIsoDate } from './counts.js';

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

/**
 * The edges of a pocket as drawn on a photo: {x, y, w, h} as fractions of the picture, kept inside it.
 * Null for anything that is not a box of a usable size.
 */
export function cleanRegion(r) {
  if (!r || typeof r !== 'object') return null;
  const f = (v) => Math.round(Math.min(1, Math.max(0, Number(v))) * 1000) / 1000;
  if (![r.x, r.y, r.w, r.h].every((v) => Number.isFinite(Number(v)))) return null;
  const x = f(r.x), y = f(r.y), w = f(Math.min(Number(r.w), 1 - x)), h = f(Math.min(Number(r.h), 1 - y));
  return w >= 0.03 && h >= 0.03 ? { x, y, w, h } : null;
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
  const expiry = String(fields.expiry ?? '').trim() || null;
  if (expiry && !isIsoDate(expiry)) throw new Error('The expiry is not a date');
  const each = fields.per_pack === '' || fields.per_pack === null || fields.per_pack === undefined ? null : Number(fields.per_pack);
  if (each !== null && (!Number.isFinite(each) || each <= 0)) throw new Error('How many are in each must be a number above zero');
  return {
    code,
    name,
    par,
    unit: unitOf(fields.unit) ?? 'each',
    item_no: String(fields.item_no ?? '').trim() || null,
    note: String(fields.note ?? '').trim() || null,
    location_id: fields.location_id || null,
    // The stock on hand: one lot and expiry (the earliest, when there are several), and how many single
    // items are in each thing counted (10 syringes in a box). All optional.
    lot: String(fields.lot ?? '').trim().toUpperCase() || null,
    expiry,
    per_pack: each,
    // For a pocket of a shelf: where it is and how its stock sits ("back left, boxes on end, one layer").
    arrangement: String(fields.arrangement ?? '').trim().slice(0, 200) || null,
    // Only named when edges were drawn, so that a database without the column (before migration 0011) still takes the other bins.
    ...(cleanRegion(fields.region) ? { region: cleanRegion(fields.region) } : {}),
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

// --- Shelves: one bin or drawer that holds several products, each in its own pocket ---------------------

/**
 * A pocket is a bin whose code is the shelf's code, a slash and its own part: "02-01/3" is pocket 3 of
 * shelf 02-01. The pockets of a shelf are counted together from one photo. Returns the shelf's code, or
 * null for a bin that stands alone.
 */
export function shelfOf(bin) {
  const code = String(bin?.code ?? '');
  const at = code.lastIndexOf('/');
  return at > 0 && at < code.length - 1 ? code.slice(0, at).trim() : null;
}

/** The pockets of one shelf in one place, in order. */
export const pocketsOf = (bins, shelf, locationId = null) =>
  sortBins(bins.filter((b) => b.active !== false && (b.location_id ?? null) === (locationId || null) && shelfOf(b) === shelf));

/** The code for the next pocket added to a shelf: "02-01/4" after three. */
export function nextPocketCode(bins, shelf, locationId = null, also = []) {
  const taken = new Set([...pocketsOf(bins, shelf, locationId).map((b) => b.code), ...also]);
  for (let n = 1; ; n++) if (!taken.has(`${shelf}/${n}`)) return `${shelf}/${n}`;
}

/** Tidies what was typed for a shelf's code. Throws when it cannot be one. */
export function cleanShelf(text) {
  const code = String(text ?? '').trim().toUpperCase().replace(/\/+$/, '');
  if (!code) throw new Error('Give the shelf or drawer its code, such as 02-01 or A-19');
  if (code.includes('/')) throw new Error('A shelf code cannot have a slash in it');
  return code;
}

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

// --- Finding a bin from the words on its own label ----------------------------------------------------

// Words that say little about which bin a label belongs to.
const FILLER = new Set(['IN', 'OF', 'AND', 'THE', 'FOR', 'WITH', 'PAR', 'ONLY', 'ML', 'MG', 'MCG', 'GM', 'G', 'L', 'U', 'USP', 'INJ', 'INJECTION', 'SOLUTION', 'SOLN']);
const MEASURES = new Set(['ML', 'L', 'MG', 'MCG', 'G', 'GM', 'KG', 'MEQ', 'MMOL', 'U', 'UNIT', 'UNITS', 'IU', 'MM', 'CM', 'GA', 'FR']);
/**
 * The amounts and the words in a piece of text: "0.45% Sodium Chloride 1000ML" -> amounts 0.45%, 1000ML;
 * words SODIUM, CHLORIDE. A number is kept with the measure after it, so that "3 mL" on a bin is not found
 * in a label that only has a 3 somewhere in it.
 */
function parts(text) {
  const up = String(text ?? '').toUpperCase();
  const amounts = new Set();
  for (const m of up.matchAll(/(\d+(?:\.\d+)?)\s*(%|[A-Z]+)?/g)) amounts.add(`${Number(m[1])}${m[2] === '%' || MEASURES.has(m[2]) ? m[2] : ''}`);
  const words = new Set((up.match(/[A-Z]+/g) ?? []).filter((t) => t.length > 1 && !FILLER.has(t)));
  return { numbers: amounts, words };
}

/** True when two words are the same or one misread letter apart (longer words only: short ones are too alike). */
function near(a, b) {
  if (a === b) return true;
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, slips = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) (i++, j++);
    else if (++slips > 1) return false;
    else if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else (i++, j++);
  }
  return slips + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Which bins the text read from a bin's own label could belong to, best first: [{bin, score, by}].
 * - by 'item': the bin's item number is printed there. by 'code': its bin code is. Both score 2.
 * - by 'name': the label names what the bin holds. Every number in the bin's name (strength, volume) must
 *   be on the label with its measure, since "0.45%" and "0.9%" differ by nothing else, and most of its words; score is the
 *   share of its words found, up to 1.
 */
export function matchBins(text, bins) {
  const raw = String(text ?? '').toUpperCase();
  const squeezed = raw.replace(/\s+/g, '');
  const runs = new Set(raw.match(/[A-Z0-9]{4,}/g) ?? []);
  const seen = parts(raw);
  const out = [];
  for (const bin of bins) {
    const item = String(bin.item_no ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (item.length >= 4 && runs.has(item)) {
      out.push({ bin, score: 2, by: 'item' });
      continue;
    }
    const code = String(bin.code ?? '').toUpperCase().replace(/\s+/g, '');
    if (code.length >= 4 && /\d/.test(code)) {
      const at = squeezed.indexOf(code);
      // Not part of a longer number: "03-04-02" is not found inside "103-04-021".
      if (at >= 0 && !/\d/.test(squeezed[at - 1] ?? '') && !/\d/.test(squeezed[at + code.length] ?? '')) {
        out.push({ bin, score: 2, by: 'code' });
        continue;
      }
    }
    const want = parts(bin.name);
    if (!want.words.size || ![...want.numbers].every((n) => seen.numbers.has(n))) continue;
    let found = 0, long = false;
    for (const w of want.words) {
      if ([...seen.words].some((s) => near(w, s))) {
        found++;
        long ||= w.length >= 4;
      }
    }
    const score = found / want.words.size;
    if (long && score >= 0.6) out.push({ bin, score, by: 'name' });
  }
  return out.sort((a, b) => b.score - a.score || a.bin.code.localeCompare(b.bin.code));
}

/**
 * The one bin a reading points at, or null when it points at none or could be more than one: a single bin
 * found by its item number or code, or a single bin whose whole name is on the label with no other bin close.
 */
export function clearMatch(matches) {
  if (!matches.length) return null;
  const [top, next] = matches;
  if (top.score === 2) return !next || next.score < 2 ? top : null;
  return top.score === 1 && (!next || next.score <= 0.75) ? top : null;
}

// --- Adding a bin from the words on its label ---------------------------------------------------------

// An item number as bins are labelled with them: mostly digits, at least five characters, perhaps with a
// letter or two in front ("H938702") or hyphens inside ("21-7302-24"). Not an amount such as "1000ML".
const ITEM_NO = /(?<![A-Z0-9.])[A-Z]{0,2}\d(?:[\d-]{3,}\d)(?![A-Z0-9%.])/g;

// Where a bin sits, as shelves are labelled: "V-02-01-XX", "A-3-12", "03-04-02". Short parts joined by
// hyphens, starting with a letter or two, or three or more parts when it is all digits.
const PLACE = /(?<![A-Z0-9])(?:[A-Z]{1,3}(?: ?[-–—_] ?[A-Z0-9]{1,3}){2,4}|\d{1,2}(?: ?[-–—_] ?[A-Z0-9]{1,3}){2,4})(?![A-Z0-9])/;

/**
 * What a bin's own label says, as the fields of a new bin: {code, name, item_no, par, unit}.
 * A label that gives the bin's place ("V-02-01-XX") is taken as that and nothing else: other words in the
 * picture are from the packages behind it, and what the bin holds is asked for next. Anything the label
 * does not give is '' (or null for par and unit). `text` is what the reader saw, one printed line per line.
 * A label reads like "0.45% SODIUM CHLORIDE 1000ML - 1549997", or "3ML SYRINGES" over "046953 - PAR: 4".
 */
export function binFromLabel(text) {
  let par = null, unit = null, item_no = '', code = '';
  const names = [], beside = [];
  for (let line of String(text ?? '').toUpperCase().split(/\r?\n/)) {
    const place = code ? null : PLACE.exec(line);
    if (place && /\d/.test(place[0])) {
      code = place[0].replace(/ ?[-–—_] ?/g, '-');
      line = line.replace(place[0], ' ');
    }
    const p = /\bPAR\b\s*[:=-]?\s*\d+(?:\.\d+)?(?:\s*(?:BOX(?:ES)?|BX|CASES?|CS|BAGS?|VIALS?|PACKS?|PK|KITS?|EA(?:CH)?))?/.exec(line);
    if (p) {
      if (par === null) ({ par, unit } = parsePar(p[0]));
      line = line.replace(p[0], ' ');
    }
    for (const m of line.match(ITEM_NO) ?? []) {
      // Five digits or more: "40-200" on a strength line is not an item number.
      if (m.replace(/\D/g, '').length < 5) continue;
      if (!item_no) item_no = m;
      line = line.replace(m, ' ');
    }
    // What is left names the contents, if it has a real word in it; a bare "PAR" or stray marks do not.
    line = line.replace(/\bPAR\b/g, ' ').replace(/[\s\-–—:|]+$/g, '').replace(/^[\s\-–—:|]+/g, '').replace(/\s{2,}/g, ' ').trim();
    if (/[A-Z]{3,}/.test(line)) (place ? beside : names).push(line);
  }
  return { code, name: (code ? beside : names).join(' ').slice(0, 120), item_no, par, unit };
}

/** A code for a bin whose label has none: its item number, or the next free number in its place. */
export function suggestCode(bins, { code = '', item_no = '', location_id = null } = {}) {
  if (code) return code;
  const here = bins.filter((b) => (b.location_id ?? null) === (location_id || null));
  const taken = new Set(here.map((b) => b.code));
  const item = String(item_no ?? '').trim().toUpperCase();
  if (item && !taken.has(item)) return item;
  for (let n = here.length + 1; ; n++) {
    const code = `BIN-${String(n).padStart(3, '0')}`;
    if (!taken.has(code)) return code;
  }
}

/**
 * What an FDA package description says about the outer pack: "10 VIAL, SINGLE-DOSE in 1 CARTON" gives
 * {unit: 'box', per_pack: 10}. Null when it describes a single item or cannot be read.
 */
export function packOf(description) {
  const m = /^\s*(\d+)\s+[^()]*?\bin 1 (carton|box|case|package|tray|kit|pouch|bag)\b/i.exec(String(description ?? ''));
  const n = m ? Number(m[1]) : 0;
  if (n < 2) return null;
  const outer = m[2].toLowerCase();
  return { unit: outer === 'case' ? 'case' : outer === 'kit' ? 'kit' : outer === 'bag' || outer === 'pouch' ? 'bag' : 'box', per_pack: n };
}
