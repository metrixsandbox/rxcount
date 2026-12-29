// The label reader built on PP-OCR (see pp.js): the page's side of it. The pixels are taken from the canvas
// here and handed to a worker, which finds and reads the print. Same calls as the Tesseract reader in ocr.js.

/** One way of looking: this reader finds print at any angle by itself. */
export const LOOKS = [{ model: 'pp' }];
/** One frame at a time: the recogniser runs on a single core. */
export const ENGINES = 1;

let worker = null;
let loaded = null;
let nextId = 1;
let wayUp = null; // which way up the label in front of the live scanner was last found to be
const waiting = new Map();

function start() {
  worker = new Worker(new URL('./pp.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data: { id, result, error } }) => {
    const w = waiting.get(id);
    waiting.delete(id);
    if (error !== undefined) w?.reject(new Error(error));
    else w?.resolve(result);
  };
  worker.onerror = (e) => {
    // The worker could not start, or died: everything waiting on it fails, and the next call starts afresh.
    for (const w of waiting.values()) w.reject(new Error(e.message || 'the label reader stopped'));
    waiting.clear();
    worker = loaded = null;
  };
}

function ask(message, transfer = []) {
  if (!worker) start();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, ...message }, transfer);
  });
}

/** Resolves when the models are loaded; rejects when they could not be (no connection the first time). */
export function ready() {
  loaded ??= ask({ type: 'load', base: new URL('ocr/pp/', document.baseURI).href }).catch((e) => {
    loaded = null;
    throw e;
  });
  return loaded;
}
export const warmUp = () => ready().catch(() => {});

/** Throws the worker away, so the next read starts a fresh one. For when it has stopped answering. */
export async function resetReader() {
  worker?.terminate();
  for (const w of waiting.values()) w.reject(new Error('the label reader was restarted'));
  waiting.clear();
  worker = loaded = null;
}

function greyOf(canvas) {
  const { width, height } = canvas;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; j < data.length; i += 4, j++) data[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  return { data, width, height };
}

/**
 * Reads lot and expiry from a canvas, using what has been learned about the manufacturer (`profile`).
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note, learned, confidence, text, where, sure,
 * look}, as readCanvas in ocr.js does. `max` is the most lines of print to read, nearest the middle first.
 * `live` is for frames of the same label one after another: the picture is searched a little more coarsely,
 * and the way up the print was found to be in one frame is taken as read in the next. Both make a frame quicker.
 */
export async function readCanvas(canvas, profile, { max, live = false, side = live ? 736 : undefined } = {}) {
  // The pixels are taken now, before anything is awaited: the caller may reuse the canvas for the next frame.
  const pic = greyOf(canvas);
  await ready();
  // The profile may be a live object of the page's; the worker is sent a plain copy.
  const plain = profile ? JSON.parse(JSON.stringify(profile)) : null;
  const read = await ask({ type: 'read', pic, profile: plain, options: { max, side, way: live ? wayUp : null } }, [pic.data.buffer]);
  if (live) wayUp = read.way ?? null; // kept only while it goes on finding something
  return { ...read, look: LOOKS[0] };
}
