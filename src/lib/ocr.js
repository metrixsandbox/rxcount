// Text recognition on the phone (Tesseract compiled to WebAssembly). The picture never leaves the device.
// The engine and its English model are large (about 6 MB), so they are loaded the first time a label is read
// and kept for the rest of the session.

import { fileToCanvas } from './image.js';
import { readWithProfile } from './labelprofile.js';
import { linesOf, locate, rowsOf, textOfRows, cutOff } from './locate.js';
import { textRegions, cropPicture, shrinkPicture } from './regions.js';

// How Tesseract looks for print in the picture (its page segmentation modes). AUTO works out which parts
// are text and which are pattern or picture before reading, and reads print that runs up the side of a
// label as well; on the test photos it is twice as quick as SPARSE and gives fewer wrong lots. SPARSE reads
// anything that might be a character, wherever it is: slower, but it finds a few lone values AUTO passes over.
const AUTO = '3', SPARSE = '11';
// BLOCK takes the whole picture to be one block of print: for a patch that has already been cut out.
const BLOCK = '6';
// A big picture is read whole at this size (its longer side), and a patch enlarged or reduced to this.
const WHOLE = 1600, PATCH = 1000;

// Two engines on a phone with the cores and memory for it, so two camera frames are read side by side:
// a value needs two frames that agree, and this way they arrive together. Each engine is about 20 MB.
const hw = globalThis.navigator ?? {};
export const ENGINES = (hw.hardwareConcurrency ?? 2) >= 4 && (hw.deviceMemory ?? 4) >= 4 ? 2 : 1;

/** @type {{promise: Promise<any>, mode: string, queue: Promise<any>}[]} */
let engines = [];

function start() {
  const engine = { mode: AUTO, queue: Promise.resolve() };
  engine.promise = (async () => {
    const { createWorker } = await import('tesseract.js');
    const base = new URL('ocr/', document.baseURI).href;
    const w = await createWorker('eng', 1, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base, workerBlobURL: false });
    await w.setParameters({ tessedit_pageseg_mode: AUTO });
    engine.loaded = true;
    return w;
  })();
  engine.promise.catch(() => (engines = engines.filter((e) => e !== engine))); // a failed load can be tried again
  engines.push(engine);
  return engine;
}

/** The engine with the least waiting for it; a second one is started once the first has loaded. */
function engineFor() {
  if (!engines.length) {
    const first = start();
    first.promise.then(() => engines.includes(first) && engines.length < ENGINES && start(), () => {});
  }
  return engines.reduce((a, b) => ((b.waiting ?? 0) < (a.waiting ?? 0) ? b : a));
}

/** Runs `job(worker, engine)` on an engine, one job at a time per engine. */
function onEngine(job) {
  const engine = engineFor();
  engine.waiting = (engine.waiting ?? 0) + 1;
  const run = engine.queue.then(async () => job(await engine.promise, engine));
  engine.queue = run.catch(() => {}).then(() => engine.waiting--);
  return run;
}

/**
 * Takes a loaded engine nobody is using or waiting for, other than `mine`, to work alongside it. Returns
 * {w, engine, release}, or null when there is none to spare; call release() when done with it.
 */
async function spare(mine) {
  const engine = engines.find((e) => e !== mine && e.loaded && !e.waiting);
  if (!engine) return null;
  engine.waiting = (engine.waiting ?? 0) + 1;
  let release;
  const held = new Promise((done) => (release = done));
  const before = engine.queue;
  engine.queue = before.then(() => held).then(() => engine.waiting--);
  await before;
  return { w: await engine.promise, engine, release };
}

/** Runs `job` on one of a crew's engines, after whatever that engine was last given. */
function inTurn(hand, job) {
  const run = (hand.line ?? Promise.resolve()).then(job);
  hand.line = run.catch(() => {});
  return run;
}

/** Sets how an engine takes the page to be laid out, if it is not set that way already. */
async function layout({ w, engine }, mode) {
  if (engine.mode === mode) return;
  await w.setParameters({ tessedit_pageseg_mode: mode });
  engine.mode = mode;
}

/** Starts loading the engine, so it is ready by the time the camera is pointed at a label. */
export const warmUp = () => engineFor().promise.catch(() => {});

