import { describe, it, expect } from 'vitest';
import { binLabelText, parseBinLabel, parsePar, cleanBin, newBin, duplicateOf, sortBins, parseBinRows, matchBins, clearMatch, binFromLabel, suggestCode, cleanRegion, shelfOf, pocketsOf, nextPocketCode, cleanShelf, packOf } from '../src/lib/bins.js';

describe('bin labels', () => {
  it('reads back the id it wrote, and nothing else', () => {
    const bin = newBin({ code: '01-02-03', name: 'Vasopressin' });
    expect(parseBinLabel(binLabelText(bin))).toBe(bin.id);
    expect(parseBinLabel(` rxbin:${bin.id.toUpperCase()} `)).toBe(bin.id);
    expect(parseBinLabel('(01)00304094902340')).toBeNull();
    expect(parseBinLabel('RXBIN:not-an-id')).toBeNull();
    expect(parseBinLabel(null)).toBeNull();
  });
});

describe('cleanBin', () => {
  it('tidies what was typed', () => {
    expect(cleanBin({ code: ' 03-04-02 ', name: ' Fosphenytoin ', par: '4', unit: 'Boxes', item_no: ' 049953 ' }))
      .toEqual({ code: '03-04-02', name: 'Fosphenytoin', par: 4, unit: 'box', item_no: '049953', note: null, location_id: null, lot: null, expiry: null, per_pack: null, arrangement: null });
  });
  it('keeps a blank PAR as none, not zero', () => {
    expect(cleanBin({ code: 'a1', name: 'x', par: '' }).par).toBeNull();
    expect(cleanBin({ code: 'a1', name: 'x', par: 0 }).par).toBe(0);
    expect(cleanBin({ code: 'a1', name: 'x' }).unit).toBe('each');
  });
  it('says what is wrong', () => {
    expect(() => cleanBin({ code: '', name: 'x' })).toThrow(/code/);
    expect(() => cleanBin({ code: 'a', name: ' ' })).toThrow(/kept in/);
    expect(() => cleanBin({ code: 'a', name: 'x', par: -1 })).toThrow(/PAR/);
    expect(() => cleanBin({ code: 'a', name: 'x', par: 'lots' })).toThrow(/PAR/);
  });
});

describe('parsePar', () => {
  it('reads a number with or without the word and a unit', () => {
    expect(parsePar('4')).toEqual({ par: 4, unit: null });
    expect(parsePar('PAR: 12 BOXES')).toEqual({ par: 12, unit: 'box' });
    expect(parsePar('par 2.5 cs')).toEqual({ par: 2.5, unit: 'case' });
    expect(parsePar('')).toEqual({ par: null, unit: null });
  });
});

describe('duplicateOf and sortBins', () => {
  const bins = [
    { id: 'a', code: '02-10-01', name: 'B', location_id: 'L1' },
    { id: 'b', code: '02-9-01', name: 'A', location_id: 'L1' },
    { id: 'c', code: '02-10-01', name: 'C', location_id: 'L2' },
    { id: 'd', code: 'X1', name: 'old', location_id: 'L1', active: false },
  ];
  it('finds the same code in the same place only', () => {
    expect(duplicateOf(bins, { location_id: 'L1', code: '02-10-01' })?.id).toBe('a');
    expect(duplicateOf(bins, { location_id: 'L1', code: '02-10-01' }, 'a')).toBeNull();
    expect(duplicateOf(bins, { location_id: 'L3', code: '02-10-01' })).toBeNull();
    expect(duplicateOf(bins, { location_id: 'L1', code: 'x1' })).toBeNull(); // retired: the code is free again
  });
  it('sorts the numbers in codes as numbers', () => {
    expect(sortBins(bins.slice(0, 2)).map((b) => b.id)).toEqual(['b', 'a']);
  });
});

