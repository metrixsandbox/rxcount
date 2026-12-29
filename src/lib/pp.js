// The label reader's recogniser: PP-OCR (PaddleOCR's small models), run with ONNX Runtime. A detector marks
// each line of print, whatever its angle; each line is cut out, straightened and read by itself. The text
// then goes through the lot and expiry rules in lotexpiry.js and labelprofile.js.
//
// It reads stamped, dotted and widely spaced print that Tesseract cannot. Nothing here touches the page: it
// runs in a worker (pp.worker.js), which ocr2.js talks to. The model files are served from ocr/pp/.

import { readWithProfile } from './labelprofile.js';

const DET_SIDE = 960; // the picture is shown to the detector with its longer side this long, unless told otherwise
const LINE_H = 48; // the height the recogniser reads a line at
const INK = 0.3, KEEP = 0.5; // detector: a pixel counts as print above INK; a line is kept above KEEP on average
const SURE = 0.85; // a line read with at least this confidence is "sure"

let loading = null;
/** Loads the runtime (built into the app's own files) and the two models from `base` (the address of ocr/pp/). */
export function load(base) {
  return (loading ??= (async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.numThreads = 1;
    const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const [det, rec, dict] = await Promise.all([
      ort.InferenceSession.create(`${base}det.onnx`, opts),
      ort.InferenceSession.create(`${base}rec.onnx`, opts),
      fetch(`${base}dict.txt`).then((r) => (r.ok ? r.text() : Promise.reject(new Error('no character list')))),
    ]);
    return { ort, det, rec, chars: charsOf(dict) };
  })().catch((e) => {
    loading = null; // a failed load can be tried again
    throw e;
  }));
}

/** The recogniser's characters, in its order: nothing first (its "no character"), a space last. */
export function charsOf(dict) {
  const chars = dict.split(/\r?\n/);
  if (chars.at(-1) === '') chars.pop();
  return ['', ...chars, ' '];
}

/** A smaller copy, each pixel the average of those it covers. */
export function shrink(pic, width, height) {
  const data = new Uint8Array(width * height);
  const kx = pic.width / width, ky = pic.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(pic.height, Math.floor((y + 1) * ky)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.min(pic.width, Math.floor((x + 1) * kx)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0, i = yy * pic.width + x0; xx < x1; xx++, i++) sum += pic.data[i];
      data[y * width + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { data, width, height };
}

/**
 * Finds the lines of print. Returns boxes that may be at any angle, in pixels of `pic`:
 * {cx, cy, w, h, angle, score}, `w` along the line, `angle` that of the line in radians (-90 to 90 degrees).
 */
async function findLines({ ort, det }, pic, side = DET_SIDE) {
  const k = side / Math.max(pic.width, pic.height);
  const W = Math.max(32, Math.round((pic.width * k) / 32) * 32), H = Math.max(32, Math.round((pic.height * k) / 32) * 32);
  const small = pic.width === W && pic.height === H ? pic : shrink(pic, W, H);
  const x = new Float32Array(3 * W * H);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let c = 0; c < 3; c++) for (let i = 0, o = c * W * H; i < W * H; i++) x[o + i] = (small.data[i] / 255 - mean[c]) / std[c];
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, H, W]) });
  return joinUp(boxesOf(out[det.outputNames[0]].data, W, H, pic.width / W, pic.height / H));
}

/**
 * Turns the detector's map (how likely each pixel is to be print, `W` by `H`) into a box for each group of
 * joined-up print pixels. `kx` and `ky` scale the boxes back up to the picture.
 */
