import { describe, it, expect } from 'vitest';
import { candidates10, from11, parseTypedNdc, gs1CheckDigit, ndcFromGtin, hyphen11 } from '../src/lib/ndc.js';
import { parseBarcode, parseYYMMDD, normalize, GS, daysUntil } from '../src/lib/gs1.js';

// Dextrose 50% syringe, Hospira: NDC 0409-4902-34 (4-4-2), 11-digit 00409-4902-34.
const GTIN = '0030409490234' + gs1CheckDigit('0030409490234');

describe('NDC conversions', () => {
  it('gives the three readings of a bare 10-digit NDC', () => {
    expect(candidates10('0409490234')).toEqual([
      { layout: '4-4-2', ndc10: '0409-4902-34', ndc11: '00409490234', product: '0409-4902' },
      { layout: '5-3-2', ndc10: '04094-902-34', ndc11: '04094090234', product: '04094-902' },
      { layout: '5-4-1', ndc10: '04094-9023-4', ndc11: '04094902304', product: '04094-9023' },
    ]);
  });

  it('maps an 11-digit NDC back to each possible 10-digit form', () => {
    expect(from11('00409490234').map((c) => c.ndc10)).toEqual(['0409-4902-34']);
    expect(from11('63323026201').map((c) => c.ndc10)).toEqual(['63323-262-01', '63323-0262-1']);
  });

  it('reads typed NDCs', () => {
    expect(parseTypedNdc('0409-4902-34').candidates).toHaveLength(1);
    expect(parseTypedNdc('0409-4902-34').candidates[0].ndc11).toBe('00409490234');
    expect(parseTypedNdc('00409-4902-34').candidates[0].ndc10).toBe('0409-4902-34');
    expect(parseTypedNdc('0409490234').candidates).toHaveLength(3);
    expect(parseTypedNdc('0409-4902')).toEqual({ kind: 'product', candidates: [{ layout: '4-4', product: '0409-4902' }] });
    expect(parseTypedNdc('dextrose')).toBeNull();
    expect(parseTypedNdc('12-34-56')).toBeNull();
  });

  it('formats 11 digits', () => {
    expect(hyphen11('00409490234')).toBe('00409-4902-34');
  });

  it('computes GS1 check digits', () => {
    expect(gs1CheckDigit('0030409490234')).toBe(GTIN[13]);
    expect(gs1CheckDigit('03600029145')).toBe('2'); // a well-known UPC-A: 036000291452
  });

  it('finds the NDC in a GTIN-14 and a UPC-A', () => {
    expect(ndcFromGtin(GTIN)).toEqual({ ndc10digits: '0409490234', checkOk: true, indicator: '0' });
    const upc = '3' + '0409490234' + gs1CheckDigit('30409490234');
    expect(ndcFromGtin(upc).ndc10digits).toBe('0409490234');
    expect(ndcFromGtin('036000291452')).toBeNull(); // a grocery UPC, not an NDC
  });
});

describe('GS1 barcodes', () => {
  it('reads a DataMatrix with separators', () => {
    const r = parseBarcode(`]d201${GTIN}17271231` + `10AB12C${GS}21SN0001`);
    expect(r).toMatchObject({ source: 'GS1', ndc10digits: '0409490234', gtinCheckOk: true, lot: 'AB12C', serial: 'SN0001' });
    expect(r.expiry).toEqual({ iso: '2027-12-31', dayGiven: true });
    expect(r.warnings).toEqual([]);
  });

  it('reads fields in any order, with the lot last and no trailing separator', () => {
    const r = parseBarcode(`01${GTIN}21XYZ789${GS}1726063010L0T-9`);
    expect(r).toMatchObject({ serial: 'XYZ789', lot: 'L0T-9' });
    expect(r.expiry.iso).toBe('2026-06-30');
  });

  it('accepts the separator substitutes scanners send', () => {
    expect(normalize('10ABC^21DEF')).toBe(`10ABC${GS}21DEF`);
    expect(normalize('10ABC<GS>21DEF')).toBe(`10ABC${GS}21DEF`);
    expect(parseBarcode(`01${GTIN}10ABC^17270101`).expiry.iso).toBe('2027-01-01');
  });

  it('reads the bracketed human-readable form', () => {
    const r = parseBarcode(`(01)${GTIN}(17)270100(10)A1B2(21)99`);
    expect(r).toMatchObject({ lot: 'A1B2', serial: '99', ndc10digits: '0409490234' });
    expect(r.expiry).toEqual({ iso: '2027-01-31', dayGiven: false });
  });

  it('warns when a missing separator may merge lot and serial', () => {
    const r = parseBarcode(`01${GTIN}17271231` + `10AB12C21SN00012345`);
    expect(r.warnings.join(' ')).toMatch(/separator/);
  });

  it('flags a bad check digit', () => {
    const bad = GTIN.slice(0, 13) + ((Number(GTIN[13]) + 1) % 10);
    expect(parseBarcode(`01${bad}17271231`).warnings.join(' ')).toMatch(/check digit/);
  });

  it('reads a UPC-A drug barcode', () => {
    const upc = '3' + '0409490234' + gs1CheckDigit('30409490234');
    expect(parseBarcode(upc)).toMatchObject({ source: 'UPC-A', ndc10digits: '0409490234', gtinCheckOk: true });
  });

  it('returns null for text that is not a barcode', () => {
    expect(parseBarcode('0409-4902-34')).toBeNull();
    expect(parseBarcode('0143-9311-10')).toBeNull(); // starts with "01", the GTIN code
    expect(parseBarcode('01439311 10')).toBeNull();
    expect(parseTypedNdc('0143-9311-10').candidates[0].ndc11).toBe('00143931110');
    expect(parseBarcode('dextrose')).toBeNull();
  });
});

describe('dates', () => {
  it('handles day 00 and rejects bad dates', () => {
    expect(parseYYMMDD('280200')).toEqual({ iso: '2028-02-29', dayGiven: false });
    expect(parseYYMMDD('271332')).toBeNull();
    expect(parseYYMMDD('270230')).toBeNull();
  });
  it('counts days to expiry', () => {
    expect(daysUntil('2027-01-01', new Date(2026, 11, 25))).toBe(7);
    expect(daysUntil('2026-12-01', new Date(2026, 11, 25))).toBe(-24);
  });
});