describe('parseBinRows', () => {
  it('reads rows pasted from a spreadsheet, with no heading', () => {
    const { rows, problems } = parseBinRows('03-04-01\tInsulin regular 100 U/mL\t6\tvial\t12345\n03-04-02\tFosphenytoin 100 mg/2 mL\n');
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { code: '03-04-01', name: 'Insulin regular 100 U/mL', par: 6, unit: 'vial', item_no: '12345', note: null, location_id: null, lot: null, expiry: null, per_pack: null, arrangement: null },
      { code: '03-04-02', name: 'Fosphenytoin 100 mg/2 mL', par: null, unit: 'each', item_no: null, note: null, location_id: null, lot: null, expiry: null, per_pack: null, arrangement: null },
    ]);
  });
  it('follows a heading row in any order, like the printed pocket lists', () => {
    const { rows, problems } = parseBinRows('SHELF-BIN-POCKET,GENERIC,BRAND\n01-04-01,"BIVALIRUDIN 250MG/50ML RTU",ANGIOMAX 250MG/50ML\n03-04-05,***,***\nBOTTOM,OVERSTOCK,OVERSTOCK');
    expect(rows.map((r) => [r.code, r.name, r.note])).toEqual([
      ['01-04-01', 'BIVALIRUDIN 250MG/50ML RTU', 'Brand: ANGIOMAX 250MG/50ML'],
      ['BOTTOM', 'OVERSTOCK', 'Brand: OVERSTOCK'],
    ]);
    expect(problems).toEqual([{ line: 3, text: '03-04-05,***,***', why: 'no contents' }]);
  });
  it('takes PAR and its unit from one cell, and a unit column over it', () => {
    const { rows } = parseBinRows('Code\tItem No\tDescription\tPAR\n049953\t049953\t3ML SYRINGES\tPAR: 4 boxes\nC2\t\t100ML CADD CASSETTES\t12');
    expect(rows.map((r) => [r.code, r.item_no, r.name, r.par, r.unit])).toEqual([
      ['049953', '049953', '3ML SYRINGES', 4, 'box'],
      ['C2', null, '100ML CADD CASSETTES', 12, 'each'],
    ]);
  });
  it('leaves out a code given twice and a line with no code, and says which', () => {
    const { rows, problems } = parseBinRows('A1, one\nA1, two\n, three');
    expect(rows).toHaveLength(1);
    expect(problems.map((p) => p.line)).toEqual([2, 3]);
    expect(problems[0].why).toMatch(/twice/);
  });
  it('is empty for nothing', () => {
    expect(parseBinRows('  \n')).toEqual({ rows: [], problems: [] });
  });
});

describe('finding a bin from its own label', () => {
  const bins = [
    { id: 'a', code: 'IV-01', name: '0.45% Sodium Chloride 1000 mL', item_no: '1549997' },
    { id: 'b', code: 'IV-02', name: '0.45% Sodium Chloride 500 mL', item_no: '1549963' },
    { id: 'c', code: 'IV-03', name: '0.9% Sodium Chloride 1000 mL', item_no: null },
    { id: 'd', code: 'IV-04', name: "Lactated Ringer's 1000 mL", item_no: '1508647' },
    { id: 'e', code: '03-04-02', name: 'Fosphenytoin Sodium 100 mg/2 mL', item_no: null },
    { id: 'f', code: 'S-01', name: '3 mL Syringes', item_no: '049953' },
  ];
  const ids = (text) => matchBins(text, bins).map((m) => `${m.bin.id}:${m.by}`);
  it('finds a bin by the item number printed on its label', () => {
    expect(ids('0.45% SODIUM CHLORIDE 1000ML - 1549997')[0]).toBe('a:item');
    expect(clearMatch(matchBins('0.45% SODIUM CHLORIDE 1000ML - 1549997', bins)).bin.id).toBe('a');
    expect(ids('3ML SYRINGES\n049953 - PAR: 4')).toEqual(['f:item']);
    expect(ids('item 15499970')).toEqual([]); // part of a longer number is not the item number
  });
  it('finds a bin by its code, however the reader spaced it', () => {
    expect(ids('03 - 04 - 02')).toEqual(['e:code']);
    expect(ids('103-04-021')).toEqual([]);
  });
  it('finds a bin by name only when every number in the name is on the label', () => {
    expect(ids('0.9% SODIUM CHLORIDE 1000ML')).toEqual(['c:name']);
    expect(ids('0.45% SODIUM CHLORIDE 1000ML')).toEqual(['a:name']);
    expect(ids('SODIUM CHLORIDE')).toEqual([]);
    expect(ids('LACTATED RINGERS 1000ML')).toEqual(['d:name']);
  });
  it('keeps a number with its measure: a stray 5 on the label is not 5 mL', () => {
    expect(ids('3ML 5YRINGES')).toEqual(['f:name']);
    expect(ids('3ML SYRINGES 046953 - PAR: 5')).toEqual(['f:name']);
    expect(ids('NICARDIPINE 40 MG / 200 ML')).toEqual([]);
  });
  it('forgives one misread letter in a long word, and not a different number', () => {
    expect(ids('FOSPHENYTOIM SODIUM 100MG/2ML')).toEqual(['e:name']);
    expect(ids('FOSPHENYTOIN SODIUM 500MG/10ML')).toEqual([]);
  });
  it('is clear about one bin, and not when two labels are in view or two bins fit', () => {
    expect(clearMatch(matchBins('0.9% SODIUM CHLORIDE 1000ML', bins)).bin.id).toBe('c');
    expect(clearMatch(matchBins('1549997   1549963', bins))).toBeNull();
    expect(clearMatch(matchBins('0.45% SODIUM CHLORIDE 500ML 1000ML', bins))).toBeNull();
    expect(clearMatch(matchBins('nothing useful', bins))).toBeNull();
    // An item number settles it even when another bin's name is also in view.
    expect(clearMatch(matchBins('0.45% SODIUM CHLORIDE 500ML 1549963 0.9% SODIUM CHLORIDE 1000ML', bins)).bin.id).toBe('b');
  });
});

