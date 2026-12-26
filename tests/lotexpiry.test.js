import { describe, it, expect } from 'vitest';
import { findLotExpiry, parseDate } from '../src/lib/lotexpiry.js';

describe('parseDate', () => {
  const cases = [
    ['2027-03-31', '2027-03-31', true],
    ['2027-03', '2027-03-31', false],
    ['03/2027', '2027-03-31', false],
    ['03/27', '2027-03-31', false],
    ['02-2028', '2028-02-29', false],
    ['MAR 2027', '2027-03-31', false],
    ['MAR27', '2027-03-31', false],
    ['SEPT 2026', '2026-09-30', false],
    ['31 MAR 2027', '2027-03-31', true],
    ['31MAR2027', '2027-03-31', true],
    ['15-JUN-27', '2027-06-15', true],
    ['Mar 31, 2027', '2027-03-31', true],
    ['03/31/2027', '2027-03-31', true],
    ['31/03/2027', '2027-03-31', true],
    ['06/06/27', '2027-06-06', true],
  ];
  for (const [text, expiry, dayPrinted] of cases) {
    it(`reads ${text}`, () => expect(parseDate(text)).toMatchObject({ expiry, dayPrinted }));
  }
  it('will not choose between month-first and day-first', () => {
    expect(parseDate('05/06/27')).toEqual({ ambiguous: true, printed: '05/06/27' });
  });
  it('rejects dates that cannot exist', () => {
    expect(parseDate('13/2027')).toBeNull();
    expect(parseDate('2027-02-30')).toBeNull();
    expect(parseDate('31 FEB 2027')).toBeNull();
    expect(parseDate('hello')).toBeNull();
  });
});

describe('findLotExpiry', () => {
  it('reads a typical carton flap', () => {
    expect(findLotExpiry('NDC 0409-4902-34\nLOT AB12C\nEXP 03/2027\nRx only')).toMatchObject({ lot: 'AB12C', expiry: '2027-03-31', expiry_as_printed: '03/2027', day_was_printed: false });
  });
  it('reads labels with punctuation and other wording', () => {
    expect(findLotExpiry('Lot No.: 4471K-2  Exp. Date: 15 JUN 2028')).toMatchObject({ lot: '4471K-2', expiry: '2028-06-15', day_was_printed: true });
    expect(findLotExpiry('BATCH: X9921\nUSE BY 2027-11')).toMatchObject({ lot: 'X9921', expiry: '2027-11-30' });
    expect(findLotExpiry('LOT/EXP\nLOT 7H22A EXP JAN27')).toMatchObject({ lot: '7H22A', expiry: '2027-01-31' });
  });
  it('reads GS1 text printed beside a barcode', () => {
    expect(findLotExpiry('(01)00304094902340(17)270131(10)AB12C(21)SN0001')).toMatchObject({ lot: 'AB12C', expiry: '2027-01-31', day_was_printed: true });
    expect(findLotExpiry('(17)270300 (10)K55')).toMatchObject({ lot: 'K55', expiry: '2027-03-31', day_was_printed: false });
  });
  it('leaves an ambiguous date blank and says why', () => {
    const r = findLotExpiry('LOT 99A1 EXP 05/06/27');
    expect(r.expiry).toBeNull();
    expect(r.expiry_as_printed).toBe('05/06/27');
    expect(r.note).toMatch(/month first or day first/);
  });
  it('does not take a manufacturing date or a stray date for the expiry', () => {
    expect(findLotExpiry('MFG 01/2025\nLOT 12B').expiry).toBeNull();
    expect(findLotExpiry('Revised 06/2024').expiry).toBeNull();
    expect(findLotExpiry('MFG 01/2025 EXP 01/2028').expiry).toBe('2028-01-31');
  });
  it('does not take ordinary words after "lot" for a lot number', () => {
    expect(findLotExpiry('See lot and expiry on carton').lot).toBeNull();
    expect(findLotExpiry('LOT EXP 03/2027').lot).toBeNull();
  });
  it('finds nothing in nothing', () => {
    expect(findLotExpiry('')).toEqual({ lot: null, expiry: null, expiry_as_printed: null, day_was_printed: false, note: null });
    expect(findLotExpiry(undefined).lot).toBeNull();
  });
  it('reminds the reader about look-alike characters', () => {
    expect(findLotExpiry('LOT B0158').note).toMatch(/look-alike/);
    expect(findLotExpiry('LOT 7H77A').note).toBeNull();
  });
});
