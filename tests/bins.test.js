import { describe, it, expect } from 'vitest';
import { binLabelText, parseBinLabel, parsePar, cleanBin, newBin, duplicateOf, sortBins, parseBinRows } from '../src/lib/bins.js';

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
      .toEqual({ code: '03-04-02', name: 'Fosphenytoin', par: 4, unit: 'box', item_no: '049953', note: null, location_id: null });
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
      { code: '03-04-01', name: 'Insulin regular 100 U/mL', par: 6, unit: 'vial', item_no: '12345', note: null, location_id: null },
      { code: '03-04-02', name: 'Fosphenytoin 100 mg/2 mL', par: null, unit: 'each', item_no: null, note: null, location_id: null },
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
