// Text recognition on the phone (Tesseract compiled to WebAssembly). The photo never leaves the device.
// The engine and its English model are large (about 6 MB), so they are loaded the first time a label is read
// and kept for the rest of the session.

import { fileToCanvas } from './image.js';
import { findLotExpiry } from './lotexpiry.js';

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
  workerPromise.catch(() => (workerPromise = undefined)); // a failed load can be tried again
  return workerPromise;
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
  if (span < 30) { // nearly uniform picture: leave it alone rather than amplify noise
    for (let i = 0; i < d.length; i += 4) d[i + 1] = d[i + 2] = d[i];
    ctx.putImageData(img, 0, 0);
    return canvas;
  }
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / span));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Reads the lot and expiry from a photo of a package.
 * Returns {lot, expiry, expiry_as_printed, day_was_printed, note, confidence: 'high'|'medium'|'low', text}.
 */
export async function readLotExpiry(file) {
  const canvas = prepare(await fileToCanvas(file, 2000));
  const w = await worker();
  const { data } = await w.recognize(canvas);
  const found = findLotExpiry(data.text);
  const confidence = data.confidence >= 85 ? 'high' : data.confidence >= 65 ? 'medium' : 'low';
  return { ...found, confidence, text: data.text.trim() };
}
