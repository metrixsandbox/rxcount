// Headless walk-through: a simulated label in front of a fake camera, read live, saved, shown on the list.
//   npm run build && npx vite preview --port 4173 &   then   node scripts/e2e-label.mjs <folder for the fake feed>
// Needs Playwright; set LABEL_BENCH_PLAYWRIGHT to a folder whose node_modules has @playwright/test.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(path.join(process.env.LABEL_BENCH_PLAYWRIGHT || process.cwd(), 'x.js'));
const { chromium } = require('@playwright/test');
const out = process.argv[2];
let b = await chromium.launch();
let p = await b.newPage();
// The label: a drawn one, or with E2E_PHOTO=<file> E2E_CROP=x,y,w,h (fractions) that part of a real photo.
const photo = process.env.E2E_PHOTO && { data: fs.readFileSync(process.env.E2E_PHOTO).toString('base64'), crop: (process.env.E2E_CROP ?? '0,0,1,1').split(',').map(Number) };
const jpeg = await p.evaluate(async (photo) => {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const x = c.getContext('2d'); x.fillStyle = '#f4f1e8'; x.fillRect(0, 0, 1280, 720);
  if (photo) {
    const i = new Image(); i.src = `data:image/jpeg;base64,${photo.data}`; await i.decode();
    const [fx, fy, fw, fh] = photo.crop;
    x.drawImage(i, fx * i.naturalWidth, fy * i.naturalHeight, fw * i.naturalWidth, fh * i.naturalHeight, 0, 0, 1280, 720);
    return c.toDataURL('image/jpeg', 0.95).split(',')[1];
  }
  x.fillStyle = '#151515'; x.font = '40px sans-serif'; x.fillText('Ondansetron Injection, USP  4 mg/2 mL', 200, 200);
  x.font = '64px monospace'; x.fillText('LOT 7H22A', 330, 360); x.fillText('EXP 03/2027', 330, 470);
  return c.toDataURL('image/jpeg', 0.95).split(',')[1];
}, photo);
await b.close();
const feed = path.join(out, 'label.mjpeg');
fs.writeFileSync(feed, Buffer.concat(Array(10).fill(Buffer.from(jpeg, 'base64'))));
b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${feed}`] });
const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, permissions: ['camera'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !/404|Estimating/.test(m.text()) && errors.push(m.text()));
const fetched = new Set(); // which label reader was loaded: the PP-OCR models, or Tesseract standing in
page.on('request', (r) => /\/ocr\//.test(r.url()) && fetched.add(r.url().split('/ocr/')[1]));
await page.goto('http://localhost:4173/');
await page.getByRole('button', { name: 'Go to Setup' }).click();
await page.getByRole('button', { name: 'Start new' }).click();
await page.getByRole('button', { name: 'Scan', exact: true }).click();
await page.getByLabel(/Where are you counting/).fill('Cart');
await page.getByRole('button', { name: 'Add location' }).click();
await page.getByLabel('NDC or drug name').fill('0409-4902-34');
await page.getByRole('button', { name: 'Find' }).click();
await page.getByRole('button', { name: /Read lot and expiry/ }).click({ timeout: 20000 });
const t0 = Date.now();
await page.locator('.aim').waitFor({ timeout: 10000 });
await page.waitForTimeout(350);
await page.locator('.frame').screenshot({ path: path.join(out, 'frame.png') });
await page.locator('.mark.done').first().waitFor({ timeout: 90000 });
await page.getByRole('button', { name: 'Read lot and expiry again' }).waitFor({ timeout: 15000 });
console.log('read in', Date.now() - t0, 'ms (includes loading the reader)');
await page.screenshot({ path: path.join(out, 'after-read.png') });
console.log('says:', (await page.locator('form .status').allInnerTexts()).join(' / '));
console.log('form:', await page.getByRole('textbox', { name: 'Lot' }).inputValue(), await page.locator('input[type=date]').inputValue());
await page.getByRole('button', { name: /^Save/ }).click();
await page.waitForTimeout(800);
await page.getByRole('button', { name: 'Review', exact: true }).click();
await page.getByRole('button', { name: /Printable/ }).click();
await page.waitForTimeout(500);
console.log('list:', (await page.locator('table').innerText()).replace(/\s+/g, ' ').slice(0, 200));
console.log('reader files:', [...fetched].join(', '));
console.log('errors:', JSON.stringify(errors));
await b.close();