export function boxesOf(p, W, H, kx = 1, ky = kx) {
  const label = new Uint8Array(W * H);
  const lines = [];
  const stack = [];
  for (let start = 0; start < W * H; start++) {
    if (p[start] < INK || label[start]) continue;
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sp = 0;
    const members = [];
    stack.push(start);
    label[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      const px = i % W, py = (i - px) / W;
      members.push(i);
      n++, (sx += px), (sy += py), (sxx += px * px), (syy += py * py), (sxy += px * py), (sp += p[i]);
      for (const j of [px > 0 ? i - 1 : -1, px < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j >= 0 && j < W * H && !label[j] && p[j] >= INK) (label[j] = 1), stack.push(j);
      }
    }
    if (n < 12 || sp / n < KEEP) continue;
    const mx = sx / n, my = sy / n;
    const a = sxx / n - mx * mx, b = sxy / n - mx * my, c = syy / n - my * my;
    const angle = 0.5 * Math.atan2(2 * b, a - c); // the direction the group is longest in
    const ux = Math.cos(angle), uy = Math.sin(angle);
    let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
    for (const i of members) {
      const dx = (i % W) - mx, dy = Math.floor(i / W) - my;
      const along = dx * ux + dy * uy, across = -dx * uy + dy * ux;
      if (along < lo) lo = along;
      if (along > hi) hi = along;
      if (across < lo2) lo2 = across;
      if (across > hi2) hi2 = across;
    }
    let w = hi - lo + 1, h = hi2 - lo2 + 1;
    if (h < 3) continue;
    // The detector marks only the core of each line: grow the box back out to the whole of the print.
    const grow = (w * h * 1.6) / (2 * (w + h));
    const cx = mx + ((lo + hi) / 2) * ux - ((lo2 + hi2) / 2) * uy, cy = my + ((lo + hi) / 2) * uy + ((lo2 + hi2) / 2) * ux;
    w += 2 * grow;
    h += 2 * grow;
    const k = (kx + ky) / 2;
    lines.push({ cx: cx * kx, cy: cy * ky, w: w * k, h: h * k, angle, score: sp / n });
  }
  return lines;
}

/**
 * Joins boxes that are pieces of one line: widely spaced print comes back from the detector as a box for
 * each character or two. Pieces are joined when they sit end to end, level with each other, about the same
 * height and no more than a character's width apart.
 */
export function joinUp(lines) {
  lines = [...lines];
  const long = (l) => l.w >= 1.5 * l.h;
  for (let again = true; again; ) {
    again = false;
    outer: for (let i = 0; i < lines.length; i++) {
      for (let j = 0; j < lines.length; j++) {
        const a = lines[i], b = lines[j];
        if (i === j || !long(a)) continue; // `a` gives the direction; a round piece has none of its own
        const turn = Math.abs(Math.atan(Math.tan(a.angle - b.angle)));
        const bw = long(b) ? b.w : Math.max(b.w, b.h), bh = long(b) ? b.h : Math.max(b.w, b.h);
        if (long(b) && turn > 0.17) continue;
        const tall = Math.max(a.h, bh);
        if (Math.min(a.h, bh) < 0.6 * tall) continue;
        const ux = Math.cos(a.angle), uy = Math.sin(a.angle);
        const dx = b.cx - a.cx, dy = b.cy - a.cy;
        const along = dx * ux + dy * uy, across = -dx * uy + dy * ux;
        if (Math.abs(across) > 0.35 * tall || Math.abs(along) - (a.w + bw) / 2 > 0.9 * tall) continue;
        const lo = Math.min(-a.w / 2, along - bw / 2), hi = Math.max(a.w / 2, along + bw / 2);
        const lo2 = Math.min(-a.h / 2, across - bh / 2), hi2 = Math.max(a.h / 2, across + bh / 2);
        const mid = (lo + hi) / 2, mid2 = (lo2 + hi2) / 2;
        lines[i] = { cx: a.cx + mid * ux - mid2 * uy, cy: a.cy + mid * uy + mid2 * ux, w: hi - lo, h: hi2 - lo2, angle: a.angle, score: Math.min(a.score, b.score) };
        lines.splice(j, 1);
        again = true;
        break outer;
      }
    }
  }
  return lines;
}

/**
 * Cuts a line out of the picture, straightened, LINE_H high. `pics` is the picture and its smaller copies
 * (made here when first wanted); `flip` turns the line the other way up.
 */
export function cutLine(pics, line, flip) {
  // Large print is taken from a smaller copy of the picture, so that it is averaged down, not picked at.
  const level = Math.max(1, Math.min(pics.length, Math.floor(line.h / LINE_H / 1.25)));
  const pic = (pics[level - 1] ??= level === 1 ? pics[0] : shrink(pics[0], Math.floor(pics[0].width / level), Math.floor(pics[0].height / level)));
  const f = pic.width / pics[0].width;
  line = { ...line, cx: line.cx * f, cy: line.cy * f, w: line.w * f, h: line.h * f };
  // A little room is left at each end: the recogniser drops a character that touches the edge.
  line = { ...line, w: line.w + 0.8 * line.h };
  const scale = LINE_H / line.h;
  const width = Math.max(16, Math.min(1600, Math.round(line.w * scale)));
  const data = new Float32Array(width * LINE_H);
  const dir = flip ? -1 : 1;
  const ux = Math.cos(line.angle) * dir, uy = Math.sin(line.angle) * dir;
  const { data: src, width: W, height: H } = pic;
  for (let y = 0; y < LINE_H; y++) {
    const v = ((y + 0.5) / LINE_H - 0.5) * line.h;
    for (let x = 0; x < width; x++) {
      const u = ((x + 0.5) / width - 0.5) * line.w;
      const sx = line.cx + u * ux - v * uy, sy = line.cy + u * uy + v * ux;
      const fx = Math.floor(sx), fy = Math.floor(sy);
      if (fx < 0 || fy < 0 || fx >= W - 1 || fy >= H - 1) {
        data[y * width + x] = 0;
        continue;
      }
      const tx = sx - fx, ty = sy - fy, i = fy * W + fx;
      const g = (src[i] * (1 - tx) + src[i + 1] * tx) * (1 - ty) + (src[i + W] * (1 - tx) + src[i + W + 1] * tx) * ty;
      data[y * width + x] = (g / 255 - 0.5) / 0.5;
    }
  }
  return { data, width };
}

