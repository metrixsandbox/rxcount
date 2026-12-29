import { describe, it, expect } from 'vitest';
import { locate, linesOf, rowsOf, textOfRows, cutOff } from '../src/lib/locate.js';

const w = (text, x0, y0 = 0) => ({ text, x0, y0, x1: x0 + text.length * 10, y1: y0 + 20 });
const lines = [
  [w('NDC', 0), w('0409-4902-34', 40)],
  [w('LOT:', 0, 40), w('BO158', 50, 40)],
  [w('EXP', 0, 80), w('15', 40, 80), w('JUN', 70, 80), w('2028', 110, 80)],
  [w('Exp.', 0, 120), w('03/2027.', 50, 120)],
];

describe('locate', () => {
  it('boxes a single word', () => {
    expect(locate(lines, '0409-4902-34')).toEqual({ x0: 40, y0: 0, x1: 160, y1: 20 });
  });
  it('boxes a date that spans several words', () => {
    expect(locate(lines, '15 JUN 2028')).toEqual({ x0: 40, y0: 80, x1: 150, y1: 100 });
  });
  it('ignores punctuation stuck to the word', () => {
    expect(locate(lines, '03/2027')).toEqual({ x0: 50, y0: 120, x1: 130, y1: 140 });
  });
  it('finds a lot whose look-alike characters were corrected after reading', () => {
    expect(locate(lines, 'B0158')).toBeNull();
    expect(locate(lines, 'B0158', { lookalikes: true })).toEqual({ x0: 50, y0: 40, x1: 100, y1: 60 });
  });
  it('returns null for text that is not there, or for nothing', () => {
    expect(locate(lines, 'ZZZ')).toBeNull();
    expect(locate(lines, '')).toBeNull();
    expect(locate(null, 'LOT')).toBeNull();
  });
});

describe('linesOf', () => {
  it('flattens the page structure and drops empty words', () => {
    const blocks = [{ paragraphs: [{ lines: [{ words: [{ text: 'LOT', bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } }, { text: ' ', bbox: {} }] }, { words: [] }] }] }];
    expect(linesOf(blocks)).toEqual([[{ text: 'LOT', x0: 1, y0: 2, x1: 3, y1: 4 }]]);
    expect(linesOf(null)).toEqual([]);
  });
});

describe('word confidence', () => {
  it('keeps the recogniser’s confidence with each word', () => {
    const blocks = [{ paragraphs: [{ lines: [{ words: [{ text: 'LOT', confidence: 91, bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } }] }] }] }];
    expect(linesOf(blocks)).toEqual([[{ text: 'LOT', x0: 1, y0: 2, x1: 3, y1: 4, conf: 91 }]]);
  });
  it('gives a box the confidence of its least certain word', () => {
    const c = (text, x0, conf) => ({ ...w(text, x0), conf });
    expect(locate([[c('15', 0, 90), c('JUN', 30, 42), c('2028', 70, 88), c('LOT', 200, 10)]], '15 JUN 2028')).toEqual({ x0: 0, y0: 0, x1: 110, y1: 20, conf: 42 });
  });
});

describe('rowsOf', () => {
  it('puts pieces at the same height on one row, left to right, whatever order they were reported in', () => {
    // As scattered print is often reported: each piece its own line, not in reading order.
    const pieces = [[w('03/2027', 300, 42)], [w('LOT', 0, 0)], [w('EXP', 250, 40)], [w('AB12C', 50, 2)], [w('Rx', 0, 90), w('only', 30, 90)]];
    expect(textOfRows(rowsOf(pieces))).toBe('LOT AB12C\nEXP 03/2027\nRx only');
  });
  it('follows a label that is slightly tilted', () => {
    const tilted = [[w('2027', 300, 12)], [w('LOT', 0, 0)], [w('AB12C', 100, 4)], [w('EXP', 200, 8)], [w('NDC', 0, 30)]];
    expect(textOfRows(rowsOf(tilted))).toBe('LOT AB12C EXP 2027\nNDC');
  });
  it('keeps separate rows separate, and copes with nothing', () => {
    expect(textOfRows(rowsOf([[w('LOT', 0, 0)], [w('AB12C', 0, 25)]]))).toBe('LOT\nAB12C');
    expect(rowsOf(null)).toEqual([]);
    expect(textOfRows(null)).toBe('');
  });
});

describe('cutOff', () => {
  it('is true for a box touching the left or right edge of the picture', () => {
    expect(cutOff({ x0: 400, y0: 0, x1: 600, y1: 20 }, 1000)).toBe(false);
    expect(cutOff({ x0: 800, y0: 0, x1: 995, y1: 20 }, 1000)).toBe(true);
    expect(cutOff({ x0: 4, y0: 0, x1: 200, y1: 20 }, 1000)).toBe(true);
    expect(cutOff(null, 1000)).toBe(false);
  });
});

describe('locate on real labels', () => {
  it('boxes a date as it was recognised when the reader reports it in capitals (formats-05: "EXP: 08r2029" is shown as 08R2029)', () => {
    const page = [[w('LOT:', 0), w('2856920142452', 50)], [w('EXP:', 0, 40), w('08r2029', 50, 40)]];
    expect(locate(page, '08R2029')).toEqual({ x0: 50, y0: 40, x1: 120, y1: 60 });
  });
  it('boxes a bare lot and the bare date under it (ivbags-09)', () => {
    const page = [[w('24070381', 30, 200)], [w('2025/09', 30, 230)], [w('et', 0, 260), w('—', 30, 260)]];
    expect(locate(page, '24070381', { lookalikes: true })).toEqual({ x0: 30, y0: 200, x1: 110, y1: 220 });
    expect(locate(page, '2025/09')).toEqual({ x0: 30, y0: 230, x1: 100, y1: 250 });
  });
});
