import { describe, it, expect } from 'vitest';
import { readEstimate, parStatus, rangeText, unitWord, newBinCount, latestCounts, binHint } from '../src/lib/bincount.js';
import { exampleRow } from '../src/lib/examples.js';

const bin = { id: 'b1', code: '03-04-02', name: 'Sodium chloride 0.9% 1000 mL', unit: 'bag', par: 12 };

describe('readEstimate', () => {
  it('reads a count with its range', () => {
    expect(readEstimate({ count: 14, low: 12, high: 18, exact: false, basis: 'Two layers.', retake: null, model: 'm', examples_used: 2 }))
      .toEqual({ count: 14, low: 12, high: 18, exact: false, basis: 'Two layers.', retake: null, model: 'm', examples: 2 });
  });
  it('makes an exact count its own range, whatever range came with it', () => {
    expect(readEstimate({ count: 5, low: 3, high: 9, exact: true, basis: '' })).toMatchObject({ count: 5, low: 5, high: 5, exact: true });
  });
  it('keeps the count inside the range and whole', () => {
    expect(readEstimate({ count: 9.6, low: 11, high: 8, exact: false, basis: '' })).toMatchObject({ count: 10, low: 10, high: 10, exact: true });
    expect(readEstimate({ count: 10, low: null, high: null, exact: false, basis: '' })).toMatchObject({ low: 10, high: 10 });
  });
  it('passes on what photo to take when it could not count', () => {
    expect(readEstimate({ count: null, low: null, high: null, exact: false, basis: '', retake: 'Move closer.' })).toMatchObject({ count: null, retake: 'Move closer.' });
    expect(readEstimate(null).count).toBeNull();
  });
  it('reads the answer of a server that has not been updated: only what is visible, no upper end', () => {
    const old = { items: [{ name: 'NS', quantity: 6, quantity_is_exact: false, note: 'May be more behind.' }, { name: 'NS', quantity: 2, quantity_is_exact: true, note: null }], problems: [], examples_used: 1 };
    expect(readEstimate(old)).toMatchObject({ count: 8, low: 8, high: null, exact: false, basis: 'May be more behind.', examples: 1 });
    expect(readEstimate({ items: [{ quantity: 4, quantity_is_exact: true }] })).toMatchObject({ count: 4, low: 4, high: 4, exact: true });
    expect(readEstimate({ items: [], problems: ['The photo shows a floor.'] })).toMatchObject({ count: null, retake: 'The photo shows a floor.' });
  });
});

describe('parStatus', () => {
  it('compares a hand count with PAR: fewer than PAR is below', () => {
    expect(parStatus(12, { qty: 11 })).toBe('below');
    expect(parStatus(12, { qty: 12 })).toBe('ok');
    expect(parStatus(0, { qty: 0 })).toBe('ok');
  });
  it('decides from a photo only when the whole range is on one side', () => {
    expect(parStatus(12, { qty: 8, low: 6, high: 10, method: 'photo' })).toBe('below');
    expect(parStatus(12, { qty: 15, low: 12, high: 18, method: 'photo' })).toBe('ok');
    expect(parStatus(12, { qty: 12, low: 10, high: 14, method: 'photo' })).toBe('unsure');
    expect(parStatus(12, { qty: 11, low: 9, high: 12, method: 'photo' })).toBe('unsure');
  });
  it('with no upper end, enough visible is enough and too few visible is not a verdict', () => {
    expect(parStatus(12, { qty: 13, low: 13, high: null, method: 'photo' })).toBe('ok');
    expect(parStatus(12, { qty: 8, low: 8, high: null, method: 'photo' })).toBe('unsure');
  });
  it('has nothing to say without a PAR or a count', () => {
    expect(parStatus(null, { qty: 3 })).toBe('none');
    expect(parStatus(4, {})).toBe('none');
  });
});

