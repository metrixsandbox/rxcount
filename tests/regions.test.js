import { describe, it, expect } from 'vitest';
import { textRegions, cropPicture, shrinkPicture } from '../src/lib/regions.js';
import { turnPicture, unturnBox } from '../src/lib/ocr.js';

// A plain grey picture with blocks of "print": fine dark strokes, two pixels on and two off, both ways.
function picture(width, height, blocks = []) {
  const data = new Uint8Array(width * height).fill(200);
  for (const b of blocks) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (x % 4 < 2 && y % 4 < 2) data[y * width + x] = 20;
  return { data, width, height };
}
const covers = (r, b) => r.x <= b.x && r.y <= b.y && r.x + r.w >= b.x + b.w && r.y + r.h >= b.y + b.h;

describe('textRegions', () => {
  it('finds nothing in a blank picture', () => {
    expect(textRegions(picture(800, 600))).toEqual([]);
  });
  it('boxes a block of print, and not the plain background', () => {
    const block = { x: 300, y: 200, w: 240, h: 80 };
    const found = textRegions(picture(800, 600, [block]));
    expect(found).toHaveLength(1);
    expect(covers(found[0], block)).toBe(true);
    expect(found[0].w).toBeLessThan(400);
    expect(found[0].h).toBeLessThan(200);
  });
  it('keeps blocks that are well apart separate, the one nearest the middle first', () => {
    const corner = { x: 40, y: 40, w: 200, h: 80 }, middle = { x: 320, y: 280, w: 200, h: 80 };
    const found = textRegions(picture(800, 600, [corner, middle]));
    expect(found).toHaveLength(2);
    expect(covers(found[0], middle)).toBe(true);
    expect(covers(found[1], corner)).toBe(true);
  });
  it('passes over a speck too small to be a line of print', () => {
    expect(textRegions(picture(800, 600, [{ x: 400, y: 300, w: 12, h: 12 }]))).toEqual([]);
  });
  it('gives no more boxes than asked for', () => {
    const blocks = [0, 1, 2, 3].map((i) => ({ x: 40 + i * 190, y: 40 + i * 140, w: 120, h: 60 }));
    expect(textRegions(picture(800, 600, blocks), { max: 2 })).toHaveLength(2);
  });
});

describe('cropPicture', () => {
  const pic = { data: Uint8Array.from({ length: 100 }, (_, i) => i), width: 10, height: 10 };
  it('cuts out a box as it is', () => {
    const c = cropPicture(pic, { x: 2, y: 3, w: 4, h: 2 }, 1);
    expect(c).toMatchObject({ width: 4, height: 2, x: 2, y: 3, scale: 1 });
    expect([...c.data]).toEqual([32, 33, 34, 35, 42, 43, 44, 45]);
  });
  it('enlarges it', () => {
    const c = cropPicture(pic, { x: 2, y: 3, w: 4, h: 2 }, 2);
    expect(c).toMatchObject({ width: 8, height: 4 });
    expect(c.data[0]).toBe(32);
  });
  it('keeps to the picture when the box runs off its side', () => {
    const c = cropPicture(pic, { x: -5, y: 8, w: 8, h: 8 }, 1);
    expect(c).toMatchObject({ x: 0, y: 8, width: 3, height: 2 });
  });
});

describe('shrinkPicture', () => {
  it('averages the pixels each new pixel covers', () => {
    const pic = { data: Uint8Array.from([0, 100, 10, 10, 100, 200, 10, 10, 50, 50, 0, 0, 50, 50, 0, 80]), width: 4, height: 4 };
    expect(shrinkPicture(pic, 0.5)).toEqual({ data: Uint8Array.from([100, 10, 50, 20]), width: 2, height: 2 });
  });
});

describe('turning a picture upside down', () => {
  const pic = { data: Uint8Array.from([1, 2, 3, 4, 5, 6]), width: 3, height: 2 };
  it('reverses it', () => {
    expect(turnPicture(pic, 180)).toMatchObject({ data: Uint8Array.from([6, 5, 4, 3, 2, 1]), width: 3, height: 2 });
  });
  it('puts a box found in the turned picture back where it is in the upright one', () => {
    const b = unturnBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.1 }, 180);
    expect(b.x).toBeCloseTo(0.6);
    expect(b.y).toBeCloseTo(0.7);
    expect(b).toMatchObject({ w: 0.3, h: 0.1 });
  });
});
