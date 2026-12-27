import { describe, it, expect } from 'vitest';
import { locate, linesOf } from '../src/lib/locate.js';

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
