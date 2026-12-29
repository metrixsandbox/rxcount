// What the label reader learns about a manufacturer's packages, from lots and dates a person has confirmed.
//
// Nothing here is a trained model. A profile is a few counts:
//   masks   the shapes lot numbers take ("AA9999A": two letters, four digits, a letter), from every confirmed lot
//   order   whether all-numeric dates are month-first or day-first
//   bare    whether the lot or the expiry is printed with no "LOT" / "EXP" beside it
//   reads / clean   how many labels were read, and how many needed no correction
// With those the reader can fix look-alike characters (0/O, 1/I, 5/S, 8/B), settle a date that could be read
// two ways, and find a lot or date that has no label word next to it.

import { findLotExpiry, bareDates, parseDate } from './lotexpiry.js';

const TO_DIGIT = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6' };
const TO_LETTER = { 0: 'O', 1: 'I', 5: 'S', 8: 'B', 2: 'Z', 6: 'G' };

export const emptyProfile = () => ({ reads: 0, clean: 0, masks: {}, order: { MDY: 0, DMY: 0 }, bare: { lot: 0, expiry: 0 } });

/** "AB12C" -> "AA99A". Hyphens and other marks stay as they are. */
export const maskOf = (lot) => String(lot).toUpperCase().replace(/[A-Z]/g, 'A').replace(/\d/g, '9');

/** A lot with every look-alike folded to one form, for comparing a reading with the truth. */
export const foldLookalikes = (s) => fold(s);
const fold = (s) => String(s).toUpperCase().replace(/[OQD]/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');

/**
 * Rewrites `token` to fit `mask` by swapping look-alike characters only. Returns the fitted text, or null
 * when the token cannot fit (wrong length, or a character that is not a look-alike of the right kind).
 */
export function fitToMask(token, mask) {
  const t = String(token).toUpperCase();
  if (t.length !== mask.length) return null;
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i], want = mask[i];
    if (want === '9') {
      if (/\d/.test(c)) out += c;
      else if (TO_DIGIT[c]) out += TO_DIGIT[c];
      else return null;
    } else if (want === 'A') {
      if (/[A-Z]/.test(c)) out += c;
      else if (TO_LETTER[c]) out += TO_LETTER[c];
      else return null;
    } else if (c === want) out += c;
    else return null;
  }
  return out;
}

/** Lot shapes seen at least twice: enough to act on. Most common first. */
export const trustedMasks = (profile) =>
  Object.entries(profile?.masks ?? {}).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([m]) => m);

/** 'MDY' or 'DMY' when every numeric date confirmed so far agrees, otherwise null. */
export function learnedOrder(profile) {
  const o = profile?.order ?? {};
  if (o.MDY > 0 && !o.DMY) return 'MDY';
  if (o.DMY > 0 && !o.MDY) return 'DMY';
  return null;
}

/**
 * Reads lot and expiry from label text, using what has been learned. Returns the same shape as
 * findLotExpiry, plus `learned: true` when the profile changed the answer.
 */
export function readWithProfile(text, profile, { today = new Date() } = {}) {
  const order = learnedOrder(profile);
  const plain = findLotExpiry(text, { today });
  const out = findLotExpiry(text, { order, bareDate: (profile?.bare?.expiry ?? 0) > 0, today });
  const notes = out.note ? [out.note] : [];
  const masks = trustedMasks(profile);

  if (out.lot && masks.length) {
    // Fix look-alikes only when this length of lot has one known shape; otherwise the shape is not settled.
    const sameLength = masks.filter((m) => m.length === out.lot.length);
    if (sameLength.length === 1 && maskOf(out.lot) !== sameLength[0]) {
      const fitted = fitToMask(out.lot, sameLength[0]);
      if (fitted) {
        notes.push(`Lot read as ${out.lot}; changed to ${fitted} to match this manufacturer's lot format.`);
        out.lot = fitted;
      }
    }
  } else if (!out.lot && masks.length) {
    // No "LOT" on the label: look for the one piece of text shaped like this manufacturer's lots.
    const tokens = String(text ?? '').toUpperCase().match(/[A-Z0-9][A-Z0-9-]{2,19}/g) ?? [];
    const hits = new Set();
    for (const t of tokens) {
      if (!/\d/.test(t) || parseDate(t)) continue;
      for (const m of masks) {
        const fitted = fitToMask(t, m);
        if (fitted && (maskOf(t) === m || (profile.bare?.lot ?? 0) > 0)) hits.add(fitted);
      }
    }
    if (hits.size === 1) {
      out.lot = [...hits][0];
      notes.push('No “LOT” was found; this text matches the manufacturer’s lot format.');
    }
  }
  out.note = notes.join(' ') || null;
  out.learned = out.lot !== plain.lot || out.expiry !== plain.expiry;
  return out;
}

