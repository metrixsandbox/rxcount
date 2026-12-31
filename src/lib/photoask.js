// Asks the server's reader about a photo. Throws, in words for the person, when no answer came.
import { supabase } from './supabase.js';
import { canvasToBase64 } from './image.js';

export async function askPhoto(canvas, body) {
  if (!supabase) throw new Error('The shared database is not set up.');
  if (!navigator.onLine) throw new Error('No connection.');
  const { data, error } = await supabase.functions.invoke('identify', { body: { image: canvasToBase64(canvas), media_type: 'image/jpeg', ...body } });
  if (error) {
    let detail = error.message;
    try { detail = (await error.context.json()).error ?? detail; } catch { /* keep the general message */ }
    throw new Error(detail);
  }
  return data;
}
