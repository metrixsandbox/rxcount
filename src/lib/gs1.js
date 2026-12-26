// GS1 barcode parsing for drug packages.
//
// A 2D DataMatrix on a US drug package (DSCSA) is a GS1 element string: (01) GTIN, (17) expiry, (10) lot and
// (21) serial, in any order. Fixed-length elements run straight into the next; variable-length ones (lot, serial)
// end with the group separator character (ASCII 29, "GS") unless they come last. Linear barcodes on older packages
// are UPC-A ("3" + NDC + check digit) with no lot or expiry.

import { ndcFromGtin } from './ndc.js';

export const GS = String.fromCharCode(29);

// AI -> [title, fixed data length or 0 for variable, max length]
const AI = {
  '00': ['SSCC', 18, 18],
  '01': ['GTIN', 14, 14],
  '02': ['Contained GTIN', 14, 14],
  '10': ['Lot', 0, 20],
  '11': ['Production date', 6, 6],
  '13': ['Packaging date', 6, 6],
  '15': ['Best before', 6, 6],
  '16': ['Sell by', 6, 6],
  '17': ['Expiry', 6, 6],
  '20': ['Variant', 2, 2],
  '21': ['Serial', 0, 20],
  '22': ['Consumer product variant', 0, 20],
  '240': ['Additional product ID', 0, 30],
  '241': ['Customer part number', 0, 30],
  '30': ['Count', 0, 8],
  '37': ['Count of trade items', 0, 8],
  '710': ['NHRN Germany (PZN)', 0, 20],
  '711': ['NHRN France', 0, 20],
  '712': ['NHRN Spain', 0, 20],
  '713': ['NHRN Brazil', 0, 20],
  '714': ['NHRN Portugal', 0, 20],
  '7003': ['Expiry date and time', 10, 10],
};

/** Cleans scanner output: symbology prefixes, separator substitutes, stray whitespace. */
export function normalize(raw) {
  let s = String(raw ?? '');
  s = s.replace(/[\r\n]+$/g, '');
  s = s.replace(/^\](d2|C1|Q3|e0|d1)/, ''); // AIM symbology identifiers: DataMatrix, GS1-128, QR, DataBar
  s = s.replace(/<GS>|\{GS\}|\[GS\]|\\x1d|\\u001d|␝/gi, GS);
  s = s.replace(/\^/g, GS); // a common scanner setting sends "^" for FNC1
  s = s.replace(/^\s+|\s+$/g, '');
  return s;
}

function pickAi(s, i) {
  for (const len of [2, 3, 4]) {
    const ai = s.slice(i, i + len);
    if (AI[ai]) return ai;
  }
  return null;
}