describe('words', () => {
  it('says the range, or nothing when there is none', () => {
    expect(rangeText({ count: 14, low: 12, high: 18 })).toBe('12 to 18');
    expect(rangeText({ qty: 8, low: 8, high: null })).toBe('at least 8');
    expect(rangeText({ qty: 5, low: 5, high: 5 })).toBeNull();
    expect(rangeText({ qty: 5, low: null, high: null })).toBeNull();
  });
  it('names units in the singular and plural', () => {
    expect([unitWord('bag', 1), unitWord('bag', 3), unitWord('box', 2), unitWord('each', 1), unitWord('each', 4)]).toEqual(['bag', 'bags', 'boxes', 'unit', 'units']);
  });
  it('tells an older server what the photo is of', () => {
    expect(binHint(bin)).toContain('03-04-02');
    expect(binHint(bin)).toContain('in bags');
    expect(binHint({ ...bin, name: 'x'.repeat(400) }).length).toBeLessThanOrEqual(300);
  });
});

describe('newBinCount', () => {
  const estimate = { count: 14, low: 12, high: 18, exact: false, basis: '', retake: null, model: 'm', examples: 0 };
  it('keeps an accepted estimate as a photo count with its range', () => {
    expect(newBinCount({ bin, qty: 14, counted: false, estimate })).toMatchObject({ bin_id: 'b1', qty: 14, unit: 'bag', method: 'photo', low: 12, high: 18, ai_qty: 14, ai_model: 'm', _dirty: 'new' });
  });
  it('is a hand count when the person counted or changed the number, and still records what the photo said', () => {
    expect(newBinCount({ bin, qty: 14, counted: true, estimate })).toMatchObject({ method: 'hand', low: null, high: null, ai_qty: 14, ai_low: 12, ai_high: 18 });
    expect(newBinCount({ bin, qty: 16, counted: false, estimate })).toMatchObject({ method: 'hand', qty: 16, ai_qty: 14 });
  });
  it('is a hand count with no photo, or when the photo could not be counted', () => {
    expect(newBinCount({ bin, qty: 3, counted: false })).toMatchObject({ method: 'hand', ai_qty: null, ai_exact: null });
    expect(newBinCount({ bin, qty: 3, counted: false, estimate: { count: null, retake: 'x' } })).toMatchObject({ method: 'hand', ai_qty: null });
  });
  it('refuses a missing or negative number', () => {
    expect(() => newBinCount({ bin, qty: '' })).toThrow(/how many/);
    expect(() => newBinCount({ bin, qty: -1 })).toThrow(/how many/);
    expect(() => newBinCount({ bin: null, qty: 1 })).toThrow(/bin/);
  });
});

describe('latestCounts', () => {
  it('keeps the newest count of each bin', () => {
    const got = latestCounts([
      { id: 1, bin_id: 'a', counted_at: '2026-12-01T10:00:00Z' },
      { id: 2, bin_id: 'a', counted_at: '2026-12-03T10:00:00Z' },
      { id: 3, bin_id: 'b', counted_at: '2026-12-02T10:00:00Z' },
      { id: 4, bin_id: 'a', counted_at: '2026-12-02T10:00:00Z' },
    ]);
    expect([got.a.id, got.b.id]).toEqual([2, 3]);
  });
});

describe('a bin photo as a teaching example', () => {
  it('carries the bin and is counted in the bin\'s own unit', () => {
    expect(exampleRow({ label: 'Bin 03-04-02: NS', quantity: 12, unit: 'bag', source: 'bin_count', aiQuantity: 14, binId: 'b1' }, 'x'))
      .toMatchObject({ bin_id: 'b1', unit: 'bag', source: 'bin_count', ai_quantity: 14, image_path: 'x.jpg' });
  });
  it('leaves the bin out of other examples, and still holds them to packages or single items', () => {
    expect(exampleRow({ label: 'vials', quantity: 3, unit: 'package' }, 'x')).not.toHaveProperty('bin_id');
    expect(() => exampleRow({ label: 'vials', quantity: 3, unit: 'bag' })).toThrow(/Unknown unit/);
  });
});