/** Reads one straightened line. Returns {text, conf}: conf is the average certainty of its characters. */
async function readLine({ ort, rec, chars }, cut) {
  const W = Math.max(cut.width, 320); // short lines are padded, as the recogniser was trained
  const x = new Float32Array(3 * LINE_H * W);
  for (let c = 0; c < 3; c++) for (let y = 0; y < LINE_H; y++) x.set(cut.data.subarray(y * cut.width, (y + 1) * cut.width), c * LINE_H * W + y * W);
  const out = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, LINE_H, W]) });
  const o = out[rec.outputNames[0]];
  return spell(o.data, o.dims[1], o.dims[2], chars);
}

/**
 * The text in the recogniser's answer: for each of `T` steps along the line, how likely each of `C`
 * characters is. The likeliest at each step is taken; repeats and "no character" are dropped.
 */
export function spell(data, T, C, chars) {
  let text = '', last = 0, sum = 0, n = 0;
  const marks = []; // for each character of the text: {p, next, pNext}, its certainty and the runner-up's
  for (let t = 0; t < T; t++) {
    let best = 0, bv = -1, second = 0, sv = -1;
    for (let c = 0, i = t * C; c < C; c++, i++) {
      const v = data[i];
      if (v > bv) (second = best), (sv = bv), (best = c), (bv = v);
      else if (v > sv) (second = c), (sv = v);
    }
    if (best !== 0 && best !== last) {
      const ch = chars[best] ?? '';
      text += ch;
      for (let k = 0; k < ch.length; k++) marks.push({ p: bv, next: chars[second] ?? '', pNext: sv });
      (sum += bv), n++;
    }
    last = best;
  }
  // Spaces at the ends are dropped, and their marks with them.
  const lead = text.length - text.trimStart().length;
  const trimmed = text.trim();
  return { text: trimmed, conf: n ? sum / n : 0, marks: marks.slice(lead, lead + trimmed.length) };
}

/** Puts lines that read the same way into rows, top to bottom and left to right. `way` is their way up. */
export function layOut(lines, way) {
  // Positions in the frame in which this print is upright.
  const c = Math.cos(-way), s = Math.sin(-way);
  const at = lines.map((l) => ({ ...l, x: l.cx * c - l.cy * s, y: l.cx * s + l.cy * c })).sort((a, b) => a.y - b.y);
  const rows = [];
  for (const l of at) {
    const row = rows.at(-1);
    if (row && Math.abs(l.y - row.y) < 0.6 * Math.min(l.h, row.h)) row.lines.push(l), (row.y = (row.y * (row.lines.length - 1) + l.y) / row.lines.length);
    else rows.push({ y: l.y, h: l.h, lines: [l] });
  }
  for (const r of rows) r.lines.sort((a, b) => a.x - b.x);
  return rows;
}

// How much a reading of a line is to be believed when choosing which way up it is: its certainty, and more
// for the words labels carry, which upside-down print never spells.
const WORDS = /\b(LOT|EXP|BATCH|NDC|GTIN|USP|ONLY|INJECTION|TABLETS?|STORE|EACH|USE|MG|ML)\b/i;
const worth = (r) => (r.text ? r.conf + (WORDS.test(r.text) ? 0.5 : 0) : 0);

/**
 * Tidies the recogniser's text before the lot and expiry rules see it: a label word run into its value is
 * set apart, and the usual misreadings of LOT and EXP at the start of a line are put right.
 */
export function tidy(text) {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*(?:[1Il][O0]T|L[O0]1|L0T|[O0]T)(?=[\s.:]|$)/i, 'LOT')
        .replace(/^\s*(?:[EF]XP|EXF|XP)(?=[\s.:]|$)/i, 'EXP')
        .replace(/\b(LOT|EXP)(?=[A-Z0-9]{4})/, '$1 ')
        .replace(/^(EXP\b.*?\b20\d\d)[71l|](0[1-9]|1[0-2])\b/, '$1/$2'),
    )
    .join('\n');
}