describe('adding a bin from its label', () => {
  it('reads the contents and the item number from one line', () => {
    expect(binFromLabel('0.45% SODIUM CHLORIDE 1000ML - 1549997')).toEqual({ code: '', name: '0.45% SODIUM CHLORIDE 1000ML', item_no: '1549997', par: null, unit: null });
  });
  it('reads a name over an item number and PAR', () => {
    expect(binFromLabel('3ML SYRINGES\n046953 - PAR: 4')).toEqual({ code: '', name: '3ML SYRINGES', item_no: '046953', par: 4, unit: null });
    expect(binFromLabel('100ML CADD CASSETTES\n21-7302-24 PAR:12 BOXES')).toEqual({ code: '', name: '100ML CADD CASSETTES', item_no: '21-7302-24', par: 12, unit: 'box' });
    expect(binFromLabel('XM1200 VALVE SETS\nH938702 - PAR: 1')).toMatchObject({ name: 'XM1200 VALVE SETS', item_no: 'H938702', par: 1 });
  });
  it('joins a name printed on two lines and leaves strengths alone', () => {
    expect(binFromLabel('EPINEPHRINE IN NS\n4MG/250ML (16MCG/ML)')).toEqual({ code: '', name: 'EPINEPHRINE IN NS 4MG/250ML (16MCG/ML)', item_no: '', par: null, unit: null });
    expect(binFromLabel('NICARDIPINE 40MG/200ML')).toMatchObject({ name: 'NICARDIPINE 40MG/200ML', item_no: '' });
    expect(binFromLabel('DEXTROSE 250ML FLEXBAG\nAMIODARONE ONLY!!')).toMatchObject({ name: 'DEXTROSE 250ML FLEXBAG AMIODARONE ONLY!!' });
  });
  it('takes a place label as the bin code and leaves out words from the packages behind it', () => {
    expect(binFromLabel('RUS VACCINE LIVE\nV-02-01-XX')).toEqual({ code: 'V-02-01-XX', name: '', item_no: '', par: null, unit: null });
    expect(binFromLabel('V–02–01–XX')).toMatchObject({ code: 'V-02-01-XX' });
    expect(binFromLabel('V - 02 - 01 - 03')).toMatchObject({ code: 'V-02-01-03', item_no: '' });
    expect(binFromLabel('03-04-02 HEPARIN FLUSH\nSTORE COLD')).toMatchObject({ code: '03-04-02', name: 'HEPARIN FLUSH', item_no: '' });
    expect(binFromLabel('A-3-12\nPAR: 6')).toMatchObject({ code: 'A-3-12', par: 6 });
    expect(suggestCode([], { code: 'V-02-01-XX', item_no: '123456' })).toBe('V-02-01-XX');
  });
  it('gives nothing for nothing', () => {
    expect(binFromLabel('')).toEqual({ code: '', name: '', item_no: '', par: null, unit: null });
    expect(binFromLabel('- |\n12')).toMatchObject({ name: '', item_no: '' });
  });
  it('suggests the item number as the code, or the next free number', () => {
    const bins = [{ code: '046953', location_id: 'L1' }, { code: 'BIN-002', location_id: 'L1' }, { code: 'X', location_id: 'L2' }];
    expect(suggestCode(bins, { item_no: '1549997', location_id: 'L1' })).toBe('1549997');
    expect(suggestCode(bins, { item_no: '046953', location_id: 'L1' })).toBe('BIN-003');
    expect(suggestCode(bins, { item_no: '', location_id: 'L2' })).toBe('BIN-002');
    expect(suggestCode([], {})).toBe('BIN-001');
  });
});

