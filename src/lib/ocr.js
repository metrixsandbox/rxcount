// Text recognition on the phone (Tesseract compiled to WebAssembly). The picture never leaves the device.
// The engine and its English model are large (about 6 MB), so they are loaded the first time a label is read
// and kept for the rest of the session.

import { fileToCanvas } from './image.js';
import { readWithProfile } from './labelprofile.js';
import { linesOf, locate, rowsOf, textOfRows, cutOff } from './locate.js';

let workerPromise;

function worker() {
  workerPromise ??= (async () => {
    const { createWorker, PSM } = await import('tesseract.js');
    const base = new URL('ocr/', document.baseURI).href;
    const w = await createWorker('eng', 1, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base, workerBlobURL: false });
    // Package printing is scattered short lines, not paragraphs.
    await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    return w;
  })();
  const p = workerPromise;
  p.catch(() => workerPromise === p && (workerPromise = undefined)); // a failed load can be tried again
  return p;
}

/** Starts loading the engine, so it is ready by the time the camera is pointed at a label. */
export const warmUp = () => worker().catch(() => {});

/** Resolves when the engine is loaded; rejects when it could not be (no connection the first time). */
export const ready = () => worker().then(() => {});

/** Throws the engine away, so the next read loads a fresh one. For when it has stopped answering. */
export async function resetReader() {
  const old = workerPromise;
  workerPromise = undefined;
  try {
    await (await old)?.terminate();
  } catch {
    // it was already gone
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

/** Greyscale with stretched contrast: helps with pale ink and coloured cartons. */
function prepare(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    d[i] = g;
    hist[g]++;
  }
  const px = d.length / 4;
  let lo = 0, hi = 255, n = 0;
  // The darkest and lightest 0.05% are ignored as specks. Print is often only a percent or two of the
  // picture, so a wider cut would erase the very text being read.
  for (n = 0; lo < 255 && (n += hist[lo]) < px * 0.0005; lo++);
  for (n = 0; hi > 0 && (n += hist[hi]) < px * 0.0005; hi--);
  const span = hi - lo;
  for (let i = 0; i < d.length; i += 4) {
    // A nearly uniform picture is left alone rather than have its noise amplified.
    const v = span < 30 ? d[i] : Math.max(0, Math.min(255, ((d[i] - lo) * 255) / span));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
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
 * Reads lot and expiry from a canvas, using what has been learned about the manufacturer (`profile`).
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note, learned, confidence, text, where, sure}.
 * `where` gives the box around the lot and the expiry in the canvas, as fractions of its width and height:
 * {lot: {x, y, w, h} | null, expiry: ...}. `sure` says, for each, whether the recogniser was confident.
 */
export async function readCanvas(canvas, profile) {
  const w = await worker();
  const { data } = await w.recognize(prepare(canvas), {}, { text: true, blocks: true });
  const { boxes, ...found } = readPage(data, profile, canvas.width);
  const frac = (b) => b && { x: b.x0 / canvas.width, y: b.y0 / canvas.height, w: (b.x1 - b.x0) / canvas.width, h: (b.y1 - b.y0) / canvas.height };
  return { ...found, where: { lot: frac(boxes.lot), expiry: frac(boxes.expiry) } };
}

/** The same, from a saved photo. */
export const readLotExpiry = async (file, profile) => readCanvas(await fileToCanvas(file, 2000), profile);
