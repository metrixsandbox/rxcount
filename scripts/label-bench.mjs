// Runs the app's own lot and expiry reader over a folder of real package photos and scores it.
//
//   node scripts/label-bench.mjs [--only vials,cartons] [--out corpus/results.json] [--width 1600] [--verbose] [--jobs 6]
//
// Photos live in corpus/<category>/ with a truth.json beside them (see the README). The corpus is not in the
// repository: the pictures belong to other people. The reader runs in headless Chromium through the Vite dev
// server, so it is the same code and the same WebAssembly engine as on the phone; the times are this
// computer's, useful for comparing one setting with another, not as phone timings. --jobs reads that many
// photos at once, each in its own page with its own engine: quicker, with times a little longer.
//
// Needs Playwright. If it is not installed in this project, point LABEL_BENCH_PLAYWRIGHT at a folder whose
// node_modules has @playwright/test.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const only = opt('only')?.split(',');
const width = Number(opt('width', 1600));
const verbose = args.includes('--verbose');
const out = opt('out');
const jobs = Math.max(1, Number(opt('jobs', 1)));
const reader = opt('reader', 'ocr'); // 'ocr' (Tesseract) or 'ocr2' (the PP-OCR trial)
const looks = opt('looks') ? JSON.parse(opt('looks')) : undefined; // e.g. '[{"turn":0,"enhance":"flat"}]'; for --reader ocr2, its options, e.g. '{"side":736}'

const require = createRequire(path.join(process.env.LABEL_BENCH_PLAYWRIGHT || root, 'x.js'));
const { chromium } = require('@playwright/test');

const corpus = path.join(root, 'corpus');
const cases = [];
for (const cat of fs.readdirSync(corpus).sort()) {
  const truthFile = path.join(corpus, cat, 'truth.json');
  if ((only && !only.includes(cat)) || !fs.existsSync(truthFile)) continue;
  for (const t of JSON.parse(fs.readFileSync(truthFile, 'utf8'))) {
    const file = path.join(corpus, cat, t.file);
    if (fs.existsSync(file)) cases.push({ ...t, cat, path: file });
  }
}
if (!cases.length) throw new Error('No photos found under corpus/.');

const server = await createServer({ root, logLevel: 'error', server: { port: 5199, strictPort: false } });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
const openPage = async () => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(url);
  await page.evaluate(async (reader) => {
    window.ocr = await import(`/src/lib/${reader}.js`);
    await window.ocr.ready();
  }, reader);
  return page;
};
const first = await openPage(); // by itself, so the dev server has prepared everything before the rest ask
const pages = [first, ...(await Promise.all(Array.from({ length: Math.min(jobs, cases.length) - 1 }, openPage)))];

const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
const norm = (s) => (s == null ? null : String(s).toUpperCase().replace(/[\s.-]/g, ''));
const grade = (got, want, same = (a, b) => a === b) => (want == null ? (got == null ? 'none' : 'extra') : got == null ? 'missed' : same(got, want) ? 'right' : 'wrong');

const rows = [];
let next = 0;
const lane = async (page) => {
  while (next < cases.length) {
    const at = next++;
    const c = cases[at];
    const data = `data:${mime[path.extname(c.path).toLowerCase()] ?? 'image/jpeg'};base64,${fs.readFileSync(c.path).toString('base64')}`;
    let r;
    try {
      r = await page.evaluate(
        async ({ data, width, looks }) => {
          const img = new Image();
          img.src = data;
          await img.decode();
          // As the scanner does: the view scaled to about `width` pixels across, never enlarged more than 2x.
          const zoom = Math.min(2, width / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.naturalWidth * zoom);
          canvas.height = Math.round(img.naturalHeight * zoom);
          canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, canvas.width, canvas.height);
          const t0 = performance.now();
          const read = await window.ocr.readCanvas(canvas, null, looks ? (Array.isArray(looks) ? { looks } : looks) : undefined);
          return { ...read, ms: Math.round(performance.now() - t0), w: canvas.width, h: canvas.height };
        },
        { data, width, looks },
      );
    } catch (e) {
      r = { error: e.message, ms: 0 };
    }
    const row = {
      cat: c.cat, file: c.file, ms: r.ms, size: r.w ? `${r.w}x${r.h}` : '',
      lot: grade(norm(r.lot), norm(c.lot)), expiry: grade(r.expiry ?? null, c.expiry ?? null),
      got: { lot: r.lot ?? null, expiry: r.expiry ?? null, printed: r.expiry_as_printed ?? null, note: r.note ?? null, sure: r.sure ?? null, look: r.look ?? null },
      want: { lot: c.lot ?? null, expiry: c.expiry ?? null, printed: c.expiry_as_printed ?? null },
      took: r.took, truth_confidence: c.truth_confidence, text: r.text ?? '', error: r.error,
    };
    rows[at] = row;
    if (verbose) console.log(`${row.cat}/${row.file}  ${row.ms} ms  lot ${row.lot} (${row.got.lot} / ${row.want.lot})  exp ${row.expiry} (${row.got.expiry} / ${row.want.expiry})`);
  }
};
await Promise.all(pages.map(lane));
await browser.close();
await server.close();

const tally = (list, field) => Object.fromEntries(['right', 'wrong', 'missed', 'extra', 'none'].map((k) => [k, list.filter((r) => r[field] === k).length]));
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const line = (name, list) => {
  const l = tally(list, 'lot'), e = tally(list, 'expiry');
  return `${name.padEnd(10)} n=${String(list.length).padStart(3)}  lot right ${l.right} wrong ${l.wrong} missed ${l.missed} extra ${l.extra}   exp right ${e.right} wrong ${e.wrong} missed ${e.missed} extra ${e.extra}   median ${median(list.map((r) => r.ms))} ms`;
};
for (const cat of [...new Set(rows.map((r) => r.cat))]) console.log(line(cat, rows.filter((r) => r.cat === cat)));
console.log(line('ALL', rows));
if (out) fs.writeFileSync(path.resolve(root, out), JSON.stringify(rows, null, 1));
