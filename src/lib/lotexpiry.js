// Finds the lot number and expiry date in text read from a package by on-device text recognition.
// Text recognition makes mistakes, so this is deliberately strict: it returns a value only when the text
// around it says what it is, and leaves a date blank when it could be read two ways.

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };
const MON = '(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*';

const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const year = (s) => (s.length === 2 ? 2000 + Number(s) : Number(s));

function iso(y, m, d) {
  if (y < 2000 || y > 2099 || m < 1 || m > 12) return null;
  const day = d ?? lastDay(y, m);
  if (day < 1 || day > lastDay(y, m)) return null;
  return { expiry: `${y}-${pad(m)}-${pad(day)}`, dayPrinted: d != null };
}

/**
 * Reads one date from the start of `s`. Returns {expiry, dayPrinted, printed} | {ambiguous: true, printed} | null.
 * Formats: 2027-03-31, 2027-03, 31 MAR 2027, MAR 31 2027, MAR 2027, MAR27, 03/2027, 03/27, 03/31/2027.
 * `order` ('MDY' or 'DMY') settles an all-numeric date that could be read either way; it comes from what
 * has been learned about the manufacturer.
 */
export function parseDate(s, order = null) {
  const t = s.toUpperCase();
  let m;
  const done = (r, printed) => (r ? { ...r, printed: printed.trim() } : null);
  if ((m = t.match(/^(20\d{2})[-/. ](\d{1,2})(?:[-/. ](\d{1,2}))?(?!\d)/))) return done(iso(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null), m[0]);
  if ((m = t.match(new RegExp(`^(\\d{1,2})[-/. ]?${MON}[-/., ]*(\\d{4}|\\d{2})(?!\\d)`)))) return done(iso(year(m[3]), MONTHS[m[2]], Number(m[1])), m[0]);
  if ((m = t.match(new RegExp(`^${MON}[-/. ]?(\\d{1,2})[,. ]+(\\d{4})(?!\\d)`)))) return done(iso(Number(m[3]), MONTHS[m[1]], Number(m[2])), m[0]);
  if ((m = t.match(new RegExp(`^${MON}[-/., ]*(\\d{4}|\\d{2})(?!\\d)`)))) return done(iso(year(m[2]), MONTHS[m[1]], null), m[0]);
  if ((m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/))) {
    const a = Number(m[1]), b = Number(m[2]), y = year(m[3]);
    // Month first or day first? Only one reading is possible when one of the numbers is over 12.
    if (a <= 12 && b <= 12 && a !== b) {
      if (order === 'MDY') return done(iso(y, a, b) && { ...iso(y, a, b), byOrder: true }, m[0]);
      if (order === 'DMY') return done(iso(y, b, a) && { ...iso(y, b, a), byOrder: true }, m[0]);
      return { ambiguous: true, printed: m[0] };
    }
    return done(a > 12 ? iso(y, b, a) : iso(y, a, b), m[0]);
  }
  if ((m = t.match(/^(\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/))) return done(iso(year(m[2]), Number(m[1]), null), m[0]);
  return null;
}

const EXP_WORD = /\b(?:EXP(?:IRY|IRES|IRATION)?(?:[\s.]*DATE)?|USE\s*BY|USE\s*BEFORE)\b[\s.:]*/gi;
const LOT_WORD = /\b(?:LOT|BATCH)\b(?:\s*(?:NO\b\.?|NUMBER\b|#))?[\s.:]*/gi;

const DATE_START = new RegExp(`(?<![A-Za-z0-9])(?=\\d|${MON})`, 'gi');

/**
 * Every date in the text that is not labelled as a manufacturing date: [{expiry, dayPrinted, printed}].
 * Used for labels that print the expiry with no "EXP" beside it.
 */
export function bareDates(text, order = null) {
  const out = [];
  let skipTo = 0;
  for (const m of text.matchAll(DATE_START)) {
    if (m.index < skipTo) continue;
    const d = parseDate(text.slice(m.index, m.index + 24), order);
    if (!d) continue;
    skipTo = m.index + d.printed.length;
    if (d.ambiguous || /\b(MFG|MFD|MAN|MANUFACTURED|REV|REVISED)\b[\s.:]*$/i.test(text.slice(Math.max(0, m.index - 16), m.index))) continue;
    out.push(d);
  }
  return out;
}

/**
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note}. Values that were not found are null.
 * Options, from what has been learned about a manufacturer: `order` for numeric dates, and `bareDate` to
 * accept a lone date with no "EXP" beside it.
 */
export function findLotExpiry(text, { order = null, bareDate = false } = {}) {
  const src = String(text ?? '').replace(/[|]/g, 'I').replace(/[“”"']/g, '');
  const out = { lot: null, expiry: null, expiry_as_printed: null, day_was_printed: false, note: null };
  const notes = [];

  // GS1 text printed beside a barcode: (17)YYMMDD and (10)LOT.
  let m = src.match(/\(17\)\s*(\d{2})(\d{2})(\d{2})/);
  if (m) {
    const d = Number(m[3]);
    const r = iso(2000 + Number(m[1]), Number(m[2]), d === 0 ? null : d);
    if (r) Object.assign(out, { expiry: r.expiry, expiry_as_printed: m[0].replace(/\s/g, ''), day_was_printed: r.dayPrinted });
  }
  m = src.match(/\(10\)\s*([A-Za-z0-9-]{2,20})/);
  if (m) out.lot = m[1].toUpperCase();

  if (!out.expiry) {
    for (const w of src.matchAll(EXP_WORD)) {
      const d = parseDate(src.slice(w.index + w[0].length, w.index + w[0].length + 24), order);
      if (!d) continue;
      out.expiry_as_printed = d.printed;
      if (d.ambiguous) notes.push(`The date ${d.printed} could be month first or day first.`);
      else Object.assign(out, { expiry: d.expiry, day_was_printed: d.dayPrinted });
      if (d.byOrder) notes.push(`Read ${d.printed} as ${order === 'MDY' ? 'month/day' : 'day/month'}, as learned for this manufacturer.`);
      break;
    }
  }
  if (!out.expiry && !out.expiry_as_printed && bareDate) {
    const found = bareDates(src, order);
    const distinct = [...new Set(found.map((d) => d.expiry))];
    if (distinct.length === 1) {
      Object.assign(out, { expiry: found[0].expiry, expiry_as_printed: found[0].printed, day_was_printed: found[0].dayPrinted });
      notes.push('This manufacturer prints the expiry without “EXP”; the only date on the label was used.');
    }
  }
  if (!out.lot) {
    for (const w of src.matchAll(LOT_WORD)) {
      const rest = src.slice(w.index + w[0].length, w.index + w[0].length + 24);
      const v = rest.match(/^[A-Za-z0-9][A-Za-z0-9-]{1,19}/)?.[0];
      // A lot has at least one digit; this also skips words that follow "lot" in ordinary sentences.
      if (!v || !/\d/.test(v) || /^(EXP|USE)/i.test(v)) continue;
      out.lot = v.toUpperCase().replace(/-+$/, '');
      break;
    }
  }
  if (out.lot && /[O0I1S5B8Z2]/.test(out.lot)) notes.push('Check look-alike characters in the lot (0/O, 1/I, 5/S, 8/B).');
  out.note = notes.join(' ') || null;
  return out;
}
