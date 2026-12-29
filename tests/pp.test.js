import { describe, it, expect } from 'vitest';
import { boxesOf, joinUp, layOut, tidy, spell, charsOf, cutLine, shrink, settleLookalikes, doubtNote } from '../src/lib/pp.js';

// A detector map with blocks of "print": each block is a rectangle of certain pixels.
function map(W, H, blocks) {
  const p = new Float32Array(W * H);
  for (const b of blocks) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) p[y * W + x] = 0.9;
  return p;
}
const line = (cx, cy, w, h, angle = 0) => ({ cx, cy, w, h, angle, score: 0.9 });

describe('boxesOf', () => {
  it('finds nothing in an empty map', () => {
    expect(boxesOf(new Float32Array(100 * 60), 100, 60)).toEqual([]);
  });
  it('boxes a level line, a little bigger than its core', () => {
    const [b, ...rest] = boxesOf(map(200, 100, [{ x: 40, y: 40, w: 100, h: 10 }]), 200, 100);
    expect(rest).toEqual([]);
    expect(b.cx).toBeCloseTo(89.5, 0);
    expect(b.cy).toBeCloseTo(44.5, 0);
    expect(Math.abs(b.angle)).toBeLessThan(0.02);
    expect(b.w).toBeGreaterThan(100);
    expect(b.h).toBeGreaterThan(10);
    expect(b.h).toBeLessThan(30);
  });
  it('gives a line running down the picture its angle', () => {
    const [b] = boxesOf(map(100, 200, [{ x: 45, y: 40, w: 10, h: 100 }]), 100, 200);
    expect(Math.abs(b.angle)).toBeCloseTo(Math.PI / 2, 1);
    expect(b.w).toBeGreaterThan(b.h);
  });
  it('scales boxes back up to the picture', () => {
    const [b] = boxesOf(map(200, 100, [{ x: 40, y: 40, w: 100, h: 10 }]), 200, 100, 3, 3);
    expect(b.cx).toBeCloseTo(268.5, 0);
    expect(b.w).toBeGreaterThan(300);
  });
  it('passes over specks and faint marks', () => {
    const p = map(200, 100, [{ x: 10, y: 10, w: 3, h: 3 }]);
    for (let x = 50; x < 150; x++) for (let y = 60; y < 70; y++) p[y * 200 + x] = 0.35; // seen, but not believed
    expect(boxesOf(p, 200, 100)).toEqual([]);
  });
});

describe('joinUp', () => {
  it('joins the pieces of a widely spaced line', () => {
    const joined = joinUp([line(100, 50, 60, 20), line(155, 50, 20, 20), line(200, 51, 50, 20)]);
    expect(joined).toHaveLength(1);
    expect(joined[0].w).toBeCloseTo(155, 0);
    expect(joined[0].cx).toBeCloseTo(147.5, 0);
  });
  it('leaves two lines one above the other apart', () => {
    expect(joinUp([line(100, 50, 120, 20), line(100, 80, 120, 20)])).toHaveLength(2);
  });
  it('leaves pieces that are far apart, or of very different sizes, apart', () => {
    expect(joinUp([line(100, 50, 60, 20), line(260, 50, 60, 20)])).toHaveLength(2);
    expect(joinUp([line(100, 50, 60, 20), line(150, 50, 30, 8)])).toHaveLength(2);
  });
  it('leaves lines at different angles apart', () => {
    expect(joinUp([line(100, 50, 60, 20), line(160, 50, 60, 20, 0.5)])).toHaveLength(2);
  });
});

describe('layOut', () => {
  const texts = (rows) => rows.map((r) => r.lines.map((l) => l.text));
  it('puts lines into rows, top to bottom and left to right', () => {
    const rows = layOut([{ ...line(300, 52, 80, 20), text: '7H22A' }, { ...line(100, 100, 80, 20), text: 'EXP' }, { ...line(100, 50, 80, 20), text: 'LOT' }], 0);
    expect(texts(rows)).toEqual([['LOT', '7H22A'], ['EXP']]);
  });
  it('does the same for print that is upside down', () => {
    // Turned half way round: what reads first is now at the bottom right.
    const rows = layOut([{ ...line(100, 50, 80, 20), text: 'EXP' }, { ...line(300, 100, 80, 20), text: 'LOT' }, { ...line(100, 98, 80, 20), text: '7H22A' }], Math.PI);
    expect(texts(rows)).toEqual([['LOT', '7H22A'], ['EXP']]);
  });
});

