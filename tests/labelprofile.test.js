import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { emptyProfile, maskOf, fitToMask, learnLot, learnRead, readWithProfile, learnedOrder, trustedMasks, combine, accuracy, describeProfile, foldLookalikes } from '../src/lib/labelprofile.js';
import { findLotExpiry, bareDates } from '../src/lib/lotexpiry.js';

// The reader judges dates against today, so the tests pin today.
beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-28T12:00:00'));
});
afterAll(() => vi.useRealTimers());

const taught = (...lots) => lots.reduce((p, l) => learnLot(p, l), emptyProfile());

describe('lot shapes', () => {
  it('describes a lot by letters and digits', () => {
    expect(maskOf('ab12c')).toBe('AA99A');
    expect(maskOf('4471K-2')).toBe('9999A-9');
  });
  it('fits a misread lot to a shape by swapping look-alikes only', () => {
    expect(fitToMask('BO158', 'A9999')).toBe('B0158');
    expect(fitToMask('8O158', 'A9999')).toBe('B0158');
    expect(fitToMask('AB12C', 'AA99A')).toBe('AB12C');
    expect(fitToMask('AB1XC', 'AA99A')).toBeNull(); // X is not a look-alike of any digit
    expect(fitToMask('AB12', 'AA99A')).toBeNull();
  });
  it('trusts a shape only after seeing it twice', () => {
    expect(trustedMasks(taught('AB1234'))).toEqual([]);
    expect(trustedMasks(taught('AB1234', 'CD5678'))).toEqual(['AA9999']);
  });
});

describe('readWithProfile', () => {
  it('reads the same as before when nothing has been learned', () => {
    const r = readWithProfile('LOT AB12C EXP 03/2027', emptyProfile());
    expect(r).toMatchObject({ lot: 'AB12C', expiry: '2027-03-31', learned: false });
  });
  it('corrects look-alike characters once the lot shape is known', () => {
    const r = readWithProfile('LOT BO158 EXP 03/2027', taught('B0158', 'C2291'));
    expect(r.lot).toBe('B0158');
    expect(r.learned).toBe(true);
    expect(r.note).toMatch(/changed to B0158/);
  });
  it('leaves the lot alone when lots of that length come in more than one shape', () => {
    expect(readWithProfile('LOT BO158', taught('B0158', 'C2291', 'AB12C', 'XY34Z')).lot).toBe('BO158');
  });
  it('leaves a lot alone when it cannot be made to fit', () => {
    expect(readWithProfile('LOT 7H22A', taught('B0158', 'C2291')).lot).toBe('7H22A');
  });
  it('finds a lot with no LOT beside it, by shape', () => {
    const p = learnRead(taught('KL4471', 'KM5520'), { text: 'KN6001\n03/2027', filled: { lot: null, expiry: null }, lot: 'KN6001', expiry: '2027-03-31' });
    const r = readWithProfile('ONDANSETRON 4 MG\nKP7310\n09/2027', p);
    expect(r.lot).toBe('KP7310');
    expect(r.expiry).toBe('2027-09-30');
    expect(r.learned).toBe(true);
  });
  it('does not guess a lot when two pieces of text fit the shape', () => {
    expect(readWithProfile('KP7310 KQ8100', taught('KL4471', 'KM5520')).lot).toBeNull();
  });
});

describe('learning date order', () => {
  it('settles an ambiguous date after one confirmed label', () => {
    const text = 'LOT 99A1 EXP 05/06/27';
    expect(findLotExpiry(text).expiry).toBeNull();
    const p = learnRead(emptyProfile(), { text, filled: { lot: '99A1', expiry: null }, lot: '99A1', expiry: '2027-05-06' });
    expect(learnedOrder(p)).toBe('MDY');
    const r = readWithProfile('LOT 77B2 EXP 03/04/28', p);
    expect(r.expiry).toBe('2028-03-04');
    expect(r.note).toMatch(/month\/day/);
  });
  it('learns day-first, and gives up if the labels disagree', () => {
    let p = learnRead(emptyProfile(), { text: 'EXP 06/05/27', filled: {}, lot: null, expiry: '2027-05-06' });
    expect(learnedOrder(p)).toBe('DMY');
    p = learnRead(p, { text: 'EXP 05/06/27', filled: {}, lot: null, expiry: '2027-05-06' });
    expect(learnedOrder(p)).toBeNull();
    expect(readWithProfile('EXP 03/04/28', p).expiry).toBeNull();
  });
});

describe('labels with no EXP', () => {
  it('finds dates but skips manufacturing dates and NDCs', () => {
    expect(bareDates('NDC 0409-4902-34\nMFG 01/2025\n03/2027\nStore at 20-25 C').map((d) => d.expiry)).toEqual(['2027-03-31']);
  });
  it('uses a lone date only after learning that this manufacturer prints it bare', () => {
    const text = 'AB1234\n03/2027';
    expect(readWithProfile(text, emptyProfile()).expiry).toBeNull();
    const p = learnRead(emptyProfile(), { text, filled: { lot: null, expiry: null }, lot: 'AB1234', expiry: '2027-03-31' });
    expect(p.bare).toEqual({ lot: 1, expiry: 1 });
    expect(readWithProfile('CD5678\n11/2028', p).expiry).toBe('2028-11-30');
  });
  it('will not choose between two different dates', () => {
    const p = { ...emptyProfile(), bare: { lot: 0, expiry: 1 } };
    expect(readWithProfile('03/2027 04/2028', p).expiry).toBeNull();
  });
});

