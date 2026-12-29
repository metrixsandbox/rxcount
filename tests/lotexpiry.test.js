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

// Each text below is what the recogniser produced for a real package photo (trimmed to the lines that
// matter), unless it says otherwise. The photo is named so the case can be looked up in the corpus.
describe('real labels: lots that were read wrongly', () => {
  it('does not take a two-character lot (vials-27: "313" was read as "13")', () => {
    expect(findLotExpiry('en gouttes\nLot\n13\nDate de Fab,\n09722\n09/24\nDate de Per.')).toMatchObject({ lot: null, expiry: null });
    expect(findLotExpiry('Lot N° : 313').lot).toBe('313'); // as printed on the same bottle
  });
  it('does not take a long run of digits, which is a barcode number (formats-05: "2856920/4245Z")', () => {
    const r = findLotExpiry('and reach of children.\nLOT: 2856920142452\nEXP: 08r2029\nPC 05060837816784');
    expect(r.lot).toBeNull();
    expect(findLotExpiry('Batch no.: 181038142').lot).toBe('181038142'); // nine digits is a real lot (ivbags-15)
  });
  it('does not take the start of a line of other print under "lot" (vials-01)', () => {
    expect(findLotExpiry('For intramuscular and i\nore o\n/ 4\nlot\n9995 and for intramus’\nC24041AV1\nSE ———').lot).toBeNull();
  });
  it('still reads a lot alone on the line under "LOT" (vials-14, formats-12, syringes-04)', () => {
    expect(findLotExpiry('LOT\nP64360\nEXP\n2027-NOV')).toMatchObject({ lot: 'P64360', expiry: '2027-11-30' });
    expect(findLotExpiry('SN BEECMS16V2SD\nLot\nv2500425\nEXP 05/2028')).toMatchObject({ lot: 'V2500425', expiry: '2028-05-31' });
    expect(findLotExpiry('15F9994\n[LoT\n15F9994\nLOT\nSeringue de ringage, remplissage 10 ml').lot).toBe('15F9994');
  });
  it('does not take a number under a stray "BN" (vials-26, where no lot can be read)', () => {
    expect(findLotExpiry('&/ Exp\n>\nTORN\n%1g48\noa\nqe BN\n250\nA\\\nNOY')).toMatchObject({ lot: null, expiry: null });
    expect(findLotExpiry('BN: 2856920').lot).toBe('2856920'); // as printed on the formats-05 blister
  });
  it('does not repair a lot whose digit was read as a letter (recalls-08: "YH9Y" read as "YHOY")', () => {
    expect(findLotExpiry('15x120ct\nLOT YHOY\nEXP\n2028/NOV\n025°C (6')).toMatchObject({ lot: null, expiry: '2028-11-30' });
  });
  it('takes "(10)" for a GS1 lot only beside another GS1 field (ivbags-12)', () => {
    expect(findLotExpiry('(01)50303380433044(17)240831(2\n537793883(10)N¢\n(17)240831\n(01)50303380433044\n(21)68737537793883\n02/06/23 16:58:45 PALIS#2\n(10)N008235', { today: new Date('2023-06-01') })).toMatchObject({ lot: 'N008235', expiry: '2024-08-31' });
    expect(findLotExpiry('Take (10) 5mg tablets').lot).toBeNull(); // not from the corpus
  });
});

describe('real labels: other captions', () => {
  it('reads EXP.D, with MFG.D above it (bottles-04)', () => {
    expect(findLotExpiry('BATCH: 04C0524\nYE!\nHD. (GMP Standard)\nMFG.D: 05-2024\n39\nxe\nExP.D:05-2030\nBu')).toMatchObject({ lot: '04C0524', expiry: '2030-05-31', expiry_as_printed: '05-2030' });
  });
  it('reads BUD and Batch #, not the manufacturing date (vials-19)', () => {
    const text = 'Mig. Date: 07/12/2024\nwww fda.gov/medwatch | 1-800-FDA-1088\nBUD:\n12/31/2024\n© STASKA\nrearms\nBatch #: SP2400058\n12 Evergreen Onve | Bennet, NE 62317 | 888-801 1370';
    expect(findLotExpiry(text)).toMatchObject({ lot: 'SP2400058', expiry: '2024-12-31', day_was_printed: true });
  });
  it('finds a Beyond Use Date but will not guess month or day first (vials-17)', () => {
    const r = findLotExpiry('Compounding Date: 7/6/26\n30 mL Sterlie Muidose Vial\nBeyond Use Date: 10/4/26\nLot: LG342009076 RX ONLY');
    expect(r).toMatchObject({ lot: 'LG342009076', expiry: null, expiry_as_printed: '10/4/26' });
    expect(r.note).toMatch(/month first or day first/);
    expect(findLotExpiry('Compounding Date: 7/6/26\nBeyond Use Date: 10/4/26', { order: 'MDY' }).expiry).toBe('2026-10-04');
  });
  it('reads Use-by with a full year-first date (syringes-04)', () => {
    expect(findLotExpiry('usety 2016-06-30\n53 Useby 2016-06-30', { today: new Date('2015-09-01') })).toMatchObject({ expiry: '2016-06-30', day_was_printed: true });
  });
  it('reads Lot N°, Control No. and a combined heading (wording from the truth files; the recogniser missed these captions)', () => {
    expect(findLotExpiry('Lot N° : 313\nDate de Fab. : 09/22').lot).toBe('313'); // vials-27
    expect(findLotExpiry('Control No. D239382D').lot).toBe('D239382D'); // vials-03
    expect(findLotExpiry('Exp. Date/Control No.\n04 2027\nD239382D')).toMatchObject({ lot: 'D239382D', expiry: '2027-04-30' }); // vials-03 layout, year moved into range
    expect(findLotExpiry('LOT/EXP\n6133194\n2026/08', { today: new Date('2025-01-01') })).toMatchObject({ lot: '6133194', expiry: '2026-08-31' }); // vials-07
    expect(findLotExpiry('LOT 42-290-DK EXP 2027-03').lot).toBe('42-290-DK');
  });
});

