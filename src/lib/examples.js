// Training examples for photo estimates: a photo of a known amount plus the amount a person counted.
// They live in the shared database (table quantity_examples, storage bucket "examples"), so every phone
// teaches the same reader.

import { uuid } from './counts.js';
import { shrinkCanvas, canvasToJpeg } from './image.js';

const EXAMPLE_SIDE = 1024; // enough to judge quantity; keeps each example cheap to send with later photos

async function must(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

/** What gets stored for an example; throws when something needed is missing. */
export function exampleRow({ label, quantity, unit, note = '', ndc11 = null, source = 'taught', aiQuantity = null, binId = null }, id = uuid()) {
  const q = Number(quantity);
  if (!String(label ?? '').trim()) throw new Error('Say what the photo shows');
  if (quantity === '' || quantity === null || !Number.isFinite(q) || q < 0) throw new Error('Enter the amount you counted');
  // A bin is counted in whatever its PAR is counted in (box, bag, vial); anything else is packages or single items.
  if (binId ? !String(unit ?? '').trim() : !['package', 'each'].includes(unit)) throw new Error(`Unknown unit "${unit}"`);
  return {
    id,
    label: label.trim(),
    ndc11,
    quantity: q,
    unit,
    note: note.trim() || null,
    image_path: `${id}.jpg`,
    source,
    ai_quantity: aiQuantity == null || aiQuantity === '' ? null : Number(aiQuantity),
    // Only named for a bin's example, so that a database without the column (before migration 0008) still takes the others.
    ...(binId ? { bin_id: binId } : {}),
  };
}

export async function saveExample(db, canvas, fields) {
  const kept = await prepareExample(canvas, fields);
  await sendExample(db, kept);
  return kept.row;
}

/** An example ready to be stored or sent: {id, row, jpeg}. */
export async function prepareExample(canvas, fields) {
  const row = exampleRow(fields);
  return { id: row.id, row, jpeg: await canvasToJpeg(shrinkCanvas(canvas, EXAMPLE_SIDE)), kept_at: new Date().toISOString() };
}

/** Sends a prepared example. Safe to repeat: a photo or row that already arrived is not an error. */
export async function sendExample(db, { row, jpeg }) {
  const up = await db.storage.from('examples').upload(row.image_path, jpeg, { contentType: 'image/jpeg' });
  if (up.error && !alreadyThere(up.error)) throw new Error(up.error.message);
  const ins = await db.from('quantity_examples').insert(row);
  if (ins.error && ins.error.code !== '23505') throw new Error(ins.error.message);
}

export const alreadyThere = (error) => String(error?.statusCode ?? error?.status ?? '') === '409' || /already exists|duplicate/i.test(error?.message ?? '');

export const listExamples = (db) =>
  must(db.from('quantity_examples').select('id, label, quantity, unit, note, source, ai_quantity, created_at').eq('active', true).order('created_at', { ascending: false }).limit(200));

/** Stops an example being used. The row and photo are kept. */
export const retireExample = (db, id) => must(db.from('quantity_examples').update({ active: false }).eq('id', id));
