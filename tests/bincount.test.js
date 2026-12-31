import { describe, it, expect } from 'vitest';
import { readEstimate, parStatus, rangeText, unitWord, newBinCount, latestCounts, binHint, reorderList, reorderRows, stockRows, stockTally, stockCsvRows, readShelfEstimate, shelfExampleNote } from '../src/lib/bincount.js';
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

describe('reorderList', () => {
  const now = new Date('2026-12-29T18:00:00Z');
  const at = (daysAgo) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  const bins = [
    { id: 'a', code: 'A-01', name: 'Saline', par: 12, unit: 'bag', location_id: 'L1', item_no: '1549997' },
    { id: 'b', code: 'A-02', name: 'Half saline', par: 16, unit: 'bag', location_id: 'L1' },
    { id: 'c', code: 'A-03', name: 'Bicarb', par: 10, unit: 'vial', location_id: 'L1' },
    { id: 'd', code: 'B-01', name: 'Syringes', par: 4, unit: 'box', location_id: 'L2' },
    { id: 'e', code: 'B-02', name: 'Overstock', par: null, unit: 'each', location_id: 'L2' },
    { id: 'f', code: 'B-03', name: 'Heparin', par: 6, unit: 'bag', location_id: 'L2' },
    { id: 'g', code: 'B-04', name: 'Mannitol', par: 5, unit: 'bag', location_id: 'L2' },
  ];
  const onHand = {
    a: { bin_id: 'a', qty: 14, low: 12, high: 18, method: 'photo', counted_at: at(1) },
    b: { bin_id: 'b', qty: 14, low: 12, high: 18, method: 'photo', counted_at: at(1) },
    c: { bin_id: 'c', qty: 7, method: 'hand', counted_at: at(2), counted_by_name: 'A', note: 'two expired' },
    f: { bin_id: 'f', qty: 2, method: 'hand', counted_at: at(20) },
    g: { bin_id: 'g', qty: 3, low: 2, high: 4, method: 'photo', counted_at: at(0.1) },
  };
  it('sorts bins into what to order, what to count by hand, and what was not counted', () => {
    const l = reorderList(bins, onHand, { maxAgeDays: 7, now });
    expect(l.reorder.map((r) => [r.bin.code, r.order])).toEqual([['A-03', 3], ['B-04', 2]]);
    expect(l.check.map((r) => [r.bin.code, r.orderMost])).toEqual([['A-02', 4]]);
    expect(l.uncounted.map((r) => [r.bin.code, r.count?.qty ?? null])).toEqual([['B-01', null], ['B-03', 2]]);
    expect(l.noPar.map((r) => r.bin.code)).toEqual(['B-02']);
    expect(l.ok).toBe(1);
  });
  it('uses a count of any age when asked, and keeps to one place', () => {
    expect(reorderList(bins, onHand, { now }).reorder.map((r) => r.bin.code)).toEqual(['A-03', 'B-03', 'B-04']);
    const l = reorderList(bins, onHand, { locationId: 'L2', maxAgeDays: 7, now });
    expect([l.reorder.length, l.check.length, l.uncounted.length, l.noPar.length, l.ok]).toEqual([1, 0, 2, 1, 0]);
  });
  it('lays the list out for a spreadsheet', () => {
    const rows = reorderRows(reorderList(bins, onHand, { maxAgeDays: 7, now }), (id) => ({ L1: 'IV room', L2: 'Cart' })[id] ?? '');
    expect(rows[0].slice(0, 10)).toEqual(['Status', 'Location', 'Bin', 'Contents', 'Item number', 'On hand', 'Could be', 'PAR', 'Unit', 'Order']);
    expect(rows.slice(1).map((r) => [r[0], r[2], r[5], r[6], r[7], r[9]])).toEqual([
      ['Reorder', 'A-03', 7, '', 10, 3],
      ['Reorder', 'B-04', 3, '2 to 4', 5, 2],
      ['Count by hand', 'A-02', 14, '12 to 18', 16, '0 to 4'],
      ['Not counted', 'B-01', '', '', 4, ''],
      ['Count is old', 'B-03', 2, '', 6, ''],
    ]);
    expect(rows[1].slice(10)).toEqual(['counted by hand', onHand.c.counted_at, 'A', 'two expired']);
  });
});