describe('real labels: dates', () => {
  it('reads a date whose separator was misread, and says so (formats-05: "EXP: 08/2029")', () => {
    const r = findLotExpiry('LOT: 2856920142452\nEXP: 08r2029');
    expect(r).toMatchObject({ expiry: '2029-08-31', expiry_as_printed: '08R2029' });
    expect(r.note).toMatch(/mark between month and year .* August 2029/);
    expect(parseDate('08r2029')).toBeNull(); // only where the text is known to be a date
    expect(parseDate('0812029', null, { loose: true })).toBeNull(); // a slash read as a digit is not repaired
    expect(parseDate('13r2029', null, { loose: true })).toBeNull();
  });
  it('leaves misread dates blank rather than guessing', () => {
    expect(findLotExpiry('S09\nEXP 09 5640\nBJD) SNjoNI4').expiry).toBeNull(); // bottles-05: "EXP 09 2030"
    expect(findLotExpiry('LOT. 2421\nut\nI\nCAD. 11/AG0O/2028').expiry).toBeNull(); // bottles-07
    expect(findLotExpiry('061\nXPA06/2020\n&', { today: new Date('2019-06-01') }).expiry).toBeNull(); // syringes-11: "EXP:06/2020"
    expect(findLotExpiry('i { Wg\nP: 10/26\nNet Contents: 10 mt >').expiry).toBeNull(); // vials-02: "EXP: 10/26"
    expect(findLotExpiry('LP: 10.08 2021\nPNO- 41212040', { today: new Date('2021-01-01') }).expiry).toBeNull(); // formats-15
  });
  it('reads the year-first and day-month-year forms seen on injectables', () => {
    const t = { today: new Date('2021-01-01') };
    expect(findLotExpiry('EXP 2025/SEP\nLOT 24070381', t).expiry).toBe('2025-09-30'); // ivbags-10
    expect(findLotExpiry('LOT NO. 1023172\nEXP. DATE 2026-01 SUBLOT #: 2', t)).toMatchObject({ lot: '1023172', expiry: '2026-01-31' }); // ivbags-03
    expect(parseDate('2019.11').expiry).toBe('2019-11-30');
    expect(parseDate('2028-DEC').expiry).toBe('2028-12-31');
    expect(parseDate('1JUN2024')).toMatchObject({ expiry: '2024-06-01', dayPrinted: true });
    expect(parseDate('12 JUN 21')).toMatchObject({ expiry: '2021-06-12', dayPrinted: true });
    expect(parseDate('04 2022').expiry).toBe('2022-04-30');
    expect(parseDate('10-2024').expiry).toBe('2024-10-31');
  });
});