describe('tidy', () => {
  it('sets a label word apart from a value run into it', () => {
    expect(tidy('LOTAA029J6\nEXP 9-28')).toBe('LOT AA029J6\nEXP 9-28');
  });
  it('puts right the usual misreadings of LOT and EXP at the start of a line', () => {
    expect(tidy('10T. 6039292\nFXP. 2027/12')).toBe('LOT. 6039292\nEXP. 2027/12');
    expect(tidy('OT AK088F6\nXP 5-28')).toBe('LOT AK088F6\nEXP 5-28');
    expect(tidy('L0T: 13HKP')).toBe('LOT: 13HKP');
  });
  it('restores a slash read as a 7 in a year and month after EXP', () => {
    expect(tidy('EXP 2028707')).toBe('EXP 2028/07');
    expect(tidy('SN 2028707')).toBe('SN 2028707');
  });
  it('leaves ordinary text alone', () => {
    const text = 'LOT 7H22A\nEXP 03/2027\nNDC 0409-4902-34\nOTC use only';
    expect(tidy(text)).toBe(text);
  });
});

describe('spell', () => {
  const chars = charsOf('A\nB\nC\n');
  it('lists the characters with nothing first and a space last', () => {
    expect(chars).toEqual(['', 'A', 'B', 'C', ' ']);
  });
  it('takes the likeliest character at each step, dropping repeats and gaps', () => {
    // Steps: A, A, nothing, A, B, space, C
    const steps = [1, 1, 0, 1, 2, 4, 3];
    const data = new Float32Array(steps.length * 5);
    steps.forEach((c, t) => (data[t * 5 + c] = 0.8));
    expect(spell(data, steps.length, 5, chars)).toMatchObject({ text: 'AAB C' });
    expect(spell(data, steps.length, 5, chars).conf).toBeCloseTo(0.8);
  });
  it('notes how sure it was of each character, and the runner-up', () => {
    // One step: B at 0.6, A at 0.3.
    const data = Float32Array.from([0.05, 0.3, 0.6, 0.05, 0]);
    const { text, marks } = spell(data, 1, 5, chars);
    expect(text).toBe('B');
    expect(marks[0].next).toBe('A');
    expect(marks[0].p).toBeCloseTo(0.6);
    expect(marks[0].pNext).toBeCloseTo(0.3);
  });
  it('drops the marks of spaces at the ends along with the spaces', () => {
    const steps = [4, 1, 2, 4];
    const data = new Float32Array(steps.length * 5);
    steps.forEach((c, t) => (data[t * 5 + c] = 0.8));
    const r = spell(data, steps.length, 5, chars);
    expect(r.text).toBe('AB');
    expect(r.marks).toHaveLength(2);
  });
  it('gives an empty reading no confidence', () => {
    const data = new Float32Array(3 * 5);
    for (let t = 0; t < 3; t++) data[t * 5] = 0.9;
    expect(spell(data, 3, 5, chars)).toEqual({ text: '', conf: 0, marks: [] });
  });
});

