// Finds where a piece of text sits in a picture, from the word positions text recognition reports.
// Used to draw a highlight over the lot and the expiry while the camera is pointed at a label.

const fold = (s) => String(s).toUpperCase().replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');
const strip = (s) => String(s).replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');

const union = (words) => ({
  x0: Math.min(...words.map((w) => w.x0)),
  y0: Math.min(...words.map((w) => w.y0)),
  x1: Math.max(...words.map((w) => w.x1)),
  y1: Math.max(...words.map((w) => w.y1)),
});

/**
 * The box around `needle` in `lines` ([[{text, x0, y0, x1, y1}, ...], ...]), or null.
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
    const words = (l.words ?? []).filter((w) => w.text?.trim()).map((w) => ({ text: w.text, ...w.bbox }));
    if (words.length) out.push(words);
  }
  return out;
}
