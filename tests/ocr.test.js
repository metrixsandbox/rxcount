import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readPage, frameDifference } from '../src/lib/ocr.js';
import { emptyProfile } from '../src/lib/labelprofile.js';

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-28T12:00:00'));
});
afterAll(() => vi.useRealTimers());

// A page as Tesseract reports it: each piece of print is a line of words with boxes.
const word = (text, x0, y0, confidence = 90) => ({ text, confidence, bbox: { x0, y0, x1: x0 + text.length * 10, y1: y0 + 20 } });
const page = (pieces, confidence = 90) => ({
  text: pieces.map((p) => p.map((w) => w.text).join(' ')).join('\n\n'),
  confidence,
  blocks: pieces.map((p) => ({ paragraphs: [{ lines: [{ words: p }] }] })),
});
const read = (pieces, width = 1000) => readPage(page(pieces), emptyProfile(), width);

describe('readPage', () => {
  it('reads a label reported in reading order, with boxes and confidence', () => {
    const r = read([[word('LOT', 100, 100), word('7H77A', 150, 100)], [word('EXP', 100, 140), word('03/2027', 150, 140)]]);
    expect(r).toMatchObject({ lot: '7H77A', expiry: '2027-03-31', expiry_as_printed: '03/2027', confidence: 'high', sure: { lot: true, expiry: true } });
    expect(r.boxes.lot).toMatchObject({ x0: 150, y0: 100, x1: 200, y1: 120 });
    expect(r.boxes.expiry).toMatchObject({ x0: 150, y0: 140 });
    expect(r.text).toBe('LOT 7H77A\n\nEXP 03/2027');
  });
  it('reads a label whose pieces were reported out of order, by regrouping them into rows', () => {
    // "EXP" is reported after everything else, so in the text as given no date follows it.
    const r = read([[word('03/2027', 400, 100)], [word('LOT', 100, 100)], [word('7H77A', 150, 100)], [word('EXP', 350, 100)]]);
    expect(r).toMatchObject({ lot: '7H77A', expiry: '2027-03-31' });
    expect(r.text).toBe('LOT 7H77A EXP 03/2027'); // the text the reading was made from, for learning later
  });
  it('leaves out a value the two ways of reading disagree on', () => {
    // As reported: LOT is followed by 7H77A. By rows: LOT sits beside 9K11B, and 7H77A is on the row below.
    const r = read([[word('LOT', 100, 100)], [word('7H77A', 100, 140)], [word('9K11B', 300, 100)], [word('EXP', 100, 200), word('03/2027', 150, 200)]]);
    expect(r.lot).toBeNull();
    expect(r.expiry).toBe('2027-03-31');
  });
  it('leaves out an expiry whose print touches the side of the picture', () => {
    // "EXP JAN 27 2028" with the year out of view would read as January 2027.
    const r = read([[word('LOT', 100, 100), word('7H77A', 150, 100)], [word('EXP', 880, 140), word('JAN', 920, 140), word('27', 975, 140)]]);
    expect(r).toMatchObject({ lot: '7H77A', expiry: null, expiry_as_printed: 'JAN 27' });
    expect(r.boxes.expiry).toBeNull();
    const inView = read([[word('EXP', 480, 140), word('JAN', 520, 140), word('27', 575, 140)]]);
    expect(inView.expiry).toBe('2027-01-31');
  });
  it('leaves out a lot whose print touches the side of the picture', () => {
    expect(read([[word('LOT', 0, 100), word('7H77A', 950, 100)]]).lot).toBeNull();
  });
  it('says when the recogniser was unsure of the words a value came from', () => {
    const r = read([[word('LOT', 100, 100), word('7H77A', 150, 100, 41)], [word('EXP', 100, 140, 30), word('03/2027', 150, 140, 88)]]);
    expect(r.sure).toEqual({ lot: false, expiry: true });
  });
  it('grades the page as before', () => {
    expect(readPage(page([[word('LOT', 100, 100)]], 70), emptyProfile(), 1000).confidence).toBe('medium');
    expect(readPage(page([[word('LOT', 100, 100)]], 20), emptyProfile(), 1000).confidence).toBe('low');
  });
  it('copes with an empty page', () => {
    expect(readPage({ text: '', blocks: null, confidence: 0 }, emptyProfile(), 1000)).toMatchObject({ lot: null, expiry: null, text: '', boxes: { lot: null, expiry: null }, sure: { lot: false, expiry: false } });
  });
});

describe('frameDifference', () => {
  it('is the mean difference per pixel', () => {
    expect(frameDifference(Uint8Array.of(10, 20, 30), Uint8Array.of(10, 20, 30))).toBe(0);
    expect(frameDifference(Uint8Array.of(0, 0, 0, 0), Uint8Array.of(40, 0, 0, 0))).toBe(10);
  });
  it('treats pictures that cannot be compared as completely different', () => {
    expect(frameDifference(null, Uint8Array.of(1))).toBe(Infinity);
    expect(frameDifference(Uint8Array.of(1, 2), Uint8Array.of(1))).toBe(Infinity);
  });
});

describe('enhancePicture', () => {
  it('removes a shadow across the picture and keeps the print', async () => {
    const { enhancePicture } = await import('../src/lib/ocr.js');
    const W = 240, H = 60;
    const data = new Uint8Array(W * H);
    // Lit on the left, in shadow on the right, with a faint stroke 12 levels darker in each half.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = (x < W / 2 ? 200 : 80) - (y >= 28 && y < 32 && x % 120 >= 50 && x % 120 < 70 ? 12 : 0);
    const out = enhancePicture({ data, width: W, height: H }).data;
    const at = (x, y) => out[y * W + x];
    expect(Math.abs(at(20, 10) - at(220, 10))).toBeLessThan(5); // background the same in light and shadow
    expect(at(20, 10) - at(60, 30)).toBeGreaterThan(25); // the stroke stands out more than it did
    expect(at(220, 10) - at(180, 30)).toBeGreaterThan(25);
  });
});
