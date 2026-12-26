import { describe, it, expect } from 'vitest';
import { pickExamples } from '../supabase/functions/identify/rank.ts';
import { exampleRow } from '../src/lib/examples.js';

const ex = (label, created_at, note = null) => ({ label, note, created_at });

describe('pickExamples', () => {
  const all = [
    ex('ondansetron 4 mg vials, blue fridge bin', '2026-12-01'),
    ex('heparin 5000 unit vials, shelf B', '2026-12-05'),
    ex('normal saline 1 L bags, stacked cartons', '2026-12-10'),
    ex('loose metformin tablets on tray', '2026-12-20'),
    ex('ondansetron ODT cartons', '2026-12-22', 'two rows deep on the fridge shelf'),
    ex('ketorolac vials', '2026-12-24'),
  ];
  it('puts examples that match what the counter said first', () => {
    const got = pickExamples(all, 'ondansetron vials in the fridge', 2).map((e) => e.label);
    expect(got).toEqual(['ondansetron 4 mg vials, blue fridge bin', 'ondansetron ODT cartons']);
  });
  it('uses the newest when nothing is said', () => {
    expect(pickExamples(all, '', 3).map((e) => e.created_at)).toEqual(['2026-12-24', '2026-12-22', '2026-12-20']);
  });
  it('never returns more than asked for, and copes with none', () => {
    expect(pickExamples(all, 'vials')).toHaveLength(4);
    expect(pickExamples([], 'vials')).toEqual([]);
  });
});

describe('exampleRow', () => {
  it('builds the stored row and names the photo after its id', () => {
    const r = exampleRow({ label: '  heparin vials ', quantity: '25', unit: 'package', note: ' 5 across ' }, 'abc');
    expect(r).toMatchObject({ id: 'abc', label: 'heparin vials', quantity: 25, unit: 'package', note: '5 across', image_path: 'abc.jpg', source: 'taught', ai_quantity: null });
  });
  it('records what the estimate was for a correction', () => {
    expect(exampleRow({ label: 'x', quantity: 15, unit: 'each', source: 'correction', aiQuantity: 12 }).ai_quantity).toBe(12);
  });
  it('refuses a missing label or amount', () => {
    expect(() => exampleRow({ label: ' ', quantity: 1, unit: 'each' })).toThrow();
    expect(() => exampleRow({ label: 'x', quantity: '', unit: 'each' })).toThrow();
    expect(() => exampleRow({ label: 'x', quantity: -2, unit: 'each' })).toThrow();
  });
});