/** Resolves when the engine is loaded; rejects when it could not be (no connection the first time). */
export const ready = () => engineFor().promise.then(() => {});

/** Throws the engines away, so the next read loads fresh ones. For when one has stopped answering. */
export async function resetReader() {
  const old = engines;
  engines = [];
  for (const e of old) {
    try {
      await (await e.promise)?.terminate();
    } catch {
      // it was already gone
    }
  }
}

/**
 * How different two small greyscale pictures of the same size are: the mean difference per pixel, 0-255.
 * Used to tell a moving camera from a steady one without reading the frame.
 */
export function frameDifference(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/**
 * A canvas as a greyscale picture with stretched contrast, {data, width, height} with one byte per pixel:
 * helps with pale ink and coloured cartons.
 */
function greyOf(canvas) {
  const { width, height } = canvas;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  const px = width * height;
  const data = new Uint8Array(px);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < px; i += 4, j++) hist[(data[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8)]++;
  let lo = 0, hi = 255, n = 0;
  // The darkest and lightest 0.05% are ignored as specks. Print is often only a percent or two of the
  // picture, so a wider cut would erase the very text being read.
  for (n = 0; lo < 255 && (n += hist[lo]) < px * 0.0005; lo++);
  for (n = 0; hi > 0 && (n += hist[hi]) < px * 0.0005; hi--);
  const span = hi - lo;
  // A nearly uniform picture is left alone rather than have its noise amplified.
  if (span >= 30 && span < 255) {
    const map = new Uint8Array(256);
    for (let v = 0; v < 256; v++) map[v] = Math.max(0, Math.min(255, Math.round(((v - lo) * 255) / span)));
    for (let j = 0; j < px; j++) data[j] = map[data[j]];
  }
  return { data, width, height };
}

/**
 * A greyscale picture with the lighting evened out and faint print made bolder, for print the plain picture
 * does not give up: embossed (colourless, seen only by its shadows), pale inkjet, glare across a label.
 * Each pixel is compared with the average of its neighbourhood, so a shadow or a shine that covers a wide
 * area disappears and only local detail, the strokes of the print, is left, stretched to full contrast.
 */
export function enhancePicture(pic, { gain = 3 } = {}) {
  const { data, width: W, height: H } = pic;
  const r = Math.max(8, Math.round(W / 60)); // neighbourhood: a few letter heights
  // Sums over any rectangle in four lookups (an integral image), so the averaging costs the same at any size.
  const sum = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += data[y * W + x];
      sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + row;
    }
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
      const mean = (sum[y1 * (W + 1) + x1] - sum[y0 * (W + 1) + x1] - sum[y1 * (W + 1) + x0] + sum[y0 * (W + 1) + x0]) / ((y1 - y0) * (x1 - x0));
      const v = 160 + (data[y * W + x] - mean) * gain;
      out[y * W + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return { data: out, width: W, height: H };
}

/** A greyscale picture turned a quarter turn clockwise (`turn` 90) or anticlockwise (270), or upside down (180). */
export function turnPicture(pic, turn) {
  if (turn === 180) return { data: Uint8Array.from(pic.data).reverse(), width: pic.width, height: pic.height };
  if (turn !== 90 && turn !== 270) return pic;
  const { data, width: W, height: H } = pic;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    if (turn === 90) for (let x = 0; x < W; x++) out[x * H + (H - 1 - y)] = data[row + x];
    else for (let x = 0; x < W; x++) out[(W - 1 - x) * H + y] = data[row + x];
  }
  return { data: out, width: H, height: W };
}

/**
 * A box found in a picture that had been turned, as it lies in the picture before turning. Boxes here are
 * {x, y, w, h} as fractions of the picture's width and height.
 */
export function unturnBox(box, turn) {
  if (!box) return box ?? null;
  if (turn === 90) return { x: box.y, y: 1 - box.x - box.w, w: box.h, h: box.w };
  if (turn === 270) return { x: 1 - box.y - box.h, y: box.x, w: box.h, h: box.w };
  if (turn === 180) return { x: 1 - box.x - box.w, y: 1 - box.y - box.h, w: box.w, h: box.h };
  return box;
}

/**
 * The picture as a file Tesseract reads directly (binary PGM: a short header, then the grey bytes).
 * Handing it a canvas instead costs a PNG encode here and a decode there, about a fifth of the time of a read.
 */
