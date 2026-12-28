import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { findLotExpiry, parseDate, bareDates, implausible, newVotes, castVote, winner } from '../src/lib/lotexpiry.js';

// The reader judges dates against today, so the tests pin today.
const today = new Date('2026-12-28T12:00:00');
beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(today);
});
afterAll(() => vi.useRealTimers());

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
    ['2027-MAR-31', '2027-03-31', true],
    ['2027 MAR', '2027-03-31', false],
    ['03 2027', '2027-03-31', false],
    ['MARCH 2027', '2027-03-31', false],
    ['DEC. 2027', '2027-12-31', false],
    ['30.11.2027', '2027-11-30', true],
    ['JAN 27 2028', '2028-01-27', true],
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

describe('parseDate strictness', () => {
  it('does not stop in the middle of a run of letters and digits', () => {
    expect(parseDate('03/20Z7')).toBeNull(); // not March 2020
    expect(parseDate('03/27S')).toBeNull();
    expect(parseDate('03/202')).toBeNull();
  });
  it('does not take a number after a month-and-year for the day', () => {
    expect(parseDate('2027-03 10 VIALS')).toMatchObject({ expiry: '2027-03-31', dayPrinted: false, printed: '2027-03' });
    expect(parseDate('03/2027 5 mL')).toMatchObject({ expiry: '2027-03-31', printed: '03/2027' });
  });
  it('needs the same mark between all three parts of a numeric date', () => {
    expect(parseDate('31/03-2027')).toBeNull();
    expect(parseDate('31-03-2027')).toMatchObject({ expiry: '2027-03-31' });
  });
  it('takes only real month names, not words that begin like one', () => {
    expect(parseDate('AUGMENTIN 28')).toBeNull();
    expect(parseDate('MARCAINE 25')).toBeNull();
    expect(parseDate('JANSSEN 27')).toBeNull();
    expect(parseDate('AUGUST 28')).toMatchObject({ expiry: '2028-08-31' });
  });
  it('repairs look-alike characters only when asked, and says so', () => {
    expect(parseDate('O3/2O27')).toBeNull();
    expect(parseDate('O3/2O27', null, { loose: true })).toMatchObject({ expiry: '2027-03-31', printed: 'O3/2O27', repaired: true });
    expect(parseDate('03/20Z7', null, { loose: true })).toMatchObject({ expiry: '2027-03-31', repaired: true });
    expect(parseDate('I5 JUN 2028', null, { loose: true })).toMatchObject({ expiry: '2028-06-15', dayPrinted: true, repaired: true });
    expect(parseDate('150CT2027', null, { loose: true })).toMatchObject({ expiry: '2027-10-15', repaired: true });
    expect(parseDate('10CT2027', null, { loose: true })).toMatchObject({ expiry: '2027-10-01', repaired: true });
    expect(parseDate('JU1 2027', null, { loose: true })).toMatchObject({ expiry: '2027-07-31', repaired: true });
    expect(parseDate('2O27-O3-3I', null, { loose: true })).toMatchObject({ expiry: '2027-03-31', repaired: true });
  });
  it('does not mark a cleanly read date as repaired', () => {
    expect(parseDate('03/2027', null, { loose: true }).repaired).toBeUndefined();
  });
  it('will not turn a word into a number', () => {
    expect(parseDate('IS JUN 2028', null, { loose: true })).toBeNull();
    expect(parseDate('SO/2027', null, { loose: true })).toBeNull();
    expect(parseDate('13/2O27', null, { loose: true })).toBeNull(); // still no month 13
  });
});

describe('dates that cannot be an expiry on a shelf', () => {
  it('judges against today', () => {
    expect(implausible('2027-03-31', today)).toBeNull();
    expect(implausible('2025-06-30', today)).toBeNull(); // expired stock is real and must be read
    expect(implausible('2023-12-31', today)).toBeNull();
    expect(implausible('2023-11-30', today)).toBe('past');
    expect(implausible('2032-12-28', today)).toBeNull();
    expect(implausible('2033-01-31', today)).toBe('future');
  });
  it('leaves the expiry blank and says why', () => {
    const past = findLotExpiry('LOT 7H77A EXP 03/2021');
    expect(past).toMatchObject({ lot: '7H77A', expiry: null, expiry_as_printed: '03/2021' });
    expect(past.note).toMatch(/read as March 2021, which is too far in the past/);
    const future = findLotExpiry('EXP 03/2077');
    expect(future.expiry).toBeNull();
    expect(future.note).toMatch(/too far in the future/);
    expect(findLotExpiry('(17)210131(10)AB12C')).toMatchObject({ lot: 'AB12C', expiry: null, expiry_as_printed: '(17)210131' });
  });
  it('still reads recently expired stock', () => {
    expect(findLotExpiry('EXP 06/2025').expiry).toBe('2025-06-30');
  });
  it('takes today from the option when given', () => {
    expect(findLotExpiry('EXP 03/2021', { today: new Date('2022-01-01') }).expiry).toBe('2021-03-31');
  });
});