// Characters the recogniser takes for one another, a digit and a letter each time.
const ALIKE = ['0O', '0D', '0Q', '1I', '1L', '1J', '5S', '8B', '6G', '2Z', '7T', '4A'];
const alike = (a, b) => ALIKE.includes(a + b) || ALIKE.includes(b + a);
const kind = (c) => (/\d/.test(c) ? 'digit' : /[A-Z]/i.test(c) ? 'letter' : null);
const DOUBT = 0.1; // a runner-up at least this likely is a real alternative
const CERTAIN = 0.9; // a lot is "sure" only when every character was read at least this surely

/**
 * Settles look-alike characters in a lot, using how sure the recogniser was of each. `marks` gives, for each
 * character, {p, next, pNext}: its certainty, and the runner-up with its certainty (see spell).
 *
 * Where the runner-up is a real alternative and the two are a digit and a letter that look alike, the
 * characters on either side decide: a doubtful "O" between digits is a zero, a doubtful "6" before letters
 * at the start of a lot is a G. Where the neighbours do not settle it, the character is left as read.
 * Returns {lot, doubts}: doubts lists what is still open, as {at, read, or}, for a person to check.
 */
export function settleLookalikes(lot, marks) {
  const chars = [...lot];
  const doubts = [];
  chars.forEach((c, i) => {
    const m = marks[i];
    const other = (m?.next ?? '').toUpperCase();
    if (!m) return;
    const differs = other.trim() && other !== c.toUpperCase();
    const swap = differs && m.pNext >= DOUBT && alike(c.toUpperCase(), other);
    if (swap) {
      const beside = [lot[i - 1], lot[i + 1]].map((n) => n && kind(n)).filter(Boolean);
      if (beside.length && beside.every((k) => k === kind(other))) return void (chars[i] = other);
    }
    if (swap || m.p < CERTAIN) doubts.push({ at: i, read: c, or: differs && m.pNext >= DOUBT / 2 ? other : null });
  });
  return { lot: chars.join(''), doubts };
}

const nth = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
/** What to tell the person about characters of the lot that are still in doubt, or null. */
export function doubtNote(doubts) {
  if (!doubts.length) return null;
  const parts = doubts.slice(0, 3).map((d) => `the ${nth(d.at + 1)} character, read as ${d.read}${d.or ? `, may be ${d.or}` : ', is unclear'}`);
  return `Check the lot: ${parts.join('; ')}.`;
}

const NOTHING = { lot: null, expiry: null, expiry_as_printed: null, day_was_printed: false, note: null, learned: false, confidence: 'low', text: '' };
const quarter = (a) => ((Math.round(a / (Math.PI / 2)) % 4) + 4) % 4; // a way up, to the nearest quarter turn

/**
 * Reads lot and expiry from a grey picture {data, width, height}, with the models from `base`. Returns
 * {lot, expiry, expiry_as_printed, day_was_printed, note, learned, confidence, text, where, sure}, as the
 * Tesseract reader does, and `way`: which way up the print was (0 to 3 quarter turns), or null.
 * `max` is the most lines to read, nearest the middle of the picture first. `side` is the size the picture
 * is searched for print at: smaller is quicker and misses small print. `way` is the way up to take the
 * print to be, when the last picture of the same label showed it: each line is then read once, not twice.
 */