function pgm({ data, width, height }) {
  const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
  const out = new Uint8Array(head.length + data.length);
  out.set(head);
  out.set(data, head.length);
  return out;
}

// Below this the recogniser was guessing at a word (its own 0-100 score).
const SURE = 60;
const sentences = (...notes) => [...new Set(notes.filter(Boolean).flatMap((n) => n.split(/(?<=[.!?])\s+(?=[A-Z“])/)))].join(' ') || null;
const expiryKey = (r) => r.expiry ?? (r.expiry_as_printed ? `?${r.expiry_as_printed}` : null);

/**
 * Lot and expiry from one recognised picture `width` pixels wide. `page` is what Tesseract returned:
 * {text, blocks, confidence}. The text is read twice, as the recogniser ordered it and regrouped into the
 * rows a person sees; where the two disagree the value is left out. A value whose print touches the side
 * of the picture is left out too, because part of it may be out of view.
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note, learned, confidence, text, boxes, sure}:
 * `boxes` are in pixels, and `sure.lot` / `sure.expiry` say whether the recogniser was confident of the
 * words the value came from.
 */
export function readPage(page, profile, width, options = {}) {
  const raw = String(page?.text ?? '').trim();
  const lines = linesOf(page?.blocks);
  const rows = rowsOf(lines);
  const rowText = textOfRows(rows);
  const a = readWithProfile(raw, profile, options);
  const b = rowText && rowText !== raw ? readWithProfile(rowText, profile, options) : a;

  let found = a, text = raw;
  const covers = (x, y) => (!y.lot || x.lot === y.lot) && (!expiryKey(y) || expiryKey(x) === expiryKey(y));
  if (covers(a, b)) found = { ...a };
  else if (covers(b, a)) (found = { ...b }), (text = rowText);
  else {
    // Each reading has something the other lacks or contradicts: keep what they do not disagree on.
    found = { ...a, note: sentences(a.note, b.note), learned: a.learned || b.learned };
    text = rowText;
    if (a.lot && b.lot && a.lot !== b.lot) found.lot = null;
    else found.lot = a.lot ?? b.lot;
    if (expiryKey(a) && expiryKey(b) && expiryKey(a) !== expiryKey(b)) Object.assign(found, { expiry: null, day_was_printed: false });
    else if (!expiryKey(a)) Object.assign(found, { expiry: b.expiry, expiry_as_printed: b.expiry_as_printed, day_was_printed: b.day_was_printed });
  }

  const find = (needle, opts) => (needle ? (locate(lines, needle, opts) ?? locate(rows, needle, opts)) : null);
  const boxes = { lot: find(found.lot, { lookalikes: true }), expiry: find(found.expiry_as_printed) };
  if (cutOff(boxes.lot, width)) found.lot = boxes.lot = null;
  if (cutOff(boxes.expiry, width)) Object.assign(found, { expiry: (boxes.expiry = null), day_was_printed: false });
  const sure = { lot: (boxes.lot?.conf ?? 0) >= SURE, expiry: (boxes.expiry?.conf ?? 0) >= SURE };
  const c = page?.confidence ?? 0;
  return { ...found, confidence: c >= 85 ? 'high' : c >= 65 ? 'medium' : 'low', text, boxes, sure };
}

/**
 * The ways of looking at a picture, in the order they are tried: as it is; turned a quarter turn, for a lot
 * and expiry printed up the side of a vial label; with the lighting evened out, for embossed or pale print
 * and glare; then as it is again, the slow thorough way. A later one is tried only when those before it
 * found neither a lot nor an expiry.
 *
 * The evened-out picture gives the expiry only. On 128 real package photos it found 13 more expiry dates,
 * all correct, but 5 of the 13 lots it read had a character wrong (1 for 7, 0 for D): a date has to be a
 * real date, so a misread rarely survives, while nothing checks a lot.
 */
export const LOOKS = [{ turn: 0 }, { turn: 90 }, { turn: 0, enhance: 'flat' }, { turn: 0, zoom: true }, { turn: 0, sparse: true }];

const TURNS = [0, 180, 90, 270];
const fracBox = (b, pic) => b && { x: b.x0 / pic.width, y: b.y0 / pic.height, w: (b.x1 - b.x0) / pic.width, h: (b.y1 - b.y0) / pic.height };