describe('real labels: no caption beside the date', () => {
  const in2024 = { today: new Date('2024-01-15') };
  it('reads two bare lines, lot then year-first date, and says so (ivbags-09)', () => {
    const r = findLotExpiry('sy SERA\n—\n24070381\n2025/09\net —\n—', in2024);
    expect(r).toMatchObject({ lot: '24070381', expiry: '2025-09-30', expiry_as_printed: '2025/09', day_was_printed: false });
    expect(r.note).toMatch(/no “EXP” beside it/);
    expect(r.note).toMatch(/No “LOT” was found/);
  });
  it('finds the lot when lines without digits were read between it and the date, not the label code (cartons-06)', () => {
    const text = 'Buprenorphine\nPAA146018\n!\n1mL Single-dose Carpuject™\nNDC 0409-2012-03\nSterile Cartridge Unit with Luer Lock\nmg base/mL\nHJ3965\nPROTECT FROM LIGHT\nHospira\n2024/09\n{';
    expect(findLotExpiry(text, in2024)).toMatchObject({ lot: 'HJ3965', expiry: '2024-09-30' });
  });
  it('gives the date but no lot when the lot was not read cleanly (cartons-07: "HJ7566")', () => {
    const text = '20 mg/4 mL (5 eo\nPAA135671\nNDC 0409-2339-24\nHospira\nHJ?5bb\nUISUiDuies by\nane i\n5%, i 50045 USA\n2025/05\nSS';
    expect(findLotExpiry(text, in2024)).toMatchObject({ lot: null, expiry: '2025-05-31' });
  });
  it('believes an uncaptioned date only while it is in the future: a date of manufacture never is', () => {
    const r = findLotExpiry('HJ3965\nPROTECT FROM LIGHT\nHospira\n2024/09'); // today is 2026-12-28
    expect(r).toMatchObject({ lot: 'HJ3965', expiry: null, expiry_as_printed: '2024/09' });
    expect(r.note).toMatch(/in the past/);
  });
  it('needs it to be the only date on the label, year first, alone on its line', () => {
    const t = { today: new Date('2018-06-01') };
    // ivbags-15: manufacture date above, and the expiry "02.2021" misread as "02.2029".
    expect(findLotExpiry('Mn\n07.03.2018\n050\nBagh\nEgy\n181038142\nid\nte\n02.2029\nB. Braun Melsungen AG', t)).toMatchObject({ lot: null, expiry: null });
    expect(findLotExpiry('r: 0286\n09/2021', t).expiry).toBeNull(); // formats-09: caption cut off, month first
    expect(findLotExpiry('tt Contents: 10M\n10/26\n—', { today: new Date('2025-01-01') }).expiry).toBeNull(); // vials-01
    expect(findLotExpiry('2 07.20M\n0710709').lot).toBeNull(); // formats-04
    expect(findLotExpiry('2025/05\n2027/05', in2024).expiry).toBeNull(); // not from the corpus
    expect(findLotExpiry('Mfg. Date\n2025/05', in2024)).toMatchObject({ expiry: null, expiry_as_printed: null }); // not from the corpus
    expect(findLotExpiry('Lot A1234 2025/05', in2024).expiry).toBeNull(); // not from the corpus
  });
  it('does not take part of an NDC number for a date (cartons-06)', () => {
    expect(bareDates('NDC 0409-2012-03\nSterile Cartridge Unit')).toEqual([]);
    expect(bareDates('612-672-7050\n1-800-FDA-1088')).toEqual([]); // ivbags-13
  });
  it('does not take a date captioned as something else, even with the manufacturer profile (vials-19, vials-17, vials-27)', () => {
    expect(bareDates('Compounding Date: 7/16/26')).toEqual([]);
    expect(bareDates('MFG.D: 05-2024')).toEqual([]); // bottles-04
    expect(bareDates('Date de Fab,\n09/22')).toEqual([]);
    expect(bareDates('Revised: 03/2024')).toEqual([]); // wording from the vials-02 truth file
    expect(bareDates('prep\n07/28/2021')).toEqual([]); // ivbags-13
  });
});

describe('real labels: the value printed above its caption', () => {
  const t = { today: new Date('2021-08-01') };
  const bag = 'prep\n07/28/2021\nLot:\n20210728CEF-1\n09/26/2021\nEXP\n71139-7153-1\nNDC'; // ivbags-13
  it('reads the date on the line above a lone EXP, and says so', () => {
    const r = findLotExpiry(bag, t);
    expect(r).toMatchObject({ lot: '20210728CEF-1', expiry: '2021-09-26', expiry_as_printed: '09/26/2021', day_was_printed: true });
    expect(r.note).toMatch(/printed above “EXP”/);
  });
  it('only while that date is in the future', () => {
    expect(findLotExpiry(bag, { today: new Date('2021-10-01') })).toMatchObject({ expiry: null, expiry_as_printed: '09/26/2021' });
  });
  it('not when the date above belongs to a manufacturing caption, and not when EXP has other words on its line', () => {
    expect(findLotExpiry('prep\n07/28/2021\nEXP\n71139-7153-1', { today: new Date('2021-07-01') }).expiry).toBeNull();
    expect(findLotExpiry('09/26/2021\n2 Lot# 50657. Expl', t).expiry).toBeNull(); // second line is syringes-11
    expect(findLotExpiry('09/26/2021\nEXP see carton', t).expiry).toBeNull(); // not from the corpus
  });
  it('does not give EXP the first date when MFG and EXP are stacked above both dates (layout not in the corpus)', () => {
    expect(findLotExpiry('MFG\nEXP\n05/2026\n05/2028').expiry).toBeNull();
    expect(findLotExpiry('MFG: 05/2026\nEXP:\n05/2028').expiry).toBe('2028-05-31');
  });
});