describe('keeping score', () => {
  it('counts reads and the ones that needed no correction', () => {
    let p = learnRead(emptyProfile(), { text: 'LOT A1 EXP 03/2027', filled: { lot: 'A1', expiry: '2027-03-31' }, lot: 'A1', expiry: '2027-03-31' });
    p = learnRead(p, { text: 'LOT A2 EXP 03/2027', filled: { lot: 'A2', expiry: '2027-03-31' }, lot: 'A7', expiry: '2027-03-31' });
    expect(p).toMatchObject({ reads: 2, clean: 1 });
  });
  it('does not change the profile it was given', () => {
    const p = emptyProfile();
    learnRead(p, { text: '', filled: {}, lot: 'A1', expiry: null });
    expect(p).toEqual(emptyProfile());
  });
  it('prefers the product’s own lot shapes over the manufacturer’s', () => {
    const c = combine(taught('AB12', 'CD34'), { ...taught('999999', '888888'), order: { MDY: 2, DMY: 0 } });
    expect(trustedMasks(c)).toEqual(['AA99']);
    expect(learnedOrder(c)).toBe('MDY');
    expect(trustedMasks(combine(taught('AB12'), taught('999999', '888888')))).toEqual(['999999']);
  });
  it('compares recent reads with the first ones', () => {
    expect(accuracy('')).toMatchObject({ total: 0, recent: null, first: null });
    expect(accuracy('1101')).toMatchObject({ total: 4, recent: 75, first: null });
    expect(accuracy('0'.repeat(10) + '1'.repeat(30), 10)).toMatchObject({ recent: 100, first: 0 });
  });
});

describe('saying what was learned', () => {
  it('says nothing until something would change a reading', () => {
    expect(describeProfile(emptyProfile())).toBeNull();
    expect(describeProfile(undefined)).toBeNull();
    expect(describeProfile(taught('AB1234'))).toBeNull(); // one lot is not yet a format
  });
  it('describes lot formats, date order and bare dates in plain words', () => {
    expect(describeProfile(taught('AB1234', 'CD5678'))).toBe('Learned for this manufacturer: lots look like 2 letters, 4 digits.');
    expect(describeProfile(taught('4471K-2', '5520M-1'))).toMatch(/4 digits, 1 letter, -, 1 digit/);
    const p = { ...taught('AB1234', 'CD5678'), order: { MDY: 1, DMY: 0 }, bare: { lot: 0, expiry: 1 } };
    expect(describeProfile(p)).toBe('Learned for this manufacturer: lots look like 2 letters, 4 digits; dates in numbers are month first; the expiry is printed without “EXP”.');
  });
});

describe('reading with today given', () => {
  it('passes today through to the date check', () => {
    expect(readWithProfile('EXP 03/2021', emptyProfile()).expiry).toBeNull();
    expect(readWithProfile('EXP 03/2021', emptyProfile(), { today: new Date('2022-01-01') }).expiry).toBe('2021-03-31');
  });
  it('folds look-alikes for comparing two readings of a lot', () => {
    expect(foldLookalikes('BO158')).toBe(foldLookalikes('B0158'));
    expect(foldLookalikes('AB12C')).not.toBe(foldLookalikes('AB13C'));
  });
});

// Recognised text from real package photos (trimmed); the photo is named in each case.
describe('real labels, read as the scanner reads them', () => {
  const cartridge = 'Buprenorphine\nPAA146018\n1mL Single-dose Carpuject™\nNDC 0409-2012-03\nmg base/mL\nHJ3965\nPROTECT FROM LIGHT\nHospira\n2024/09\n{'; // cartons-06
  const other = '20 mg/4 mL (5 eo\nPAA135671\nNDC 0409-2339-24\nHospira\nHJ?5bb\nUISUiDuies by\n5%, i 50045 USA\n2025/05\nSS'; // cartons-07
  it('with nothing learned, reads the bare lot and offers the bare date only while it is in the future', () => {
    expect(readWithProfile(cartridge, null, { today: new Date('2024-01-15') })).toMatchObject({ lot: 'HJ3965', expiry: '2024-09-30', learned: false });
    const now = readWithProfile(cartridge, null); // today is 2026-12-28
    expect(now).toMatchObject({ lot: 'HJ3965', expiry: null, expiry_as_printed: '2024/09' });
    expect(now.note).toMatch(/in the past/);
  });
  it('learns from a saved read that the expiry is printed bare, and then reads expired stock too', () => {
    const p = learnRead(emptyProfile(), { text: cartridge, filled: { lot: 'HJ3965', expiry: null }, lot: 'HJ3965', expiry: '2024-09-30' });
    expect(p.bare.expiry).toBe(1);
    const r = readWithProfile(cartridge, p);
    expect(r).toMatchObject({ lot: 'HJ3965', expiry: '2024-09-30', learned: true });
    expect(r.note).not.toMatch(/in the past/);
  });
  it('does not take the label code for the lot once the lot shape is known', () => {
    const p = taught('HJ3965', 'HJ7566');
    expect(readWithProfile(other, p, { today: new Date('2024-01-15') })).toMatchObject({ lot: null, expiry: '2025-05-31' });
  });
  it('does not count part of an NDC or a captioned manufacturing date as a bare expiry', () => {
    expect(bareDates('NDC 0409-2012-03\nMFG.D: 05-2024\nCompounding Date: 7/16/26\n2027/09').map((d) => d.expiry)).toEqual(['2027-09-30']);
  });
  it('does not repair look-alikes in a lot with nothing learned (vials-14: "PG4360" read as "P64360")', () => {
    expect(readWithProfile('LOT\nP64360\nEXP\n2027-NOV', null)).toMatchObject({ lot: 'P64360', expiry: '2027-11-30', learned: false });
  });
});
