// Reads the lot number and expiry date from a photo of a package, for packages whose barcode does not carry
// them (a linear UPC) or has no barcode. The photo goes to the same server function as the Photo tab.

import { fileToCanvas, canvasToBase64 } from './image.js';

/**
 * Tidies what the server returned: {lot, expiry (ISO or null), expiry_as_printed, confidence, note}.
 * A date that is not a real calendar date is dropped so it never lands in the form.
 */
export function cleanReading(r) {
  const lot = String(r?.lot ?? '').trim().replace(/^(lot|batch)(\s*(no\.?|number|#))?\s*[:.\s]\s*/i, '') || null;
  let expiry = /^\d{4}-\d{2}-\d{2}$/.test(r?.expiry ?? '') ? r.expiry : null;
  if (expiry) {
    const [y, m, d] = expiry.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || y < 2000 || y > 2100) expiry = null;
  }
  return {
    lot,
    expiry,
    expiry_as_printed: r?.expiry_as_printed?.trim() || null,
    confidence: ['high', 'medium', 'low'].includes(r?.confidence) ? r.confidence : 'low',
    note: r?.note?.trim() || null,
  };
}

export async function readLotExpiry(db, file) {
  const canvas = await fileToCanvas(file, 1568);
  const { data, error } = await db.functions.invoke('identify', { body: { task: 'lot_expiry', image: canvasToBase64(canvas), media_type: 'image/jpeg' } });
  if (error) {
    let detail = error.message;
    try { detail = (await error.context.json()).error ?? detail; } catch { /* keep the generic message */ }
    throw new Error(detail);
  }
  return cleanReading(data);
}