describe('cutLine', () => {
  // Left half dark, right half light.
  const pic = { data: Uint8Array.from({ length: 200 * 100 }, (_, i) => (i % 200 < 100 ? 0 : 255)), width: 200, height: 100 };
  it('cuts a line out at the height the recogniser reads, dark as -1 and light as 1', () => {
    const cut = cutLine([pic], line(100, 50, 96, 48), false);
    expect(cut.data.length).toBe(cut.width * 48);
    expect(cut.data[24 * cut.width + 2]).toBeCloseTo(-1);
    expect(cut.data[24 * cut.width + cut.width - 3]).toBeCloseTo(1);
  });
  it('turns it the other way up when asked', () => {
    const cut = cutLine([pic], line(100, 50, 96, 48), true);
    expect(cut.data[24 * cut.width + 2]).toBeCloseTo(1);
    expect(cut.data[24 * cut.width + cut.width - 3]).toBeCloseTo(-1);
  });
  it('takes large print from a smaller copy of the picture', () => {
    const big = shrink(pic, 200, 100);
    const pics = [{ ...big, data: Uint8Array.from(big.data) }, null, null];
    cutLine(pics, line(100, 50, 180, 96 * 1.3), false);
    expect(pics[1]).toMatchObject({ width: 100, height: 50 });
  });
});

describe('settleLookalikes', () => {
  // Marks for a lot: every character certain, except those given as [index, runner-up, its certainty].
  const marks = (lot, ...open) => [...lot].map((_, i) => {
    const o = open.find(([at]) => at === i);
    return o ? { p: 1 - o[2] - 0.01, next: o[1], pNext: o[2] } : { p: 0.99, next: '', pNext: 0 };
  });
  it('leaves a lot read with certainty alone', () => {
    expect(settleLookalikes('AC7021A', marks('AC7021A'))).toEqual({ lot: 'AC7021A', doubts: [] });
  });
  it('takes a doubtful letter between digits for the digit', () => {
    expect(settleLookalikes('AC7O21A', marks('AC7O21A', [3, '0', 0.26]))).toEqual({ lot: 'AC7021A', doubts: [] });
  });
  it('takes a doubtful digit beside a letter at the start for the letter', () => {
    expect(settleLookalikes('6J5007', marks('6J5007', [0, 'G', 0.33])).lot).toBe('GJ5007');
    expect(settleLookalikes('J3HKP', marks('J3HKP', [0, '1', 0.42])).lot).toBe('13HKP');
  });
  it('leaves the character as read, and says so, when its neighbours do not settle it', () => {
    // 5 or S between a 1 and a 5: digits either side, and it was read as a digit.
    const r = settleLookalikes('JA155003BB', marks('JA155003BB', [3, 'S', 0.42]));
    expect(r.lot).toBe('JA155003BB');
    expect(r.doubts).toEqual([{ at: 3, read: '5', or: 'S' }]);
    // O or 0 between a letter and a digit.
    expect(settleLookalikes('AKO88F6', marks('AKO88F6', [2, '0', 0.3]))).toEqual({ lot: 'AKO88F6', doubts: [{ at: 2, read: 'O', or: '0' }] });
  });
  it('does not act on a runner-up that is unlikely, or not a look-alike', () => {
    expect(settleLookalikes('AC7O21A', marks('AC7O21A', [3, '0', 0.04]))).toEqual({ lot: 'AC7O21A', doubts: [] });
    expect(settleLookalikes('AC7821A', marks('AC7821A', [3, '3', 0.3])).lot).toBe('AC7821A');
  });
  it('lists a character read without certainty even when there is no look-alike', () => {
    const r = settleLookalikes('Y49523', [...marks('Y49523').slice(0, 2), { p: 0.47, next: '', pNext: 0.25 }, ...marks('523')]);
    expect(r.doubts).toEqual([{ at: 2, read: '9', or: null }]);
  });
});

describe('doubtNote', () => {
  it('says nothing when nothing is in doubt', () => {
    expect(doubtNote([])).toBeNull();
  });
  it('names the characters to check', () => {
    expect(doubtNote([{ at: 3, read: '5', or: 'S' }])).toBe('Check the lot: the 4th character, read as 5, may be S.');
    expect(doubtNote([{ at: 0, read: '6', or: 'G' }, { at: 2, read: '9', or: null }])).toBe('Check the lot: the 1st character, read as 6, may be G; the 3rd character, read as 9, is unclear.');
    expect(doubtNote([{ at: 10, read: 'B', or: '8' }])).toContain('the 11th character');
  });
});