describe('label wordings', () => {
  const cases = [
    ['EXP03/2027', null, '2027-03-31'],
    ['EXPJAN27 LOT12345', '12345', '2027-01-31'],
    ['LOT:AB123\nEXP:2027-03', 'AB123', '2027-03-31'],
    ['L0T 77A12 EXP. 2027 MAR', '77A12', '2027-03-31'],
    ['B/N: X9921 USE BEFORE 11-2027', 'X9921', '2027-11-30'],
    ['Batch No.: X9921\nExpiry Date: 30.11.2027', 'X9921', '2027-11-30'],
    ['Exp.Dt: 03/27 B.N. 7781X', '7781X', '2027-03-31'],
    ['EXPIRATION DATE: MARCH 2027', null, '2027-03-31'],
    ['EXP\n\n03/2027\n\nLOT\n\nAB12C', 'AB12C', '2027-03-31'],
    ['[17]270131[10]AB12C', 'AB12C', '2027-01-31'],
    ['Lot Number 4471K EXPIRES 2027/03/31', '4471K', '2027-03-31'],
  ];
  for (const [text, lot, expiry] of cases) {
    it(`reads ${JSON.stringify(text)}`, () => expect(findLotExpiry(text)).toMatchObject({ lot, expiry }));
  }
  it('reads a heading for both with the values after it or on the line below', () => {
    expect(findLotExpiry('LOT EXP\nAB123 03/2027')).toMatchObject({ lot: 'AB123', expiry: '2027-03-31', expiry_as_printed: '03/2027' });
    expect(findLotExpiry('LOT/EXP: AB123 03/2027')).toMatchObject({ lot: 'AB123', expiry: '2027-03-31' });
    expect(findLotExpiry('Lot No. EXP. DATE\n4471K-2 15 JUN 2028')).toMatchObject({ lot: '4471K-2', expiry: '2028-06-15', day_was_printed: true });
    expect(findLotExpiry('EXP/LOT 03/2027 AB123')).toMatchObject({ lot: 'AB123', expiry: '2027-03-31' });
  });
  it('does not find a lot inside other words', () => {
    expect(findLotExpiry('PILOT 12AB').lot).toBeNull();
    expect(findLotExpiry('LOTION 5 ML').lot).toBeNull();
  });
  it('does not take a date for the lot', () => {
    expect(findLotExpiry('LOT 03/2027').lot).toBeNull();
    expect(findLotExpiry('LOT: 2027-03-31').lot).toBeNull();
  });
  it('reads a date with look-alike characters after EXP, and says so', () => {
    const r = findLotExpiry('LOT 7H77A EXP O3/2O27');
    expect(r).toMatchObject({ expiry: '2027-03-31', expiry_as_printed: 'O3/2O27' });
    expect(r.note).toMatch(/look alike .* read as March 2027/);
    expect(findLotExpiry('EXP I5 JUN 2028').note).toMatch(/read as 15 June 2028/);
    expect(findLotExpiry('EXP IS JUN 2028').expiry).toBeNull();
  });
  it('leaves the expiry blank when two labelled dates disagree', () => {
    const r = findLotExpiry('LOT 7H77A EXP 03/2027\nLOT 7H78A EXP 04/2027');
    expect(r.expiry).toBeNull();
    expect(r.note).toMatch(/Two different expiry dates were read \(03\/2027 and 04\/2027\)/);
    expect(findLotExpiry('EXP 03/2027\nEXP 2027-03').expiry).toBe('2027-03-31'); // the same date twice is fine
  });
});

describe('dates with no EXP beside them', () => {
  it('skips numbers that are more likely a strength or a volume', () => {
    expect(bareDates('AUGMENTIN 28 TABLETS\n2.50 mg\n10 2027\n2027 10 mL\nMARCAINE 25').length).toBe(0);
    expect(bareDates('KP7310\n09/2027').map((d) => d.expiry)).toEqual(['2027-09-30']);
  });
  it('does not accept a lone date that is too far away to be an expiry', () => {
    expect(findLotExpiry('AB1234\n03/2019', { bareDate: true })).toMatchObject({ expiry: null, expiry_as_printed: '03/2019' });
    expect(findLotExpiry('AB1234\n03/2027', { bareDate: true }).expiry).toBe('2027-03-31');
  });
});

describe('agreeing across frames', () => {
  const after = (...values) => {
    const v = newVotes();
    for (const x of values) castVote(v, ...(Array.isArray(x) ? x : [x]));
    return winner(v);
  };
  it('accepts a value two frames agree on when nothing disagrees', () => {
    expect(after('2027-03-31')).toBeNull();
    expect(after('2027-03-31', '2027-03-31')).toBe('2027-03-31');
    expect(after(null, '2027-03-31', null, '2027-03-31')).toBe('2027-03-31'); // frames with nothing do not count
  });
  it('needs a clear lead when frames disagree', () => {
    expect(after('2027-06-30', '2027-07-31', '2027-07-31')).toBeNull();
    expect(after('2027-06-30', '2027-07-31', '2027-07-31', '2027-07-31')).toBe('2027-07-31');
    expect(after('2027-06-30', '2027-06-30', '2027-07-31', '2027-07-31')).toBeNull();
  });
  it('does not let a month-only read beat a read that saw the day', () => {
    expect(after('2028-06-15', '2028-06-30', '2028-06-30')).toBeNull();
  });
  it('counts unsure frames for less', () => {
    const unsure = ['2027-03-31', { weight: 0.67 }];
    expect(after(unsure, unsure)).toBeNull();
    expect(after(unsure, unsure, unsure)).toBe('2027-03-31');
    expect(after(unsure, '2027-03-31')).toBeNull();
  });
  it('counts look-alike spellings of a lot together and returns the commonest', () => {
    const b0 = ['B0158', { key: '80158' }], bo = ['BO158', { key: '80158' }];
    expect(after(b0, bo)).toBe('BO158'); // level: the latest
    expect(after(b0, bo, b0)).toBe('B0158');
    expect(after(bo, b0, b0, ['C2291', { key: 'C2291' }])).toBe('B0158');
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
