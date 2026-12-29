// Finds the lot number and expiry date in text read from a package by on-device text recognition.
// Text recognition makes mistakes, so this is deliberately strict: it returns a value only when the text
// around it says what it is, and leaves a date blank when it could be read two ways.

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
// Month names as printed: the short form or the whole word, nothing else. ("AUGMENTIN 28" is not August.)
const MON_ALT = 'JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEPT?(?:EMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?';
const MON = `(${MON_ALT})\\.?`;
// The same, plus short month names with one look-alike character misread (0CT, JU1, 5EP).
const MON_VARIANTS = { '0CT': 10, N0V: 11, '0EC': 12, JU1: 7, JUI: 7, '5EPT': 9, '5EP': 9, AU6: 8, FE8: 2 };
const MON_LOOSE = `(${Object.keys(MON_VARIANTS).join('|')}|${MON_ALT})\\.?`;
const monthOf = (s) => MON_VARIANTS[s] ?? MONTHS[s.slice(0, 3)];
// A date ends where the letters and digits end: "03/20Z7" is not March 2020.
const END = '(?![A-Z0-9])';

const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function iso(y, m, d) {
  if (y < 2000 || y > 2099 || m < 1 || m > 12) return null;
  const day = d ?? lastDay(y, m);
  if (day < 1 || day > lastDay(y, m)) return null;
  return { expiry: `${y}-${pad(m)}-${pad(day)}`, dayPrinted: d != null };
}

