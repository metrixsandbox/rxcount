// Copies the text-recognition engine and its English model into public/ocr, so the app serves them itself
// and reading a label works with no connection (after the first use on that phone). Runs before dev and build.
import { cpSync, mkdirSync } from 'node:fs';

const out = new URL('../public/ocr/', import.meta.url);
mkdirSync(out, { recursive: true });
const from = (p) => new URL(`../node_modules/${p}`, import.meta.url);
const files = [
  'tesseract.js/dist/worker.min.js',
  'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
];
for (const f of files) cpSync(from(f), new URL(f.split('/').pop(), out));
