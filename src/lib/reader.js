// The label reader the app uses. The PP-OCR reader (ocr2.js) is tried first; where it cannot load (an old
// browser, a blocked worker) the Tesseract reader (ocr.js) takes over. Both answer the same calls.
import * as tesseract from './ocr.js';
import * as pp from './ocr2.js';

export { frameDifference } from './ocr.js';

let use = pp;
/** The ways of looking the reader in use cycles through, and how many frames it reads side by side. */
export let LOOKS = pp.LOOKS;
export let ENGINES = pp.ENGINES;

/** Resolves when a reader is loaded; rejects when neither could be (no connection the first time). */
export async function ready() {
  if (use === pp) {
    try {
      return await pp.ready();
    } catch {
      if (!navigator.onLine) throw new Error('no connection'); // nothing wrong with this reader: try it again later
      use = tesseract;
      LOOKS = tesseract.LOOKS;
      ENGINES = tesseract.ENGINES;
    }
  }
  return tesseract.ready();
}
export const warmUp = () => ready().catch(() => {});
export const readCanvas = (canvas, profile, options) => use.readCanvas(canvas, profile, use === pp ? { max: options?.max, live: options?.live } : options);
export const resetReader = () => use.resetReader();
/** Which reader is in use: 'pp' or 'tesseract'. */
export const readerName = () => (use === pp ? 'pp' : 'tesseract');
