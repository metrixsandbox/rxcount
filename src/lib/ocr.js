// Text recognition on the phone (Tesseract compiled to WebAssembly). The picture never leaves the device.
// The engine and its English model are large (about 6 MB), so they are loaded the first time a label is read
// and kept for the rest of the session.

import { fileToCanvas } from './image.js';
import { readWithProfile } from './labelprofile.js';
import { linesOf, locate, rowsOf, textOfRows, cutOff } from './locate.js';

// How Tesseract looks for print in the picture (its page segmentation modes). AUTO works out which parts
// are text and which are pattern or picture before reading, and reads print that runs up the side of a
// label as well; on the test photos it is twice as quick as SPARSE and gives fewer wrong lots. SPARSE reads
// anything that might be a character, wherever it is: slower, but it finds a few lone values AUTO passes over.
const AUTO = '3', SPARSE = '11';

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

/** A greyscale picture turned a quarter turn clockwise (`turn` 90) or anticlockwise (270). */
export function turnPicture(pic, turn) {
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
export const LOOKS = [{ turn: 0 }, { turn: 90 }, { turn: 0, enhance: 'flat' }, { turn: 0, sparse: true }];

/**
 * Reads lot and expiry from a canvas, using what has been learned about the manufacturer (`profile`).
 * `looks` are the ways to look at it, tried in order until one finds something: each is {turn, sparse},
 * `turn` being 0, or 90 / 270 to read print that runs up / down the picture.
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note, learned, confidence, text, where, sure, look}.
 * `where` gives the box around the lot and the expiry in the canvas, as fractions of its width and height:
 * {lot: {x, y, w, h} | null, expiry: ...}. `sure` says, for each, whether the recogniser was confident.
 * `look` is the one the answer came from.
 */
export function readCanvas(canvas, profile, { looks = LOOKS } = {}) {
  // The pixels are taken now, before anything is awaited: the caller may reuse the canvas for the next frame.
  const upright = greyOf(canvas);
  return onEngine(async (w, engine) => {
    let first = null;
    let dated = null; // an expiry from the evened-out picture, still waiting for a lot
    for (const look of looks) {
      const mode = look.sparse ? SPARSE : AUTO;
      if (engine.mode !== mode) {
        await w.setParameters({ tessedit_pageseg_mode: mode });
        engine.mode = mode;
      }
      const pic = turnPicture(look.enhance ? enhancePicture(upright) : upright, look.turn);
      const { data } = await w.recognize(pgm(pic), {}, { text: true, blocks: true });
      const { boxes, ...found } = readPage(data, profile, pic.width);
      if (look.enhance) found.lot = boxes.lot = null;
      const frac = (b) => unturnBox(b && { x: b.x0 / pic.width, y: b.y0 / pic.height, w: (b.x1 - b.x0) / pic.width, h: (b.y1 - b.y0) / pic.height }, look.turn);
      const read = { ...found, where: { lot: frac(boxes.lot), expiry: frac(boxes.expiry) }, look };
      if (dated) {
        // A later way of looking supplies the lot the evened-out picture is not trusted for.
        if (read.lot) return { ...dated, lot: read.lot, where: { ...dated.where, lot: read.where.lot }, sure: { ...dated.sure, lot: read.sure.lot } };
        continue;
      }
      if (look.enhance && read.expiry) dated = read;
      else if (read.lot || read.expiry) return read;
      first ??= read;
    }
    return dated ?? first;
  });
}

/** The same, from a saved photo. */
export const readLotExpiry = async (file, profile) => readCanvas(await fileToCanvas(file, 2000), profile);