// The date patterns are built twice: once strictly from digits, and once allowing the letters that text
// recognition confuses with digits (O for 0, I or L for 1, S for 5, B for 8, Z for 2).
const LOOKALIKE = { O: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' };
function patterns(D, M, zero) {
  const Y = `(2${zero}${D}{2}|${D}{2})`;
  const Y4 = `(2${zero}${D}{2})`;
  return {
    ymd: new RegExp(`^${Y4}([-/. ])(${D}{1,2})(?:\\2(${D}{1,2}))?${END}`),
    yMd: new RegExp(`^${Y4}([-/. ]?)${M}(?:\\2(${D}{1,2}))?${END}`),
    dMy: new RegExp(`^(${D}{1,2})[-/. ]?${M}[-/., ]*${Y}${END}`),
    Mdy: new RegExp(`^${M}[-/. ]?(${D}{1,2})[,. ]+${Y4}${END}`),
    My: new RegExp(`^${M}[-/., ]*${Y}${END}`),
    abc: new RegExp(`^(${D}{1,2})([-/.])(${D}{1,2})\\2${Y}${END}`),
    my: new RegExp(`^(${D}{1,2})(?:[-/.]${Y}| ${Y4})${END}`),
  };
}
// Two digits, one character that is neither a digit nor a look-alike of one, then a year: 08r2029.
const JUNK_SEP = new RegExp(`^(\\d{2})[^0-9OILSBZ\\s](20\\d{2})${END}`);
const STRICT = patterns('\\d', MON, '0');
const LOOSE = patterns('[0-9OILSBZ]', MON_LOOSE, '[0O]');

function readDate(t, order, P, loose) {
  let bad = false;
  // A number as printed. A group of look-alike letters with no real digit in it is a word, not a number.
  const num = (s) => {
    if (!/\d/.test(s)) bad = true;
    return Number(s.replace(/[OILSBZ]/g, (c) => LOOKALIKE[c]));
  };
  const year = (s) => (s.length === 2 ? 2000 + num(s) : num(s));
  const done = (r, printed) => (r && !bad ? { ...r, printed: printed.trim(), ...(loose ? { repaired: true } : {}) } : null);
  let m;
  if ((m = t.match(P.ymd))) return done(iso(year(m[1]), num(m[3]), m[4] ? num(m[4]) : null), m[0]);
  if ((m = t.match(P.yMd))) return done(iso(year(m[1]), monthOf(m[3]), m[4] ? num(m[4]) : null), m[0]);
  if ((m = t.match(P.dMy))) return done(iso(year(m[3]), monthOf(m[2]), num(m[1])), m[0]);
  if ((m = t.match(P.Mdy))) return done(iso(year(m[3]), monthOf(m[1]), num(m[2])), m[0]);
  if ((m = t.match(P.My))) return done(iso(year(m[2]), monthOf(m[1]), null), m[0]);
  if ((m = t.match(P.abc))) {
    const a = num(m[1]), b = num(m[3]), y = year(m[4]);
    if (bad) return null;
    // Month first or day first? Only one reading is possible when one of the numbers is over 12.
    if (a <= 12 && b <= 12 && a !== b) {
      if (order === 'MDY') return done(iso(y, a, b) && { ...iso(y, a, b), byOrder: true }, m[0]);
      if (order === 'DMY') return done(iso(y, b, a) && { ...iso(y, b, a), byOrder: true }, m[0]);
      return { ambiguous: true, printed: m[0] };
    }
    return done(a > 12 ? iso(y, b, a) : iso(y, a, b), m[0]);
  }
  if ((m = t.match(P.my))) return done(iso(year(m[2] ?? m[3]), num(m[1]), null), m[0]);
  // "08r2029": every digit of a month and a four-digit year is there, and the mark between them was misread.
  if (loose && (m = t.match(JUNK_SEP))) return done(iso(Number(m[2]), Number(m[1]), null) && { ...iso(Number(m[2]), Number(m[1]), null), separator: true }, m[0]);
  return null;
}

/**
 * Reads one date from the start of `s`. Returns {expiry, dayPrinted, printed} | {ambiguous: true, printed} | null.
 * Formats: 2027-03-31, 2027-03, 2027-MAR-31, 31 MAR 2027, MAR 31 2027, MAR 2027, MAR27, 03/2027, 03/27,
 * 03 2027, 03/31/2027, 1JUN2027, 12 JUN 27 (12 June 2027).
 * `order` ('MDY' or 'DMY') settles an all-numeric date that could be read either way; it comes from what
 * has been learned about the manufacturer.
 * With `loose`, a date that only makes sense once look-alike characters are swapped ("O3/2O27", "15 0CT
 * 2027"), or whose one separator was misread ("08r2029"), is read too, and comes back marked `repaired: true`. Use it only where the text is known to be a
 * date, such as straight after "EXP".
 */
export function parseDate(s, order = null, { loose = false } = {}) {
  const t = String(s).toUpperCase();
  return readDate(t, order, STRICT, false) ?? (loose ? readDate(t, order, LOOSE, true) : null);
}

const SEP = '[\\s.:;-]*';
// Words that say "this is the expiry": EXP, EXP. DATE, EXP.D, EXPIRY, USE BY / USE-BY, USE BEFORE, BEST BEFORE,
// and on compounded products BUD / BEYOND USE DATE.
const EXP_WORD = new RegExp(`(?<![A-Za-z])(?:EXP(?:IRY|IRES|IRATION)?(?:[\\s.]*(?:DATE|DT|D)\\b)?|USE[\\s-]*BY|USE[\\s-]*BEFORE|BEST[\\s-]*BEFORE|BEYOND[\\s-]*USE(?:\\s*DATE)?|BUD(?![A-Za-z]))${SEP}`, 'gi');
// Words that say "this is the lot": LOT, LOT NO., LOT N°, LOT #, BATCH, BATCH #, CONTROL NO., B/N, B.N, BN.
const NO = '(?:N[O0]\\b\\.?|N[°º]|NUMBER\\b|#)';
const LOT_WORD = new RegExp(`(?<![A-Za-z])(?:(?:L[O0]T(?![A-Za-z])|BATCH\\b|B\\s?/\\s?N[O0]?\\b|B\\.\\s?N\\b|BN\\b)(?:\\s*${NO})?|CONTROL\\s*${NO})${SEP}`, 'gi');
// The two-letter forms turn up by chance in misread print ("qe BN"), so they count only with the value beside them.
const WEAK_LOT_WORD = /^B[\s./]*N/i;
// Words that say a date is NOT the expiry: when it was made, compounded, packed or printed.
const NOT_EXPIRY = /(?<![A-Za-z])(?:MFG|MFD|MAN|MANUF|MANUFACTUR(?:ED?|ING)|REV|REVISED|REVISION|PREP|PREPARED|COMPOUND(?:ED|ING)|FAB|PROD|PRODUCTION|PACKED|PACKAGED|PKD|MADE)(?![A-Za-z])[\s.]*(?:(?:DATE|DT|D|ON)(?![A-Za-z]))?[\s.:;,-]*$/i;
// "LOT / EXP" printed as one heading, with both values after it or on the line below.
const LOT_EXP_HEAD = new RegExp(`(?<![A-Za-z])L[O0]T(?:\\s*${NO})?[\\s/&,.:;|-]*EXP(?:IRY)?(?:[\\s.]*DATE\\b)?${SEP}`, 'gi');
const EXP_LOT_HEAD = new RegExp(`(?<![A-Za-z])EXP(?:IRY)?(?:[\\s.]*DATE\\b)?[\\s/&,.:;|-]*(?:L[O0]T(?![A-Za-z])(?:\\s*${NO})?|CONTROL\\s*${NO})${SEP}`, 'gi');

const DATE_START = new RegExp(`(?<![A-Za-z0-9])(?=\\d|${MON})`, 'gi');

/**
 * Every date in the text, in order: [{expiry, dayPrinted, printed, index, notExpiry} | {ambiguous, printed, index, notExpiry}].
 * `notExpiry` marks one captioned as something else (made, compounded, revised). Numbers that are part of a
 * longer code are left out: the "2012-03" in "NDC 0409-2012-03" is not March 2012.
 */
function datesIn(text, order = null) {
  const out = [];
  let skipTo = 0;
  for (const m of text.matchAll(DATE_START)) {
    if (m.index < skipTo) continue;
    const d = parseDate(text.slice(m.index, m.index + 24), order);
    if (!d) continue;
    skipTo = m.index + d.printed.length;
    // Joined to more digits by a hyphen, slash or point: a product code, a phone number, a longer date.
    if (/\d[-/.]$/.test(text.slice(Math.max(0, m.index - 2), m.index)) || /^[-/.]\d/.test(text.slice(skipTo, skipTo + 2))) continue;
    // Two numbers with a space or a point between them are more often a strength or a volume ("2.50", "10 2027").
    if (/^\d{1,2}[. ]\d+$/.test(d.printed) || /^\d{4} \d/.test(d.printed)) continue;
    out.push({ ...d, index: m.index, notExpiry: NOT_EXPIRY.test(text.slice(Math.max(0, m.index - 28), m.index)) });
  }
  return out;
}

/**
 * Every date in the text that is not labelled as a manufacturing date: [{expiry, dayPrinted, printed}].
 * Used for labels that print the expiry with no "EXP" beside it.
 */
export function bareDates(text, order = null) {
  return datesIn(String(text ?? ''), order)
    .filter((d) => !d.ambiguous && !d.notExpiry)
    .map(({ index, notExpiry, ...d }) => d);
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const inWords = (expiry, withDay = false) => `${withDay ? `${Number(expiry.slice(8))} ` : ''}${MONTH_NAMES[Number(expiry.slice(5, 7)) - 1]} ${expiry.slice(0, 4)}`;

/** How far from today an expiry date can be and still be believed: years back, years ahead. */
export const EXPIRY_WINDOW = { back: 3, ahead: 6 };

/**
 * 'past' or 'future' when the date is too far from `today` to be an expiry date on a shelf, otherwise null.
 * A misread year ("2021" for "2027", "2077" for "2027") lands here far more often than a real package does.
 */
export function implausible(expiry, today = new Date()) {
  const t = new Date(today);
  const at = (years) => `${t.getFullYear() + years}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  if (expiry < at(-EXPIRY_WINDOW.back)) return 'past';
  if (expiry > at(EXPIRY_WINDOW.ahead)) return 'future';
  return null;
}

/**
 * A lot at the start of `rest`: letters and digits with at least one digit, and not the start of a date.
 * Not two characters ("13" is more often a clipped "313" than a lot), and not twelve or more digits with no
 * letter, which is a barcode number (a slash misread as 1 turned "2856920/4245Z" into "2856920142452").
 */
function lotAt(rest, min = 3) {
  const v = rest.match(/^[A-Za-z0-9][A-Za-z0-9-]{1,19}/)?.[0].replace(/-+$/, '');
  if (!v || v.length < min || !/\d/.test(v) || /^\d{12,}$/.test(v) || /^(EXP|USE|BEST|BUD)/i.test(v) || parseDate(rest)) return null;
  return v.toUpperCase();
}

const ALONE = /^[^A-Za-z0-9]*$/;
// A line holding one code and nothing else, as recognised: capitals and digits, with a digit.
const CODE_LINE = /^[^A-Za-z0-9]*([A-Z0-9][A-Z0-9-]{3,11})[^A-Za-z0-9]*$/;
// A line holding only a year-first date: 2026/08, 2028-08, 2028-DEC, 2026/08/31.
const YEAR_FIRST_LINE = new RegExp(`^[^A-Za-z0-9]*(20\\d{2}[-/](?:\\d{2}|${MON_ALT})(?:[-/]\\d{2})?)[^A-Za-z0-9]*$`, 'i');

/**
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note}. Values that were not found are null.
 * `expiry_uncaptioned: true` is added when the date shown came from print with no "EXP" in front of it.
 * Options: `order` for numeric dates and `bareDate` to accept a lone date with no "EXP" beside it, both
 * from what has been learned about a manufacturer; `today` (default now) for judging whether a date is
 * believable as an expiry date.
 *
 * A date with "EXP" (or USE BY, BUD, ...) in front of it is taken as it stands. Two weaker layouts are read
 * too, but only for a date that is still in the future, because a date of manufacture never is:
 *   - the date printed on the line above a lone "EXP" (value above caption, as on infusion bags);
 *   - a year-first date alone on its line when it is the only date anywhere on the label (2026/08 under a
 *     bare lot, as on US injectables). The code alone on the line above it is then offered as the lot.
 */
export function findLotExpiry(text, { order = null, bareDate = false, today = new Date() } = {}) {
  const src = String(text ?? '').replace(/[|]/g, 'I').replace(/[“”"'‘’`]/g, '');
  const out = { lot: null, expiry: null, expiry_as_printed: null, day_was_printed: false, note: null };
  const notes = [];
  const after = (w) => src.slice(w.index + w[0].length, w.index + w[0].length + 24);
  // The line a position is on, and the lines of the text with where each starts.
  const lineStart = (i) => src.lastIndexOf('\n', i - 1) + 1;
  const lineEnd = (i) => { const e = src.indexOf('\n', i); return e === -1 ? src.length : e; };
  const lines = [];
  for (let i = 0; i <= src.length; i = lineEnd(i) + 1) if (src.slice(i, lineEnd(i)).trim()) lines.push({ at: i, text: src.slice(i, lineEnd(i)).trim() });
  const lineNo = (i) => { let n = -1; while (n + 1 < lines.length && lines[n + 1].at <= i) n++; return n; };
  const t = new Date(today);
  const todayIso = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  // Takes a date as the expiry unless it is too far from today to be one.
  const take = (d, printed = d.printed) => {
    out.expiry_as_printed = printed;
    const off = implausible(d.expiry, today);
    if (off) return notes.push(`The date ${printed} was read as ${inWords(d.expiry)}, which is too far in the ${off} to be an expiry date. Check the package.`);
    Object.assign(out, { expiry: d.expiry, day_was_printed: d.dayPrinted });
    if (d.byOrder) notes.push(`Read ${d.printed} as ${order === 'MDY' ? 'month/day' : 'day/month'}, as learned for this manufacturer.`);
    if (d.separator) notes.push(`The mark between month and year in ${d.printed} was unclear; it was read as ${inWords(d.expiry)}.`);
    else if (d.repaired) notes.push(`Some characters in the date ${d.printed} look alike (0/O, 1/I); it was read as ${inWords(d.expiry, d.dayPrinted)}.`);
  };

  // GS1 text printed beside a barcode: (17)YYMMDD and (10)LOT.
  let m = src.match(/[([{]17[)\]}]\s*(\d{2})(\d{2})(\d{2})(?!\d)/);
  if (m) {
    const d = Number(m[3]);
    const r = iso(2000 + Number(m[1]), Number(m[2]), d === 0 ? null : d);
    if (r) take(r, m[0].replace(/\s/g, ''));
  }
  // "(10)" also turns up in ordinary print ("Take (10) 5mg tablets"), so it counts as the GS1 lot only when
  // another GS1 field, (01), (17) or (21), is printed with it.
  if (/[([{](?:01|17|21)[)\]}]\s*\d/.test(src)) {
    m = src.match(/[([{]10[)\]}]\s*([A-Za-z0-9-]{2,20})/);
    if (m) out.lot = m[1].toUpperCase();
  }

  // Dates with no "EXP" in front of them, believed only while still in the future.
  const weak = [];
  if (!out.expiry_as_printed) {
    // Every date that has "EXP" in front of it. Two that disagree mean two packages, or a misread.
    const dated = [];
    for (const w of src.matchAll(EXP_WORD)) {
      const d = parseDate(after(w), order, { loose: true });
      const li = lineNo(w.index);
      if (d) {
        // "MFG" alone on the line above, and the date on the line below: captions in one column and values in
        // another. The first date under them belongs to MFG, not to EXP.
        if (/\n/.test(w[0]) && li > 0 && NOT_EXPIRY.test(lines[li - 1].text)) continue;
        dated.push(d);
        continue;
      }
      // "EXP" alone on its line with nothing readable after it: the value may be printed above the caption.
      const end = w.index + w[0].length;
      const alone = ALONE.test(src.slice(lineStart(w.index), w.index)) && (/\n/.test(w[0]) || ALONE.test(src.slice(end, lineEnd(end))));
      if (!alone || li < 1) continue;
      const above = lines[li - 1].text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
      const up = parseDate(above, order);
      if (!up || up.printed.length !== above.length) continue;
      if (li > 1 && NOT_EXPIRY.test(lines[li - 2].text)) continue;
      weak.push({ ...up, why: 'above' });
    }
    for (const w of src.matchAll(LOT_EXP_HEAD)) {
      const lot = lotAt(after(w), 3);
      const d = lot && parseDate(after(w).slice(lot.length).replace(/^[\s,;/-]+/, ''), order, { loose: true });
      if (d) dated.push(d), (out.lot ??= lot);
    }
    for (const w of src.matchAll(EXP_LOT_HEAD)) {
      const d = parseDate(after(w), order, { loose: true });
      const lot = d && lotAt(after(w).slice(d.printed.length).replace(/^[\s,;/-]+/, ''), 3);
      if (lot) dated.push(d), (out.lot ??= lot);
    }
    const firm = dated.filter((d) => !d.ambiguous);
    if (new Set(firm.map((d) => d.expiry)).size > 1) {
      out.expiry_as_printed = firm[0].printed;
      notes.push(`Two different expiry dates were read (${[...new Set(firm.map((d) => d.printed))].join(' and ')}). Point the camera at one package.`);
    } else if (firm.length) take(firm[0]);
    else if (dated.length) {
      out.expiry_as_printed = dated[0].printed;
      notes.push(`The date ${dated[0].printed} could be month first or day first.`);
    }
  }

  // No caption at all: a year-first date alone on its line, when the label has no other date of any kind.
  let bareLine = -1;
  if (!out.expiry_as_printed) {
    const all = datesIn(src, order);
    if (new Set(all.map((d) => d.expiry ?? `?${d.printed}`)).size === 1 && !all[0].ambiguous && !all[0].notExpiry) {
      const li = lineNo(all[0].index);
      const y = lines[li].text.match(YEAR_FIRST_LINE);
      if (y && y[1].toUpperCase() === all[0].printed) {
        bareLine = li;
        const { index, notExpiry, ...d } = all[0];
        weak.push({ ...d, why: 'bare' });
      }
    }
  }
  let weakNote = -1; // where the note about an uncaptioned date that was not believed sits in `notes`
  if (!out.expiry_as_printed && weak.length) {
    const d = weak[0];
    out.expiry_uncaptioned = true;
    if (new Set(weak.map((x) => x.expiry ?? `?${x.printed}`)).size > 1 || d.ambiguous) {
      // Nothing settles it: say what was seen and leave the date blank.
      out.expiry_as_printed = d.printed;
      weakNote = notes.push(d.ambiguous ? `The date ${d.printed} could be month first or day first.` : `More than one date was read with no “EXP” beside it. Check the package.`) - 1;
    } else if (d.expiry < todayIso) {
      out.expiry_as_printed = d.printed;
      weakNote = notes.push(`The date ${d.printed} has no “EXP” beside it and is in the past, so it may be when the product was made. Check the package.`) - 1;
    } else {
      take(d);
      if (out.expiry) notes.push(d.why === 'above' ? `The date ${d.printed} is printed above “EXP”, not after it. Check it against the package.` : `The date ${d.printed} has no “EXP” beside it; it is the only date on the label. Check it against the package.`);
    }
  }
  // Learned for this manufacturer: the expiry is printed bare. Then the only date on the label is taken, in
  // any format, and expired stock too.
  if (!out.expiry && (!out.expiry_as_printed || weakNote !== -1) && bareDate) {
    const found = bareDates(src, order);
    const distinct = [...new Set(found.map((d) => d.expiry))];
    if (distinct.length === 1) {
      if (weakNote !== -1) notes.splice(weakNote, 1);
      take(found[0]);
      if (out.expiry) notes.push('This manufacturer prints the expiry without “EXP”; the only date on the label was used.');
    }
  }
  if (!out.lot) {
    for (const w of src.matchAll(LOT_WORD)) {
      const rest = src.slice(w.index + w[0].length);
      const v = lotAt(rest.slice(0, 24));
      if (!v) continue;
      if (/\n/.test(w[0])) {
        // The value is on the line below the word. It must be alone there ("LOT / 9995 and for intramus" is
        // a line of the leaflet text), or followed by the expiry.
        const tail = rest.slice(v.length, lineEnd(w.index + w[0].length) - (w.index + w[0].length));
        if (WEAK_LOT_WORD.test(w[0]) || !(ALONE.test(tail) || /^[^A-Za-z0-9]*(?:EXP|USE|BEST|BUD)/i.test(tail) || parseDate(tail.replace(/^[^A-Za-z0-9]+/, '')))) continue;
      }
      out.lot = v;
      break;
    }
  }
  if (!out.lot && bareLine > 0) {
    // Two bare lines, lot then date. The lot is the code alone on the line above the date; recognition
    // sometimes puts a line or two of other print between them, which is allowed only when it has no digits.
    for (let i = bareLine - 1; i >= Math.max(0, bareLine - 3); i--) {
      const c = lines[i].text.match(CODE_LINE)?.[1];
      if (c && /\d/.test(c) && !/^\d{12,}$/.test(c) && !parseDate(c)) {
        out.lot = c;
        notes.push('No “LOT” was found; the code on the line above the date was used. Check it against the package.');
        break;
      }
      if (/\d/.test(lines[i].text)) break;
    }
  }
  if (out.lot && /[O0I1S5B8Z2]/.test(out.lot)) notes.push('Check look-alike characters in the lot (0/O, 1/I, 5/S, 8/B).');
  out.note = notes.join(' ') || null;
  return out;
}

