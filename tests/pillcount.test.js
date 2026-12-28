import { describe, it, expect } from 'vitest';
import { countPills, unitArea, otsu } from '../src/lib/pillcount.js';

/** A tray picture: plain background with discs drawn on it, plus a little noise. */
function tray({ width = 400, height = 300, bg = [40, 60, 110], pill = [240, 240, 235], discs = [], noise = 6 }) {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 2 * noise;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = discs.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r);
      const c = inside ? pill : bg;
      const i = (y * width + x) * 4;
      data[i] = c[0] + rnd();
      data[i + 1] = c[1] + rnd();
      data[i + 2] = c[2] + rnd();
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

const grid = (cols, rows, r = 12, gap = 40, x0 = 40, y0 = 40) => {
  const out = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push([x0 + i * gap, y0 + j * gap, r]);
  return out;
};

describe('countPills', () => {
  it('counts separated white tablets on a dark tray', () => {
    const r = countPills(tray({ discs: grid(8, 5) }));
    expect(r.count).toBe(40);
    expect(r.blobs).toHaveLength(40);
    expect(r.warnings).toEqual([]);
  });

  it('counts dark tablets on a light tray', () => {
    const r = countPills(tray({ bg: [235, 235, 230], pill: [120, 40, 40], discs: grid(6, 4) }));
    expect(r.count).toBe(24);
  });

  it('counts a touching pair as two and says so', () => {
    const discs = [...grid(6, 3), [300, 220, 12], [322, 220, 12]];
    const r = countPills(tray({ discs }));
    expect(r.count).toBe(20);
    expect(r.blobs).toHaveLength(19);
    expect(r.warnings.join(' ')).toMatch(/touching/);
  });

  it('returns zero for an empty tray', () => {
    const r = countPills(tray({ discs: [] }));
    expect(r.count).toBe(0);
    expect(r.warnings[0]).toMatch(/Nothing stands out/);
  });

  it('ignores specks much smaller than a tablet', () => {
    const r = countPills(tray({ discs: [...grid(5, 3, 14), [330, 250, 3]] }));
    expect(r.count).toBe(15);
  });

  it('reports blob positions in the coordinates of a large photo', () => {
    const r = countPills(tray({ width: 1600, height: 1200, discs: [[400, 300, 50], [1200, 900, 50]], noise: 0 }));
    expect(r.count).toBe(2);
    const xs = r.blobs.map((b) => Math.round(b.x / 100)).sort((a, b) => a - b);
    expect(xs).toEqual([4, 12]);
  });

  it('warns when a tablet is cut off by the edge', () => {
    const r = countPills(tray({ discs: [...grid(4, 3), [200, 299, 12]] }));
    expect(r.warnings.join(' ')).toMatch(/cut off/);
  });

  it('says so when the tray itself was taken for a tablet', () => {
    // A light tray on a dark counter with the counter showing all round: the tray is the one big object.
    const r = countPills(tray({ discs: [[200, 150, 120]] }));
    expect(r.warnings.join(' ')).toMatch(/fills the whole photo/);
  });

  it('gives the same count for the same tray photographed larger', () => {
    const small = countPills(tray({ discs: grid(6, 4) }));
    const big = countPills(tray({ width: 1600, height: 1200, discs: grid(6, 4, 48, 160, 160, 160), noise: 0 }));
    expect(small.count).toBe(24);
    expect(big.count).toBe(24);
    expect(big.radius).toBeGreaterThan(small.radius * 3);
  });
});

describe('helpers', () => {
  it('unitArea takes the single-pill size when clumps are present', () => {
    expect(unitArea([100, 102, 98, 101, 205, 310])).toBeGreaterThanOrEqual(98);
    expect(unitArea([100, 102, 98, 101, 205, 310])).toBeLessThanOrEqual(102);
  });
  it('otsu splits two clear groups', () => {
    const t = otsu(Uint8Array.from([...Array(50).fill(10), ...Array(50).fill(200)]));
    expect(t).toBeGreaterThanOrEqual(10);
    expect(t).toBeLessThan(200);
  });
});
