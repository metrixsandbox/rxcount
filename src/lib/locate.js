// Finds where a piece of text sits in a picture, from the word positions text recognition reports.
// Used to draw a highlight over the lot and the expiry while the camera is pointed at a label.

const fold = (s) => String(s).toUpperCase().replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');
const strip = (s) => String(s).replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');

const union = (words) => {
  const box = {
    x0: Math.min(...words.map((w) => w.x0)),
    y0: Math.min(...words.map((w) => w.y0)),
    x1: Math.max(...words.map((w) => w.x1)),
    y1: Math.max(...words.map((w) => w.y1)),
  };
  // How sure the recogniser was of the least certain word in the box (0-100), when it said.
  const conf = words.map((w) => w.conf).filter((c) => typeof c === 'number');
  if (conf.length) box.conf = Math.min(...conf);
  return box;
};

/**
 * The box around `needle` in `lines` ([[{text, x0, y0, x1, y1}, ...], ...]), or null. When the words carry
 * `conf`, the box carries the lowest of them.
 * The needle may span several words on one line ("15 JUN 2028"). With `lookalikes`, 0/O, 1/I, 5/S and 8/B
 * count as the same character, because the lot shown to the person may have been corrected after reading.
 */
export function locate(lines, needle, { lookalikes = false } = {}) {
  const norm = (s) => (lookalikes ? fold(s) : String(s).toUpperCase());
  const want = norm(String(needle ?? '').replace(/\s+/g, ' ').trim());
  if (!want) return null;
  for (const line of lines ?? []) {
    // One word that is the needle once its punctuation is trimmed: the usual case for a lot.
    const exact = line.find((w) => norm(strip(w.text)) === want);
    if (exact) return union([exact]);
    // Otherwise look for it in the line as a whole, and box the words it touches.
    let text = '';
    const spans = line.map((w) => {
      const start = text.length + (text ? 1 : 0);
      text += (text ? ' ' : '') + w.text;
      return { w, start, end: start + w.text.length };
    });
    const at = norm(text).indexOf(want);
    if (at === -1) continue;
    const hit = spans.filter((s) => s.end > at && s.start < at + want.length).map((s) => s.w);
    if (hit.length) return union(hit);
  }
  return null;
}

/** Lines of words with boxes, from the nested page structure Tesseract returns. */
export function linesOf(blocks) {
  const out = [];
  for (const b of blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) {
    const words = (l.words ?? []).filter((w) => w.text?.trim()).map((w) => ({ text: w.text, ...w.bbox, ...(typeof w.confidence === 'number' ? { conf: w.confidence } : {}) }));
    if (words.length) out.push(words);
  }
  return out;
}

/**
 * The same words regrouped into the rows a person sees: words at the same height are one row, left to
 * right, however the recogniser split them up. Text recognition of scattered print often reports "LOT" and
 * the number beside it as separate pieces, in an order that is not reading order.
 * A word joins the row whose latest word it overlaps most in height, so a slightly tilted label still works.
 */
export function rowsOf(lines) {
  const words = (lines ?? []).flat().filter((w) => w.y1 > w.y0).sort((a, b) => a.x0 - b.x0);
  const rows = [];
  for (const w of words) {
    let best = null, bestShare = 0.5; // must overlap at least half of the shorter word's height
    for (const row of rows) {
      const last = row[row.length - 1];
      const share = (Math.min(w.y1, last.y1) - Math.max(w.y0, last.y0)) / Math.min(w.y1 - w.y0, last.y1 - last.y0);
      if (share > bestShare) (best = row), (bestShare = share);
    }
    if (best) best.push(w);
    else rows.push([w]);
  }
  const top = (row) => Math.min(...row.map((w) => w.y0));
  return rows.sort((a, b) => top(a) - top(b));
}

/** Rows of words as text: one row per line. */
export const textOfRows = (rows) => (rows ?? []).map((r) => r.map((w) => w.text).join(' ')).join('\n');

/**
 * True when a box touches the left or right edge of a picture `width` wide (within `margin`, a fraction
 * of the width). Text there is probably cut off: "JAN 27 2028" cut after "27" reads as January 2027.
 */
export function cutOff(box, width, margin = 0.012) {
  return !!box && (box.x0 <= width * margin || box.x1 >= width * (1 - margin));
}