/**
 * Reads one patch of the picture by itself: cut out, enlarged, turned each way it might be printed, plain
 * and with the lighting evened out. `crew` is the engines to read with, each {w, engine}: with two, two
 * ways up are read at once. `box` is in pixels of `full`; `turns` are the ways up to try; `budget` counts
 * down the readings still allowed for this picture. Returns what the two readings agree on,
 * {lot, expiry, ..., where, turn}, with `where` in fractions of the whole picture, or null.
 */
async function readPatch(crew, full, box, profile, turns, budget) {
  const pad = Math.max(10, Math.round(Math.min(box.w, box.h) * 0.12));
  const area = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
  const crop = cropPicture(full, area, Math.min(2.5, PATCH / Math.max(area.w, area.h)));
  let flat = null;
  const readOne = (hand, base, turn) => inTurn(hand, async () => {
    await layout(hand, BLOCK);
    const pic = turnPicture(base, turn);
    const { data } = await hand.w.recognize(pgm(pic), {}, { text: true, blocks: true });
    const { boxes, ...found } = readPage(data, profile, pic.width);
    // Back to the whole picture: undo the turn, then the cut and the enlargement.
    const inPicture = (b) => {
      const f = unturnBox(fracBox(b, pic), turn);
      return f && { x: (crop.x + (f.x * crop.width) / crop.scale) / full.width, y: (crop.y + (f.y * crop.height) / crop.scale) / full.height, w: (f.w * crop.width) / crop.scale / full.width, h: (f.h * crop.height) / crop.scale / full.height };
    };
    return { ...found, where: { lot: inPicture(boxes.lot), expiry: inPicture(boxes.expiry) } };
  });
  for (let i = 0; i < turns.length; i += crew.length) {
    if (budget.left < 1) return null;
    const group = turns.slice(i, i + crew.length);
    // The readings are counted as if made one after another, so that one engine and two give the same answer.
    const plains = await Promise.all(group.map((turn, k) => readOne(crew[k], crop, turn)));
    for (let k = 0; k < group.length; k++) {
      if (budget.left < 1) return null;
      budget.left--;
      const plain = plains[k];
      // A value counts only when both readings give it, so with nothing in the first there is no call for
      // the second. One reading alone, however confident, was wrong too often on real packages, and nothing
      // else checks what is read here.
      if (!plain.lot && !plain.expiry) continue;
      if (budget.left < 1) return null;
      budget.left--;
      const even = await readOne(crew[0], (flat ??= enhancePicture(crop)), group[k]);
      const out = { ...plain, turn: group[k] };
      const lot = plain.lot && plain.lot === even.lot ? plain : null;
      out.lot = lot?.lot ?? null;
      out.where = { ...out.where, lot: lot?.where.lot ?? null };
      out.sure = { ...out.sure, lot: !!lot };
      const date = plain.expiry && plain.expiry === even.expiry ? ([plain, even].find((r) => r.sure.expiry) ?? plain) : null;
      Object.assign(out, { expiry: date?.expiry ?? null, expiry_as_printed: date?.expiry_as_printed ?? null, day_was_printed: date?.day_was_printed ?? false });
      out.where = { ...out.where, expiry: date?.where.expiry ?? null };
      out.sure = { ...out.sure, expiry: !!date };
      out.note = sentences(lot?.note, date?.note);
      if (!lot && date) out.text = date.text;
      if (out.lot || out.expiry) return out;
    }
  }
  return null;
}

const NOTHING = { lot: null, expiry: null, expiry_as_printed: null, day_was_printed: false, note: null, learned: false, confidence: 'low', text: '' };
const nothing = () => ({ ...NOTHING, where: { lot: null, expiry: null }, sure: { lot: false, expiry: false } });
/** Puts the lot, the expiry, or both from one reading into another. */
function take(out, read, { lot, expiry }) {
  if (lot) {
    Object.assign(out, { lot: read.lot, note: sentences(out.note, read.note) });
    out.where = { ...out.where, lot: read.where.lot };
    out.sure = { ...out.sure, lot: read.sure.lot };
  }
  if (expiry) {
    Object.assign(out, { expiry: read.expiry, expiry_as_printed: read.expiry_as_printed, day_was_printed: read.day_was_printed, note: sentences(out.note, read.note) });
    out.where = { ...out.where, expiry: read.where.expiry };
    out.sure = { ...out.sure, expiry: read.sure.expiry };
  }
  if (!out.text) out.text = read.text;
  return out;
}