describe('what is in stock', () => {
  const now = new Date('2026-12-29T15:00:00Z');
  const bins = [
    { id: 'a', code: 'V-01', name: 'MMR vaccine', location_id: 'L1', par: 20, unit: 'box', per_pack: 10, lot: 'Y123', expiry: '2027-01-31' },
    { id: 'b', code: 'V-02', name: 'Varicella', location_id: 'L1', par: 5, unit: 'each', expiry: '2026-12-01' },
    { id: 'c', code: 'C-01', name: 'Saline flush', location_id: 'L2', par: null, unit: 'each', item_no: '046953' },
    { id: 'd', code: 'C-02', name: 'Heparin', location_id: 'L2', par: 4, unit: 'vial', expiry: '2028-01-01' },
  ];
  const onHand = {
    a: { qty: 36, method: 'hand', counted_at: '2026-12-29T10:00:00Z' },
    b: { qty: 2, method: 'hand', counted_at: '2026-12-10T10:00:00Z' },
    d: { qty: 4, low: 2, high: 6, method: 'photo', counted_at: '2026-12-28T10:00:00Z' },
  };
  it('gives every bin with its status, total and expiry', () => {
    const rows = stockRows(bins, onHand, { now });
    expect(rows.map((r) => [r.bin.code, r.status, r.total, r.expiry, r.age])).toEqual([
      ['V-01', 'ok', 360, 'soon', 0],
      ['V-02', 'below', null, 'expired', 19],
      ['C-01', 'uncounted', null, '', null],
      ['C-02', 'unsure', null, '', 1],
    ]);
    expect(stockTally(rows)).toEqual({ bins: 4, below: 1, expiring: 2, expired: 1, old: 2 });
  });
  it('filters by place, words and kind', () => {
    expect(stockRows(bins, onHand, { now, locationId: 'L2' }).map((r) => r.bin.code)).toEqual(['C-01', 'C-02']);
    expect(stockRows(bins, onHand, { now, query: 'mmr y123' }).map((r) => r.bin.code)).toEqual(['V-01']);
    expect(stockRows(bins, onHand, { now, query: '046953' }).map((r) => r.bin.code)).toEqual(['C-01']);
    expect(stockRows(bins, onHand, { now, only: 'below' }).map((r) => r.bin.code)).toEqual(['V-02']);
    expect(stockRows(bins, onHand, { now, only: 'expiring' }).map((r) => r.bin.code)).toEqual(['V-01', 'V-02']);
    expect(stockRows(bins, onHand, { now, only: 'uncounted' }).map((r) => r.bin.code)).toEqual(['C-01']);
    expect(stockRows(bins, onHand, { now, only: 'old' }).map((r) => r.bin.code)).toEqual(['V-02', 'C-01']);
  });
  it('makes spreadsheet rows', () => {
    const rows = stockCsvRows(stockRows(bins, onHand, { now }), (id) => ({ L1: 'Fridge', L2: 'Cart' })[id]);
    expect(rows[1].slice(0, 12)).toEqual(['Fridge', 'V-01', 'MMR vaccine', '', 36, 'box', 10, 360, 20, 'OK', 'Y123', '2027-01-31']);
    expect(rows[4][9]).toBe('Count by hand');
    expect(rows[4][13]).toBe('2 to 6');
  });
});

describe('a shelf counted from one photo', () => {
  const pockets = [{ id: 'a', code: '02-01/1', name: 'Cathflo', unit: 'box' }, { id: 'b', code: '02-01/2', name: 'Ascor', unit: 'box' }, { id: 'c', code: '02-01/3', name: 'Elitek', unit: 'vial' }];
  it('lines the answers up with the pockets by their number', () => {
    const r = readShelfEstimate({ model: 'm', examples_used: 1, other: 'a bottle', pockets: [
      { n: 2, count: 12, low: 10, high: 14, exact: false, basis: 'two layers' },
      { n: 1, count: 30, low: 30, high: 30, exact: true, basis: '5 rows of 6' },
      { n: 3, count: null, low: null, high: null, exact: false, basis: '', retake: 'covered by a box' },
    ] }, pockets);
    expect(r.estimates.map((e) => e.count)).toEqual([30, 12, null]);
    expect(r.estimates[1]).toMatchObject({ low: 10, high: 14, exact: false, model: 'm', examples: 1 });
    expect(r.estimates[2].retake).toBe('covered by a box');
    expect(r.other).toBe('a bottle');
    expect(r.retake).toBe('');
  });
  it('says so when a pocket was left out or nothing came back', () => {
    const r = readShelfEstimate({ pockets: [{ n: 1, count: 4, low: 4, high: 4, exact: true, basis: '' }] }, pockets);
    expect(r.estimates[1].count).toBeNull();
    expect(r.estimates[1].retake).toMatch(/not found/i);
    expect(readShelfEstimate({ error: 'x' }, pockets).retake).toMatch(/could not be read/);
    expect(readShelfEstimate({ pockets: [], retake: 'Too dark.' }, pockets).retake).toBe('Too dark.');
  });
  it('records what was counted by hand, one pocket after another', () => {
    expect(shelfExampleNote([{ bin: pockets[0], qty: 30, n: 1 }, { bin: pockets[2], qty: 1 }])).toBe('outline 1, 02-01/1 Cathflo: 30 boxes; 02-01/3 Elitek: 1 vial');
    expect(exampleRow({ label: 'Shelf 02-01', quantity: 31, unit: 'each', note: 'x', source: 'bin_count', binId: 'a' })).toMatchObject({ bin_id: 'a', quantity: 31 });
  });
});
