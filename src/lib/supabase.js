// The shared database. With no settings in .env the app keeps working on the device alone.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env?.VITE_SUPABASE_URL;
const key = import.meta.env?.VITE_SUPABASE_ANON_KEY;

export const configured = !!(url && key && !url.includes('YOUR-PROJECT'));
export const supabase = configured ? createClient(url, key) : null;