/**
 * Reads the picture patch by patch: each patch of print is found without reading it (see regions.js), then
 * read by itself. This gets print that reading the whole picture passes over: small against a busy
 * background, upside down, or widely spaced. `patches` are the boxes to read, in order; `want` says which
 * of lot and expiry are still needed (they may come from different patches when printed apart); `way` is
 * the way up to try first.
 */
async function readPatches(crew, full, patches, profile, want, budget, way = null) {
  const out = nothing();
  for (const r of patches) {
    // Print runs along its patch, so a wide patch is not tried sideways, nor a tall one upright.
    const turns = r.w >= 1.3 * r.h ? [0, 180] : r.h >= 1.3 * r.w ? [90, 270] : TURNS;
    const read = await readPatch(crew, full, r, profile, way === null ? turns : [way, ...turns.filter((t) => t !== way)], budget);
    if (!read) continue;
    way = read.turn; // the rest of the label is almost always printed the same way up
    take(out, read, { lot: want.lot && !out.lot && read.lot, expiry: want.expiry && !out.expiry && read.expiry });
    if ((out.lot || !want.lot) && (out.expiry || !want.expiry)) break;
  }
  return out.lot || out.expiry ? out : null;
}

/** Whether two boxes cover much the same area: their overlap is most of both. */
function sameArea(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 && w * h > 0.6 * Math.max(a.w * a.h, b.w * b.h);
}
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * Reads lot and expiry from a canvas, using what has been learned about the manufacturer (`profile`).
 * `looks` are the ways to look at it, tried in order until one finds something: each is {turn, sparse,
 * enhance, zoom}, `turn` being 0, or 90 / 270 to read print that runs up / down the picture, and `zoom`
 * reading it patch by patch. A big picture is read whole at a smaller size, and patch by patch in full
 * detail. With `check`, a reading of the whole picture is gone over again close up: a lot read without
 * confidence is read again by itself, and a lot or expiry still missing is looked for in the print nearby.
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note, learned, confidence, text, where, sure, look}.
 * `where` gives the box around the lot and the expiry in the canvas, as fractions of its width and height:
 * {lot: {x, y, w, h} | null, expiry: ...}. `sure` says, for each, whether the recogniser was confident.
 * `look` is the one the answer came from.
 */