// --- Agreeing across camera frames -------------------------------------------------------------------
// One frame of video can be misread. A value is accepted only when enough frames agree on it and it is
// clearly ahead of anything else that was read.

/** An empty count of what the frames have read for one field. */
export const newVotes = () => new Map();

/**
 * Counts one frame's reading. `weight` is below 1 for a reading the recogniser was unsure of. Readings
 * with the same `key` are counted together (a lot read as "B0158" and as "BO158" is one lot).
 */
export function castVote(votes, value, { weight = 1, key = value } = {}) {
  if (!value) return votes;
  const g = votes.get(key) ?? { score: 0, spellings: new Map(), last: null };
  g.score += weight;
  g.spellings.set(value, (g.spellings.get(value) ?? 0) + weight);
  g.last = value;
  votes.set(key, g);
  return votes;
}

/**
 * The value the frames agree on, or null while it is not settled. It needs a score of `need`, and to be
 * `lead` ahead of the next most common reading: two clean frames when nothing disagrees, more when
 * something does.
 */
export function winner(votes, { need = 2, lead = 2 } = {}) {
  const groups = [...votes.values()].sort((a, b) => b.score - a.score);
  const top = groups[0];
  if (!top || top.score < need - 1e-9 || top.score - (groups[1]?.score ?? 0) < lead - 1e-9) return null;
  const best = Math.max(...top.spellings.values());
  const tied = [...top.spellings].filter(([, n]) => n >= best - 1e-9).map(([v]) => v);
  return tied.includes(top.last) ? top.last : tied[0];
}