/** "261231" -> {iso: "2026-12-31", ...}; day "00" means the last day of the month. */
export function parseYYMMDD(v) {
  if (!/^\d{6}$/.test(v)) return null;
  const yy = Number(v.slice(0, 2));
  const mm = Number(v.slice(2, 4));
  let dd = Number(v.slice(4, 6));
  if (mm < 1 || mm > 12) return null;
  // GS1 century rule simplified: drug expiry dates are in this century.
  const year = 2000 + yy;
  const endOfMonth = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  const dayGiven = dd !== 0;
  if (!dayGiven) dd = endOfMonth;
  if (dd > endOfMonth) return null;
  const iso = `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  return { iso, dayGiven };
}

/** Parses "(01)00304094902345(17)271231(10)AB123" - the human-readable form printed under barcodes. */
function parseBracketed(s) {
  const out = [];
  const re = /\((\d{2,4})\)([^(]*)/g;
  let m;
  while ((m = re.exec(s))) out.push({ ai: m[1], value: m[2].trim() });
  return out.length ? out : null;
}

/**
 * Parses a GS1 element string. Returns {elements: [{ai, title, value}], warnings: [...]}.
 * Without separators a variable-length lot or serial swallows whatever follows; when that looks likely
 * (a lot or serial that contains another AI's pattern) a warning says so.
 */
export function parseElementString(raw) {
  const s = normalize(raw);
  const warnings = [];
  const bracketed = s.includes('(') ? parseBracketed(s) : null;
  const elements = [];
  if (bracketed) {
    for (const { ai, value } of bracketed) elements.push({ ai, title: AI[ai]?.[0] ?? `AI ${ai}`, value });
    return { elements, warnings };
  }
  let i = 0;
  while (i < s.length) {
    if (s[i] === GS) {
      i++;
      continue;
    }
    const ai = pickAi(s, i);
    if (!ai) {
      warnings.push(`Could not read past position ${i + 1}: "${s.slice(i, i + 12)}"`);
      break;
    }
    const [title, fixed, max] = AI[ai];
    i += ai.length;
    let value;
    if (fixed) {
      value = s.slice(i, i + fixed);
      i += fixed;
      if (s[i] === GS) i++;
    } else {
      const end = s.indexOf(GS, i);
      value = end === -1 ? s.slice(i) : s.slice(i, end);
      i = end === -1 ? s.length : end + 1;
      if (value.length > max) warnings.push(`${title} is longer than GS1 allows (${value.length} > ${max})`);
      if (end === -1 && /(17\d{6}|21[0-9A-Za-z]{4,}|10[0-9A-Za-z]{3,})$/.test(value) && value.length > 8) {
        warnings.push(`${title} may include the next field: the scanner might be dropping the separator`);
      }
    }
    elements.push({ ai, title, value });
  }
  return { elements, warnings };
}

/**
 * Reads anything a scanner or a person may produce for a drug package:
 *   - a GS1 DataMatrix or GS1-128 element string (raw or bracketed)
 *   - a UPC-A / EAN-13 / GTIN-14 number
 * Returns {source, gtin, ndc10digits, gtinCheckOk, expiry, lot, serial, elements, warnings} or null
 * when the text is not a barcode (the caller then tries it as a typed NDC).
 */
export function parseBarcode(raw) {
  const s = normalize(raw);
  if (!s) return null;
  const plain = s.replace(/\s/g, '');
  if (/^\d{12,14}$/.test(plain) && !plain.startsWith('01')) {
    const n = ndcFromGtin(plain);
    if (!n) return null;
    return { source: plain.length === 12 ? 'UPC-A' : `GTIN-${plain.length}`, gtin: plain, ndc10digits: n.ndc10digits, gtinCheckOk: n.checkOk, elements: [], warnings: n.checkOk ? [] : ['The check digit does not match: rescan'] };
  }
  if (!/^(\(\d{2,4}\)|\d{2})/.test(s)) return null;
  const { elements, warnings } = parseElementString(s);
  const get = (ai) => elements.find((e) => e.ai === ai)?.value;
  const gtin = get('01');
  // A GTIN is exactly 14 digits; anything else (such as a typed NDC starting with 01, "0143-9311-10") is not a barcode.
  if (!gtin || !/^\d{14}$/.test(gtin)) return null;
  const n = ndcFromGtin(gtin);
  if (!n) warnings.push('This GTIN does not carry an NDC (not a US drug package, or a non-NDC GS1 prefix)');
  else if (!n.checkOk) warnings.push('The GTIN check digit does not match: rescan');
  const exp = get('17') ? parseYYMMDD(get('17')) : null;
  if (get('17') && !exp) warnings.push(`Expiry "${get('17')}" is not a valid date`);
  return {
    source: 'GS1',
    gtin,
    ndc10digits: n?.ndc10digits ?? null,
    gtinCheckOk: n?.checkOk ?? false,
    expiry: exp,
    lot: get('10') ?? null,
    serial: get('21') ?? null,
    elements,
    warnings,
  };
}

/** Days from today (local) to an ISO date; negative when past. */
export function daysUntil(iso, today = new Date()) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - t) / 86400000);
}