export function readCanvas(canvas, profile, { looks = LOOKS, check = looks.length > 1 } = {}) {
  // The pixels are taken now, before anything is awaited: the caller may reuse the canvas for the next frame.
  const full = greyOf(canvas);
  return onEngine(async (w, engine) => {
    const over = Math.max(full.width, full.height) / WHOLE;
    const upright = over > 1.1 ? shrinkPicture(full, 1 / over) : full;
    // Close-up readings are rationed, so a picture with no label in it is given up on in reasonable time: fewer
    // for a single look, which the live scanner asks for many times a minute. By number, not by the clock, so
    // that a slow phone reads a picture the same as a fast one.
    const budget = { left: looks.length > 1 ? 8 : 6 };
    let found = null;
    // The engines for close-up reading: this one, and a second if there is one idle.
    let hands = null;
    const crew = async () => (hands ??= [{ w, engine }, await spare(engine)].filter(Boolean));
    // The patches of print, nearest the middle first.
    // Looked for in the full picture and in the smaller one: each finds print the other runs together or misses.
    const patches = () => {
      if (found) return found;
      const k = full.width / upright.width;
      const small = upright === full ? [] : textRegions(upright).map((r) => ({ x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }));
      const big = textRegions(full);
      found = [];
      for (let i = 0; i < Math.max(small.length, big.length); i++) for (const r of [small[i], big[i]]) if (r && !found.some((f) => sameArea(f, r))) found.push(r);
      return found;
    };
    const inPixels = (b) => ({ x: b.x * full.width, y: b.y * full.height, w: b.w * full.width, h: b.h * full.height });

    // Goes over a reading of the whole picture again, close up.
    const closer = async (read) => {
      if (!check) return read;
      const turn = read.look.turn;
      let c = centre(inPixels(read.where.lot ?? read.where.expiry));
      if (read.lot && !read.sure.lot) {
        // The patch of print the lot is in; failing that, the lot with room round it for its caption.
        const at = inPixels(read.where.lot);
        const side = Math.min(at.w, at.h);
        const patch = patches().find((r) => c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h) ?? { x: at.x - 4 * side, y: at.y - 4 * side, w: at.w + 8 * side, h: at.h + 8 * side };
        const again = await readPatch(await crew(), full, patch, profile, [turn], budget);
        if (again?.lot === read.lot) read.sure = { ...read.sure, lot: true };
        else if (again?.lot) take(read, again, { lot: true });
        else if (!read.look.sparse) {
          // Not borne out close up: an unsure lot nothing else agrees with is more often wrong than right.
          // (Not so for print picked out piece by piece, the last resort, which is unsure even when right.)
          read.lot = null;
          read.where = { ...read.where, lot: null };
        }
        if (again?.expiry && !read.expiry) take(read, again, { expiry: true });
      }
      if (!read.lot || !read.expiry) {
        const far = (r) => Math.hypot(centre(r).x - c.x, centre(r).y - c.y);
        const near = [...patches()].sort((a, b) => far(a) - far(b)).slice(0, 3);
        const more = await readPatches(await crew(), full, near, profile, { lot: !read.lot, expiry: !read.expiry }, budget, turn);
        if (more) take(read, more, { lot: !read.lot && more.lot, expiry: !read.expiry && more.expiry });
      }
      if (!read.lot && !read.expiry) return null;
      return read;
    };

    // Reads the whole picture one way. With an engine to spare, the next way is started on it at the same
    // time: its answer is only looked at in its turn, so the result is the same, sooner.
    const ahead = new Map();
    const see = (hand, look) => inTurn(hand, async () => {
      await layout(hand, look.sparse ? SPARSE : AUTO);
      const pic = turnPicture(look.enhance ? enhancePicture(upright) : upright, look.turn);
      const { data } = await hand.w.recognize(pgm(pic), {}, { text: true, blocks: true });
      return { data, pic };
    });
    const whole = async (look) => {
      if (!ahead.has(look)) {
        const later = looks.slice(looks.indexOf(look) + 1).find((l) => !l.zoom && !ahead.has(l));
        const team = later ? await crew() : (hands ?? [{ w, engine }]);
        ahead.set(look, see(team[0], look));
        if (later && team[1]) {
          ahead.set(later, see(team[1], later));
          ahead.get(later).catch(() => {});
        }
      }
      return ahead.get(look);
    };

    let first = null;
    let dated = null; // an expiry from the evened-out picture, still waiting for a lot
    try {
      for (const look of looks) {
        if (look.zoom) {
          const read = await readPatches(await crew(), full, patches(), profile, { lot: true, expiry: !dated }, budget);
          if (dated) {
            if (read?.lot) return take(dated, read, { lot: true });
            continue;
          }
          if (read) return { ...read, look };
          first ??= { ...nothing(), look };
          continue;
        }
        const { data, pic } = await whole(look);
        const { boxes, ...seen } = readPage(data, profile, pic.width);
        if (look.enhance) seen.lot = boxes.lot = null;
        const frac = (b) => unturnBox(fracBox(b, pic), look.turn);
        const read = { ...seen, where: { lot: frac(boxes.lot), expiry: frac(boxes.expiry) }, look };
        if (dated) {
          // A later way of looking supplies the lot the evened-out picture is not trusted for.
          if (read.lot) return take(dated, read, { lot: true });
          continue;
        }
        if (look.enhance && read.expiry) dated = read;
        else if (read.lot || read.expiry) {
          const sharper = await closer(read);
          if (sharper) return sharper;
        }
        first ??= read;
      }
      return dated ?? first;
    } finally {
      // The spare engine goes back once it has finished anything started ahead.
      if (hands?.[1]) (hands[1].line ?? Promise.resolve()).then(hands[1].release);
    }
  });
}

/** The same, from a saved photo. */
export const readLotExpiry = async (file, profile) => readCanvas(await fileToCanvas(file, 3200), profile);
