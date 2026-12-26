import { describe, it, expect } from 'vitest';
import { cleanReading } from '../src/lib/label.js';

describe('cleanReading', () => {
  it('keeps a good reading', () => {
    expect(cleanReading({ lot: ' AB12C ', expiry: '2027-03-31', expiry_as_printed: 'EXP 03/2027', confidence: 'high', note: null }))
      .toEqual({ lot: 'AB12C', expiry: '2027-03-31', expiry_as_printed: 'EXP 03/2027', confidence: 'high', note: null });
  });
  it('strips the word LOT from the front of a lot number', () => {
    expect(cleanReading({ lot: 'LOT: 4471K' }).lot).toBe('4471K');
    expect(cleanReading({ lot: 'Batch No. X9' }).lot).toBe('X9');
    expect(cleanReading({ lot: 'LOTUS7' }).lot).toBe('LOTUS7'); // a lot that merely starts with those letters is left alone
  });
  it('drops dates that are not real or not in ISO form', () => {
    expect(cleanReading({ expiry: '2027-02-30' }).expiry).toBeNull();
    expect(cleanReading({ expiry: '03/2027' }).expiry).toBeNull();
    expect(cleanReading({ expiry: '1927-03-31' }).expiry).toBeNull();
    expect(cleanReading({ expiry: '2028-02-29' }).expiry).toBe('2028-02-29');
  });
  it('treats a missing or odd reply as nothing read, at low confidence', () => {
    expect(cleanReading(undefined)).toEqual({ lot: null, expiry: null, expiry_as_printed: null, confidence: 'low', note: null });
    expect(cleanReading({ confidence: 'certain' }).confidence).toBe('low');
  });
});
