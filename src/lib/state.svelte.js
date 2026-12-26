// What the screens share: who is counting, which count and location, and the entries of the current count.
import * as store from './store.js';
import { supabase, configured } from './supabase.js';
import { sync, pendingCount } from './sync.js';
import { newEntry, uuid } from './counts.js';

export const app = $state({
  ready: false,
  configured,
  user: null,
  counterName: '',
  sessions: [],
  locations: [],
  entries: [], // of the current session
  items: {}, // ndc11 -> item
  sessionId: null,
  locationId: null,
  pending: 0,
  syncing: false,
  syncError: '',
  lastSync: null,
});

async function refresh() {
  const [sessions, locations, entries, items] = await Promise.all(['sessions', 'locations', 'entries', 'items'].map((t) => store.all(t)));
  app.sessions = sessions.sort((a, b) => b.started_at.localeCompare(a.started_at));
  app.locations = locations.filter((l) => l.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  if (!app.sessions.some((s) => s.id === app.sessionId)) app.sessionId = app.sessions.find((s) => !s.closed_at)?.id ?? null;
  if (!app.locations.some((l) => l.id === app.locationId)) app.locationId = null;
  app.entries = entries.filter((e) => e.session_id === app.sessionId).sort((a, b) => a.counted_at.localeCompare(b.counted_at));
  app.items = Object.fromEntries(items.map((i) => [i.ndc11, i]));
  app.pending = await pendingCount();
}

export async function load() {
  app.counterName = await store.getSetting('counterName', '');
  app.sessionId = await store.getSetting('sessionId');
  app.locationId = await store.getSetting('locationId');
  await refresh();
  app.ready = true;
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    app.user = data.session?.user ?? null;
    supabase.auth.onAuthStateChange((_event, session) => {
      const was = app.user?.id;
      app.user = session?.user ?? null;
      if (app.user && app.user.id !== was) syncNow();
    });
    window.addEventListener('online', syncNow);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
    setInterval(syncNow, 60_000);
    syncNow();
  }
}

let again = false;
export async function syncNow() {
  if (!supabase || !app.user || !navigator.onLine) return;
  if (app.syncing) {
    again = true; // something changed while a round was running: run one more after it
    return;
  }
  app.syncing = true;
  try {
    await sync(supabase, app.sessionId);
    app.syncError = '';
    app.lastSync = new Date();
  } catch (e) {
    app.syncError = e.message;
  } finally {
    await refresh();
    app.syncing = false;
    if (again) {
      again = false;
      syncNow();
    }
  }
}

export async function addEntry(fields) {
  if (!app.sessionId) throw new Error('Start a count first');
  const e = newEntry({ sessionId: app.sessionId, locationId: app.locationId, countedByName: app.counterName || app.user?.email || null, ...fields });
  await store.put('entries', e);
  app.entries.push(e);
  app.pending++;
  syncNow();
  return e;
}

export async function voidEntry(id) {
  const e = await store.get('entries', id);
  if (!e || e.voided_at) return;
  await store.put('entries', { ...e, voided_at: new Date().toISOString(), _dirty: e._dirty === 'new' ? 'new' : 'void' });
  await refresh();
  syncNow();
}

/** Remembers a drug the first time it is seen, so the next scan of it needs no lookup. */
export async function rememberItem(item) {
  if (!item?.ndc11 || app.items[item.ndc11]) return;
  const row = { ndc11: item.ndc11, ndc10: item.ndc10 ?? null, name: item.name, strength: item.strength ?? '', form: item.form ?? '', labeler: item.labeler ?? '', package_description: item.package_description ?? '', _dirty: true };
  await store.put('items', row);
  app.items[item.ndc11] = row;
}

export async function addSession(name) {
  const s = { id: uuid(), name: name.trim(), started_at: new Date().toISOString(), closed_at: null, _dirty: true };
  await store.put('sessions', s);
  await selectSession(s.id);
}

export async function selectSession(id) {
  app.sessionId = id;
  await store.setSetting('sessionId', id);
  await refresh();
  syncNow();
}

export async function closeSession(id) {
  const s = await store.get('sessions', id);
  if (!s) return;
  await store.put('sessions', { ...s, closed_at: new Date().toISOString(), _dirty: true });
  await refresh();
  syncNow();
}

export async function addLocation(name) {
  const clean = name.trim();
  if (!clean) return;
  const existing = app.locations.find((l) => l.name.toLowerCase() === clean.toLowerCase());
  const l = existing ?? { id: uuid(), name: clean, active: true, _dirty: true };
  if (!existing) await store.put('locations', l);
  await selectLocation(l.id);
  await refresh();
  syncNow();
}

export async function selectLocation(id) {
  app.locationId = id || null;
  await store.setSetting('locationId', app.locationId);
}

export async function setCounterName(name) {
  app.counterName = name.trim();
  await store.setSetting('counterName', app.counterName);
}

export async function signIn(email, password) {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message);
}

export const signOut = () => supabase.auth.signOut();
