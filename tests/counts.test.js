import { describe, it, expect } from 'vitest';
import { newEntry, summarize, summaryCsv, expiryFlag } from '../src/lib/counts.js';

const base = { sessionId: 's1', locationId: 'L1', ndc11: '00409490234', qty: 1, unit: 'package', method: 'scan' };

describe('newEntry', () => {
  it('makes an unsent entry with its own id', () => {
    const a = newEntry(base), b = newEntry(base);
    expect(a.id).not.toBe(b.id);
    expect(a._dirty).toBe('new');
    expect(a.voided_at).toBeNull();
  });
  it('refuses bad quantities and entries with nothing to name them', () => {
    expect(() => newEntry({ ...base, qty: -1 })).toThrow();
    expect(() => newEntry({ ...base, qty: 'abc' })).toThrow();
    expect(() => newEntry({ ...base, ndc11: null })).toThrow();
    expect(() => newEntry({ ...base, unit: 'box' })).toThrow();
  });
});

describe('summarize', () => {
  const items = { '00409490234': { name: 'etomidate', strength: '2 mg/mL', form: 'injection' } };
  const locs = { L1: 'Main shelves', L2: 'Fridge' };
  it('adds entries for the same drug, lot and place, and leaves out voided ones', () => {
    const e = [
      newEntry({ ...base, lot: 'A1', expiry: '2027-01-31', qty: 2 }),
      newEntry({ ...base, lot: 'A1', expiry: '2027-01-31', qty: 3 }),
      { ...newEntry({ ...base, lot: 'A1', expiry: '2027-01-31', qty: 50 }), voided_at: '2026-12-25T00:00:00Z' },
    ];
    const rows = summarize(e, items, locs);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ qty: 5, entries: 2, name: 'etomidate', location: 'Main shelves' });
  });
  it('keeps lots, units and locations apart', () => {
    const e = [
      newEntry({ ...base, lot: 'A1' }),
      newEntry({ ...base, lot: 'B2' }),
      newEntry({ ...base, lot: 'A1', unit: 'each', qty: 7 }),
      newEntry({ ...base, lot: 'A1', locationId: 'L2' }),
    ];
    expect(summarize(e, items, locs)).toHaveLength(4);
  });
  it('groups entries with no NDC by description', () => {
    const e = [
      newEntry({ ...base, ndc11: null, description: 'Compounded magic mouthwash' }),
      newEntry({ ...base, ndc11: null, description: 'compounded magic mouthwash', qty: 2 }),
    ];
    const rows = summarize(e, items, locs);
    expect(rows).toHaveLength(1);
    expect(rows[0].qty).toBe(3);
  });
});

describe('csv and expiry', () => {
  it('quotes commas and disarms formulas', () => {
    const rows = summarize([newEntry({ ...base, ndc11: null, description: '=HYPERLINK("x"), bad' })], {}, { L1: 'A, B' });
    const csv = summaryCsv(rows);
    expect(csv).toContain('"A, B"');
    expect(csv).toContain(`"'=HYPERLINK(""x""), bad"`);
    expect(csv.split('\r\n')[0]).toMatch(/^Location,NDC,Name/);
  });
  it('flags expired and soon-to-expire dates', () => {
    const today = new Date(2026, 11, 25);
    expect(expiryFlag('2026-12-01', today)).toBe('expired');
    expect(expiryFlag('2027-02-01', today)).toBe('soon');
    expect(expiryFlag('2028-02-01', today)).toBe('');
    expect(expiryFlag(null, today)).toBe('');
  });
});

import { expiryReport, longDate } from '../src/lib/counts.js';

describe('expiryReport', () => {
  const row = (name, expiry, lot = 'L1') => ({ name, expiry, lot, strength: '' });
  const today = new Date(2026, 11, 25);
  it('orders by expiry, soonest first, with undated rows last', () => {
    const r = expiryReport([row('epinephrine', '2027-06-30'), row('atropine', null), row('amiodarone', '2027-01-31'), row('adenosine', '2027-01-31')], today);
    expect(r.rows.map((x) => x.name)).toEqual(['adenosine', 'amiodarone', 'epinephrine', 'atropine']);
    expect(r.first.name).toBe('adenosine');
  });
  it('counts expired lines and lines missing a lot or expiry', () => {
    const r = expiryReport([row('a', '2026-11-30'), row('b', '2027-01-31', null), row('c', null)], today);
    expect(r.expired).toBe(1);
    expect(r.missing).toBe(2);
  });
  it('copes with an empty list', () => {
    expect(expiryReport([], today)).toEqual({ rows: [], first: null, expired: 0, missing: 0 });
  });
  it('writes dates out in full without shifting the day', () => {
    expect(longDate('2027-03-31')).toBe('March 31, 2027');
    expect(longDate('2027-01-01')).toBe('January 1, 2027');
    expect(longDate(null)).toBe('');
  });
});