export async function readPicture(pic, profile, { base, max = 60, side = DET_SIDE, way: hint = null } = {}) {
  const pics = [pic, null, null, null, null, null]; // smaller copies, made when first wanted
  const m = await load(base);
  const t0 = performance.now();
  const found = await findLines(m, pic, side);
  const t1 = performance.now();
  const mid = { x: pic.width / 2, y: pic.height / 2 };
  found.sort((a, b) => Math.hypot(a.cx - mid.x, a.cy - mid.y) - Math.hypot(b.cx - mid.x, b.cy - mid.y));

  // Each line is read both ways up until it is clear which way up the print is; after that, that way only.
  const lines = [];
  const tally = new Map(); // way up -> how strongly lines have voted for it
  let settled = hint;
  for (const line of found.slice(0, max)) {
    if (line.w < line.h * 1.2) continue; // a single character or a speck: nothing to go on
    const ways = [line.angle, line.angle + Math.PI];
    const known = settled !== null ? ways.find((a) => quarter(a) === settled) : undefined;
    const reads = [];
    for (const way of known !== undefined ? [known] : ways) reads.push({ ...line, ...(await readLine(m, cutLine(pics, line, way !== line.angle))), way });
    reads.sort((a, b) => worth(b) - worth(a));
    const best = { ...reads[0], other: reads[1] ?? null };
    lines.push(best);
    if (settled === null && best.other && best.text.length >= 3) {
      const q = quarter(best.way);
      tally.set(q, (tally.get(q) ?? 0) + (worth(best) - worth(best.other)) * Math.min(best.text.length, 10));
      const [top, second] = [...tally.entries()].sort((a, b) => b[1] - a[1]);
      if (top[1] >= 6 && top[1] > 3 * (second?.[1] ?? 0)) settled = top[0];
    }
  }
  const t2 = performance.now();
  // Lines read before the way up was clear, and taken the other way, are turned to agree with the rest.
  const way = settled ?? [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (way !== null && l.other && quarter(l.way) !== way && quarter(l.other.way) === way) lines[i] = { ...l.other, other: null };
  }
  for (let i = lines.length - 1; i >= 0; i--) if (!lines[i].text || lines[i].conf < 0.5) lines.splice(i, 1);

  // The text of each way up is read by itself, the way with the most print first; a value missing from one
  // may come from another (a lot printed upright and an expiry running down the edge).
  const groups = new Map();
  for (const l of lines) {
    const q = quarter(l.way);
    if (!groups.has(q)) groups.set(q, []);
    groups.get(q).push(l);
  }
  const weight = (g) => g.reduce((n, l) => n + l.text.length * l.conf, 0);
  const out = { ...NOTHING, where: { lot: null, expiry: null }, sure: { lot: false, expiry: false } };
  const texts = [];
  for (const [q, group] of [...groups.entries()].sort((a, b) => weight(b[1]) - weight(a[1]))) {
    const rows = layOut(group, (q * Math.PI) / 2);
    const text = tidy(rows.map((r) => r.lines.map((l) => l.text).join(' ')).join('\n'));
    texts.push(text);
    const read = readWithProfile(text, profile);
    const lineOf = (needle) => needle && group.find((l) => l.text.replace(/\s/g, '').includes(String(needle).replace(/\s/g, '')));
    const frac = (l) => {
      if (!l) return null;
      const dx = (Math.abs(Math.cos(l.angle)) * l.w + Math.abs(Math.sin(l.angle)) * l.h) / 2, dy = (Math.abs(Math.sin(l.angle)) * l.w + Math.abs(Math.cos(l.angle)) * l.h) / 2;
      return { x: (l.cx - dx) / pic.width, y: (l.cy - dy) / pic.height, w: (2 * dx) / pic.width, h: (2 * dy) / pic.height };
    };
    if (!out.lot && read.lot) {
      const l = lineOf(read.lot);
      // Look-alike characters are settled from how sure the recogniser was of each, unless what has been
      // learned about the manufacturer has already put the lot into its usual shape.
      const at = l && !read.learned ? l.text.indexOf(read.lot) : -1;
      const settled = at >= 0 ? settleLookalikes(read.lot, l.marks.slice(at, at + read.lot.length)) : { lot: read.lot, doubts: [] };
      const doubt = doubtNote(settled.doubts);
      // The general reminder about look-alikes gives way to one that names the characters.
      const said = doubt ? (read.note ?? '').split(/(?<=[.!?])\s+/).filter((n) => n && !n.startsWith('Check look-alike')).join(' ') : read.note;
      Object.assign(out, { lot: settled.lot, note: [said, doubt].filter(Boolean).join(' ') || out.note, learned: out.learned || !!read.learned });
      out.where.lot = frac(l);
      out.sure.lot = (l?.conf ?? 0) >= SURE && !settled.doubts.length;
    }
    if (!out.expiry && read.expiry) {
      const l = lineOf(read.expiry_as_printed);
      Object.assign(out, { expiry: read.expiry, expiry_as_printed: read.expiry_as_printed, day_was_printed: read.day_was_printed, note: out.note ?? read.note });
      out.where.expiry = frac(l);
      out.sure.expiry = (l?.conf ?? 0) >= SURE;
    } else if (!out.expiry_as_printed && read.expiry_as_printed) out.expiry_as_printed = read.expiry_as_printed;
  }
  out.text = texts.join('\n\n');
  const avg = lines.length ? lines.reduce((n, l) => n + l.conf, 0) / lines.length : 0;
  out.confidence = avg >= 0.9 ? 'high' : avg >= 0.75 ? 'medium' : 'low';
  out.way = out.lot || out.expiry ? way : null;
  out.took = { find: Math.round(t1 - t0), read: Math.round(t2 - t1), lines: found.length };
  return out;
}
