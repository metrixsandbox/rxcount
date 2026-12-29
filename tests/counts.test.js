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
    expect(expiryReport([], today)).toMatchObject({ rows: [], first: null, next: null, nextRows: [], expired: 0, soon: 0, missing: 0, noExpiry: 0, noLot: 0, checkedFrom: '', checkedTo: '', checkedBy: [] });
  });
  it('writes dates out in full without shifting the day', () => {
    expect(longDate('2027-03-31')).toBe('March 31, 2027');
    expect(longDate('2027-01-01')).toBe('January 1, 2027');
    expect(longDate(null)).toBe('');
  });
});

import { isIsoDate, localDay } from '../src/lib/counts.js';

describe('summarize: lots, people and times', () => {
  const at = (iso) => new Date(iso);
  it('treats a lot typed in small letters or with spaces as the same lot', () => {
    const rows = summarize([
      newEntry({ ...base, lot: 'A1B2', expiry: '2027-01-31' }),
      newEntry({ ...base, lot: ' a1b2 ', expiry: '2027-01-31', qty: 2 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ lot: 'A1B2', qty: 3 });
  });
  it('keeps the same lot with two different expiry dates apart', () => {
    const rows = summarize([newEntry({ ...base, lot: 'A1', expiry: '2027-01-31' }), newEntry({ ...base, lot: 'A1', expiry: '2027-02-28' })]);
    expect(rows).toHaveLength(2);
  });
  it('records who counted each line and when, leaving out voided entries', () => {
    const rows = summarize([
      newEntry({ ...base, lot: 'A1', countedByName: 'Sam' }, at('2026-12-20T15:00:00Z')),
      newEntry({ ...base, lot: 'A1', countedByName: 'Alex' }, at('2026-12-22T15:00:00Z')),
      newEntry({ ...base, lot: 'A1', countedByName: 'Sam' }, at('2026-12-21T15:00:00Z')),
      { ...newEntry({ ...base, lot: 'A1', countedByName: 'Pat' }, at('2026-12-25T15:00:00Z')), voided_at: '2026-12-25T16:00:00Z' },
    ]);
    expect(rows[0].counted_by).toEqual(['Sam', 'Alex']);
    expect(rows[0].earliest).toBe('2026-12-20T15:00:00.000Z');
    expect(rows[0].last).toBe('2026-12-22T15:00:00.000Z');
  });
  it('adds part quantities without rounding noise', () => {
    const rows = summarize([newEntry({ ...base, unit: 'each', qty: 0.1 }), newEntry({ ...base, unit: 'each', qty: 0.2 })]);
    expect(rows[0].qty).toBe(0.3);
  });
});

describe('dates', () => {
  it('knows a real date from a bad one', () => {
    expect(isIsoDate('2027-02-28')).toBe(true);
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2027-02-29')).toBe(false);
    expect(isIsoDate('2027-13-01')).toBe(false);
    expect(isIsoDate('2027-01-31T00:00:00Z')).toBe(false);
    expect(isIsoDate('')).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });
  it('does not flag a value that is not a date', () => {
    const today = new Date(2026, 11, 25);
    expect(expiryFlag('2026-02-30', today)).toBe('');
    expect(expiryFlag('soon', today)).toBe('');
  });
  it('treats a date as good through its own day, whatever the hour', () => {
    expect(expiryFlag('2026-12-25', new Date(2026, 11, 25, 0, 0, 1))).toBe('soon');
    expect(expiryFlag('2026-12-25', new Date(2026, 11, 25, 23, 59, 59))).toBe('soon');
    expect(expiryFlag('2026-12-25', new Date(2026, 11, 26, 0, 0, 1))).toBe('expired');
    expect(expiryFlag('2027-03-25', new Date(2026, 11, 25))).toBe('soon'); // exactly 90 days
    expect(expiryFlag('2027-03-26', new Date(2026, 11, 25))).toBe('');
  });
  it('gives the day where the phone is, not the UTC day', () => {
    expect(localDay(new Date(2026, 11, 25, 23, 30).toISOString())).toBe('2026-12-25');
    expect(localDay(new Date(2026, 11, 25, 0, 30).toISOString())).toBe('2026-12-25');
    expect(localDay('rubbish')).toBe('');
  });
  it('writes short dates, and hands back what is not a date unchanged', () => {
    expect(longDate('2027-03-31', 'short')).toBe('Mar 31, 2027');
    expect(longDate('2027-02-30')).toBe('2027-02-30');
  });
});

describe('expiryReport: what goes on the sheet', () => {
  const row = (name, expiry, extra = {}) => ({ name, expiry, lot: 'L1', strength: '', qty: 1, ...extra });
  const today = new Date(2026, 11, 25);
  it('posts the first date that has not passed, and still counts what has expired', () => {
    const r = expiryReport([row('old', '2026-11-30'), row('today', '2026-12-25'), row('later', '2027-06-30')], today);
    expect(r.first.name).toBe('old');
    expect(r.next.name).toBe('today');
    expect(r.expired).toBe(1);
    expect(r.soon).toBe(1);
  });
  it('has no next date when everything dated has expired', () => {
    const r = expiryReport([row('old', '2026-11-30'), row('undated', null)], today);
    expect(r.next).toBeNull();
    expect(r.nextRows).toEqual([]);
  });
  it('lists every line that shares the first date', () => {
    const r = expiryReport([row('b', '2027-01-31'), row('a', '2027-01-31', { lot: 'L2' }), row('c', '2027-02-28')], today);
    expect(r.nextRows.map((x) => x.name)).toEqual(['a', 'b']);
  });
  it('keeps lines with no expiry or a bad one, at the end, and counts them', () => {
    const r = expiryReport([row('bad', '2027-02-30'), row('none', null), row('good', '2027-01-31'), row('nolot', '2027-03-31', { lot: null })], today);
    expect(r.rows.map((x) => x.name)).toEqual(['good', 'nolot', 'bad', 'none']);
    expect(r.next.name).toBe('good');
    expect(r).toMatchObject({ noExpiry: 2, noLot: 1, missing: 3 });
  });
  it('leaves off lines counted as zero', () => {
    const r = expiryReport([row('gone', '2026-12-26', { qty: 0 }), row('here', '2027-01-31')], today);
    expect(r.rows.map((x) => x.name)).toEqual(['here']);
    expect(r.next.name).toBe('here');
  });
  it('does not reorder the list it was given', () => {
    const rows = [row('z', '2028-01-01'), row('a', '2027-01-01')];
    expiryReport(rows, today);
    expect(rows.map((x) => x.name)).toEqual(['z', 'a']);
  });
  it('says when the lines were counted and by whom', () => {
    const first = new Date(2026, 11, 20, 23, 30).toISOString(), last = new Date(2026, 11, 22, 0, 15).toISOString();
    const r = expiryReport([
      row('a', '2027-01-31', { earliest: first, last: first, counted_by: ['Sam'] }),
      row('b', '2027-02-28', { earliest: last, last, counted_by: ['Alex', 'Sam'] }),
    ], today);
    expect(r).toMatchObject({ checkedFrom: '2026-12-20', checkedTo: '2026-12-22', checkedBy: ['Sam', 'Alex'] });
  });
  it('works from real entries end to end, ignoring voided ones', () => {
    const e = [
      newEntry({ ...base, lot: 'A1', expiry: '2027-06-30', countedByName: 'Sam' }),
      newEntry({ ...base, lot: 'B2', expiry: '2027-01-31', countedByName: 'Sam' }),
      { ...newEntry({ ...base, lot: 'C3', expiry: '2026-12-26' }), voided_at: '2026-12-25T00:00:00Z' },
    ];
    const r = expiryReport(summarize(e, {}, { L1: 'Cart 1' }), today);
    expect(r.rows.map((x) => x.lot)).toEqual(['B2', 'A1']);
    expect(r.next.expiry).toBe('2027-01-31');
    expect(r.checkedBy).toEqual(['Sam']);
  });
});

describe('csv details', () => {
  it('has one column per heading, with lot, expiry and who counted', () => {
    const rows = summarize([newEntry({ ...base, lot: 'A1', expiry: '2027-01-31', countedByName: 'Sam' })], {}, { L1: 'Cart 1' });
    const [head, line, end] = summaryCsv(rows).split('\r\n');
    expect(head.split(',')).toHaveLength(13);
    expect(line.split(',')).toHaveLength(13);
    expect(line).toContain(',A1,2027-01-31,1,package,1,');
    expect(line.endsWith(',Sam')).toBe(true);
    expect(end).toBe('');
  });
  it('quotes line breaks and quote marks, and disarms formulas hidden behind spaces or tabs', () => {
    const cell = (description) => summaryCsv(summarize([newEntry({ ...base, ndc11: null, description })])).split('\r\n').slice(1).join('\r\n');
    expect(cell('two\nlines')).toContain('"two\nlines"');
    expect(cell('say "hi"')).toContain('"say ""hi"""');
    expect(cell(' =1+1')).toContain(`,' =1+1,`);
    expect(cell('\t=1+1')).toContain(`,'\t=1+1,`);
    expect(cell('@SUM(A1)')).toContain(`,'@SUM(A1),`);
    expect(cell('-2+3')).toContain(`,'-2+3,`);
  });
  it('leaves plain negative numbers and ordinary text alone', () => {
    const rows = [{ location: '', ndc11: null, name: 'saline', strength: '', form: '', package_description: '', lot: '-5', expiry: null, qty: 2, unit: 'each', entries: 1, last: '' }];
    expect(summaryCsv(rows).split('\r\n')[1]).toBe(',,saline,,,,-5,,2,each,1,,');
  });
});