describe('the stock in a bin', () => {
  it('keeps a lot, an expiry and how many are in each', () => {
    expect(cleanBin({ code: 'v-02-01-xx', name: 'Syringes', unit: 'box', lot: ' ab12c ', expiry: '2027-06-30', per_pack: '10' })).toMatchObject({ lot: 'AB12C', expiry: '2027-06-30', per_pack: 10 });
    expect(cleanBin({ code: 'A', name: 'B' })).toMatchObject({ lot: null, expiry: null, per_pack: null });
  });
  it('refuses a bad expiry or a size of nothing', () => {
    expect(() => cleanBin({ code: 'A', name: 'B', expiry: 'June' })).toThrow(/expiry/);
    expect(() => cleanBin({ code: 'A', name: 'B', per_pack: 0 })).toThrow(/each/);
  });
});

describe('shelves with several pockets', () => {
  const bins = [
    { id: 'a', code: '02-01/1', name: 'Cathflo 2 mg', location_id: 'f', active: true },
    { id: 'b', code: '02-01/2', name: 'Ascor', location_id: 'f', active: true },
    { id: 'c', code: '02-01/10', name: 'Elitek', location_id: 'f', active: true },
    { id: 'd', code: '02-01/1', name: 'Other fridge', location_id: 'g', active: true },
    { id: 'e', code: '02-02', name: 'Rituxan', location_id: 'f', active: true },
    { id: 'x', code: '02-01/3', name: 'Gone', location_id: 'f', active: false },
  ];
  it('takes the shelf from the code, and none from a bin that stands alone', () => {
    expect(shelfOf(bins[0])).toBe('02-01');
    expect(shelfOf(bins[4])).toBeNull();
    expect(shelfOf({ code: '02-01/' })).toBeNull();
  });
  it('lists the pockets of one shelf in one place, in number order', () => {
    expect(pocketsOf(bins, '02-01', 'f').map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(pocketsOf(bins, '02-01', 'g').map((b) => b.id)).toEqual(['d']);
  });
  it('gives the next free pocket code', () => {
    expect(nextPocketCode(bins, '02-01', 'f')).toBe('02-01/3');
    expect(nextPocketCode(bins, '02-01', 'f', ['02-01/3'])).toBe('02-01/4');
    expect(nextPocketCode(bins, 'A-19', null)).toBe('A-19/1');
  });
  it('tidies a shelf code and refuses one that cannot be', () => {
    expect(cleanShelf(' a-19/ ')).toBe('A-19');
    expect(() => cleanShelf('')).toThrow(/code/);
    expect(() => cleanShelf('02/01')).toThrow(/slash/);
  });
  it('keeps where a pocket is and how it sits', () => {
    expect(cleanBin({ code: '02-01/1', name: 'Cathflo', arrangement: ' back right: one layer ' }).arrangement).toBe('back right: one layer');
  });
  it('keeps the edges drawn for a pocket, inside the picture, and drops a box too small to be one', () => {
    expect(cleanRegion({ x: 0.5, y: 0.25, w: 0.7, h: 0.2 })).toEqual({ x: 0.5, y: 0.25, w: 0.5, h: 0.2 });
    expect(cleanRegion({ x: 0.1, y: 0.1, w: 0.01, h: 0.4 })).toBeNull();
    expect(cleanRegion(null)).toBeNull();
    expect(cleanBin({ code: '02-01/1', name: 'Cathflo', region: { x: 0.12345, y: 0, w: 0.3, h: 0.3 } }).region).toEqual({ x: 0.123, y: 0, w: 0.3, h: 0.3 });
    expect('region' in cleanBin({ code: '02-01/1', name: 'Cathflo' })).toBe(false);
  });
});

describe('packOf', () => {
  it('reads how many are in the outer pack', () => {
    expect(packOf('10 VIAL, SINGLE-DOSE in 1 CARTON (0409-4888-10) / 10 mL in 1 VIAL, SINGLE-DOSE')).toEqual({ unit: 'box', per_pack: 10 });
    expect(packOf('25 SYRINGE in 1 CASE')).toEqual({ unit: 'case', per_pack: 25 });
  });
  it('says nothing for a single item or an unreadable description', () => {
    expect(packOf('1 VIAL in 1 CARTON')).toBeNull();
    expect(packOf('50 mL in 1 VIAL')).toBeNull();
    expect(packOf('')).toBeNull();
    expect(packOf(null)).toBeNull();
  });
});
