// The shared database. With no settings in .env the app keeps working on the device alone.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env?.VITE_SUPABASE_URL;
const key = import.meta.env?.VITE_SUPABASE_ANON_KEY;

// On weak Wi-Fi a request can hang without ever failing, and sync would wait on it for ever. Database
// requests are given up after a minute and tried again on the next round; nothing is lost by that, since
// sending a row twice changes nothing. Sign-in, photo uploads and the photo-reading function keep their own pace.
const DATABASE_TIMEOUT = 60_000;

function fetchWithTimeout(input, init = {}) {
  const target = typeof input === 'string' ? input : (input?.url ?? String(input));
  if (!target.includes('/rest/v1/') || typeof AbortSignal?.timeout !== 'function') return fetch(input, init);
  const timeout = AbortSignal.timeout(DATABASE_TIMEOUT);
  const signal = init.signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([init.signal, timeout]) : (init.signal ?? timeout);
  return fetch(input, { ...init, signal });
}

export const configured = !!(url && key && !url.includes('YOUR-PROJECT'));
export const supabase = configured ? createClient(url, key, { global: { fetch: fetchWithTimeout } }) : null;