/** Adds a lot confirmed some other way (a 2D barcode) to the shapes known for this manufacturer. */
export function learnLot(profile, lot) {
  const p = structuredClone(profile ?? emptyProfile());
  if (lot) p.masks[maskOf(lot)] = (p.masks[maskOf(lot)] ?? 0) + 1;
  return p;
}

/**
 * Learns from one label read that a person has now saved.
 *   text     what the camera read
 *   filled   {lot, expiry} the reader put in the form
 *   lot, expiry   what was saved
 * Returns the updated profile.
 */
export function learnRead(profile, { text, filled, lot, expiry }) {
  const p = learnLot(profile, lot);
  const src = String(text ?? '');
  p.reads++;
  if (lot && expiry && filled?.lot === lot && filled?.expiry === expiry) p.clean++;

  if (expiry) {
    const [y, mo, d] = expiry.split('-').map(Number);
    for (const m of src.matchAll(/(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/g)) {
      const a = Number(m[1]), b = Number(m[2]), yy = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      if (yy !== y || a === b) continue;
      if (a === mo && b === d) p.order.MDY++;
      else if (a === d && b === mo) p.order.DMY++;
    }
    const plain = findLotExpiry(src);
    // No date with "EXP" in front of it, and the saved date is on the label: this manufacturer prints it bare.
    if (((!plain.expiry && !plain.expiry_as_printed) || plain.expiry_uncaptioned) && bareDates(src, learnedOrder(p)).some((x) => x.expiry === expiry)) p.bare.expiry++;
  }
  if (lot && !findLotExpiry(src).lot) {
    const tokens = src.toUpperCase().match(/[A-Z0-9][A-Z0-9-]{2,19}/g) ?? [];
    if (tokens.some((t) => fold(t) === fold(lot))) p.bare.lot++;
  }
  return p;
}

/** "AA9999-9" -> "2 letters, 4 digits, -, 1 digit". */
function maskInWords(mask) {
  return (mask.match(/A+|9+|[^A9]+/g) ?? [])
    .map((run) => (run[0] === 'A' ? `${run.length} letter${run.length === 1 ? '' : 's'}` : run[0] === '9' ? `${run.length} digit${run.length === 1 ? '' : 's'}` : run))
    .join(', ');
}

/**
 * What the reader will do differently for this manufacturer, in a sentence for the person holding the
 * phone, or null when nothing has been learned yet that changes a reading.
 */
export function describeProfile(profile) {
  const parts = [];
  const masks = trustedMasks(profile);
  if (masks.length) parts.push(`lots look like ${masks.slice(0, 2).map(maskInWords).join(' or ')}`);
  const order = learnedOrder(profile);
  if (order) parts.push(`dates in numbers are ${order === 'MDY' ? 'month first' : 'day first'}`);
  if ((profile?.bare?.expiry ?? 0) > 0) parts.push('the expiry is printed without “EXP”');
  return parts.length ? `Learned for this manufacturer: ${parts.join('; ')}.` : null;
}

/** For one product: lot shapes from the product itself when it has enough, otherwise the manufacturer's. */
export function combine(product, labeler) {
  const base = labeler ?? emptyProfile();
  return { ...base, masks: trustedMasks(product).length ? product.masks : base.masks };
}

/** "8 of the last 10 labels needed no correction", from a string of 1s and 0s. */
export function accuracy(outcomes, window = 20) {
  const s = String(outcomes ?? '');
  const rate = (part) => (part.length ? Math.round((100 * [...part].filter((c) => c === '1').length) / part.length) : null);
  return { total: s.length, recent: rate(s.slice(-window)), first: s.length >= window * 2 ? rate(s.slice(0, window)) : null, window: Math.min(window, s.length) };
}
