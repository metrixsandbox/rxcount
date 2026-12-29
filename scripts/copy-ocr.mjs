// Copies the label reader's engines and models into public/ocr, so the app serves them itself and reading a
// label works with no connection (after the first use on that phone). Runs before dev and build.
// public/ocr/pp is the models of the reader in use (PP-OCR, kept in ocr-models/; its engine, ONNX Runtime, is
// built into the app's own files); the files
// beside it are Tesseract, which takes over where that one cannot load.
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

const pp = new URL('pp/', out);
mkdirSync(pp, { recursive: true });
for (const f of ['det.onnx', 'rec.onnx', 'dict.txt']) cpSync(new URL(`../ocr-models/${f}`, import.meta.url), new URL(f, pp));
