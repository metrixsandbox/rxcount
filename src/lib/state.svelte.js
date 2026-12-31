// What the screens share: who is counting, which count and location, and the entries of the current count.
import * as store from './store.js';
import { supabase, configured } from './supabase.js';
import { sync, pendingCount } from './sync.js';
import { newEntry, uuid } from './counts.js';
import { emptyProfile, learnLot, learnRead, combine } from './labelprofile.js';
import { newBin, cleanBin, duplicateOf, sortBins, cleanShelf, nextPocketCode, cleanRegion } from './bins.js';
import { newBinCount, latestCounts } from './bincount.js';
import { prepareExample, sendExample } from './examples.js';

export const app = $state({
  ready: false,
  configured,
  user: null,
  viewOnly: false, // this account may look and not change (staff.view_only, migration 0010)
  counterName: '',
  sessions: [],
  locations: [],
  entries: [], // of the current session
  items: {}, // ndc11 -> item
  profiles: {}, // what the label reader has learned: key -> profile
  keptExamples: 0, // photos of hand-counted bins waiting on this device to be sent as teaching examples
  bins: [], // where stock is kept, with PAR; in use only (retired ones stay on the device and the server)
  onHand: {}, // bin id -> the newest count of that bin
  sessionId: null,
  locationId: null,
  pending: 0,
  syncing: false,
  syncError: '',
  lastSync: null,
  updateReady: false, // a newer version of the app has been published (set by main.js)
});

// Counts every save made on this device, so that a refresh that was reading while something was being saved
// reads again rather than putting an older picture on the screen (a count that vanishes gets counted twice).
let saves = 0;
let refreshing = null;

function refresh() {
  const next = (refreshing ?? Promise.resolve()).catch(() => {}).then(readAll);
  refreshing = next;
  return next.finally(() => {
    if (refreshing === next) refreshing = null;
  });
}

async function readAll() {
  let seen, want, sessions, locations, items, profiles, bins, binCounts, entries, sessionId;
  do {
    seen = saves;
    want = app.sessionId;
    [sessions, locations, items, profiles, bins, binCounts] = await Promise.all(['sessions', 'locations', 'items', 'profiles', 'bins', 'binCounts'].map((t) => store.all(t)));
    sessions.sort((a, b) => b.started_at.localeCompare(a.started_at));
    sessionId = sessions.some((s) => s.id === want) ? want : (sessions.find((s) => !s.closed_at)?.id ?? null);
    entries = sessionId ? await store.allBy('entries', 'session_id', sessionId) : [];
  } while (seen !== saves || want !== app.sessionId);
  app.profiles = Object.fromEntries(profiles.map((p) => [p.key, p.data]));
  app.sessions = sessions;
  app.bins = sortBins(bins.filter((b) => b.active !== false));
  app.onHand = latestCounts(binCounts);
  store.all('binExamples').then((rows) => { app.keptExamples = rows.length; }, () => {});
  app.locations = locations.filter((l) => l.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  app.sessionId = sessionId;
  if (!app.locations.some((l) => l.id === app.locationId)) {
    // Sync may have replaced this device's copy of the location with the server's (same name, another id),
    // and noted the new id in the saved choice.
    const saved = await store.getSetting('locationId');
    app.locationId = app.locations.some((l) => l.id === saved) ? saved : null;
  }
  app.entries = entries.sort((a, b) => a.counted_at.localeCompare(b.counted_at));
  app.items = Object.fromEntries(items.map((i) => [i.ndc11, i]));
  app.pending = await pendingCount();
}

let listening = false;

/** Asks the server whether this account may change things. Without an answer, what was known stays. */
async function askAccess() {
  const user = app.user;
  if (!supabase || !user) return;
  try {
    const { data, error } = await supabase.rpc('my_access');
    if (error || app.user?.id !== user.id) return; // before migration 0010 there is nobody to ask: everyone on staff may write
    app.viewOnly = accessIsView(data);
    localStorage.setItem('access', `${user.id}:${app.viewOnly ? 'view' : 'write'}`);
  } catch { /* offline: keep what was known */ }
}
export const accessIsView = (answer) => answer === 'view';

export async function load() {
  app.counterName = await store.getSetting('counterName', '');
  app.sessionId = await store.getSetting('sessionId');
  app.locationId = await store.getSetting('locationId');
  await refresh();
  app.ready = true;
  if (!supabase || listening) return;
  listening = true;
  // From here on nothing may stop the app from opening: what is on the device is already on the screen.
  // The listener also hears of a sign-in restored at startup, and of one renewed after a spell offline.
  supabase.auth.onAuthStateChange((_event, session) => {
    const was = app.user?.id;
    app.user = session?.user ?? null;
    // What was learned last time holds until the server says otherwise, so a view-only screen never flashes the rest.
    app.viewOnly = !!app.user && localStorage.getItem('access') === `${app.user.id}:view`;
    // Not from inside the sign-in library's own callback: a request made there can wait on itself.
    if (app.user && app.user.id !== was) setTimeout(() => askAccess().finally(() => syncNow(app.viewOnly)), 0); // a view-only account reads everything afresh
  });
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
  window.addEventListener('pageshow', (e) => e.persisted && syncNow());
  setInterval(() => document.visibilityState === 'visible' && syncNow(), 60_000);
  try {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user && !app.user) app.user = data.session.user;
  } catch (e) {
    console.error('Could not read the saved sign-in:', e);
  }
  syncNow();
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

let again = false;
let againFull = false;

/**
 * Sends and fetches. Called with nothing it does a quick round; from a button (it is given the click) or
 * with `true` it also reads the whole count again and retries anything the server refused earlier.
 */
export async function syncNow(how) {
  const full = how === true || (typeof Event !== 'undefined' && how instanceof Event);
  if (!supabase || !app.user || !navigator.onLine) return;
  if (!app.viewOnly) sendKeptExamples();
  if (app.syncing) {
    again = true; // something changed while a round was running: run one more after it
    againFull ||= full;
    return;
  }
  app.syncing = true;
  try {
    const r = await sync(supabase, app.sessionId, { full, readOnly: app.viewOnly });
    // This device's copy of a location was replaced by the one already on the server (same name).
    if (r.remapped.locations[app.locationId]) app.locationId = r.remapped.locations[app.locationId];
    app.syncError = r.failed.length ? `the database refused ${plural(r.failed.length, 'change')}, which ${r.failed.length === 1 ? 'is' : 'are'} kept on this device (${r.failed[0].message})` : '';
    app.lastSync = new Date();
  } catch (e) {
    app.syncError = e?.message || 'the server could not be reached';
  } finally {
    try {
      await refresh();
    } catch (e) {
      console.error('Could not re-read the device storage after syncing:', e);
    }
    app.syncing = false;
    if (again) {
      const nextFull = againFull;
      again = againFull = false;
      syncNow(nextFull);
    }
  }
}

export async function addEntry(fields) {
  if (!app.sessionId) throw new Error('Start a count first');
  // A plain copy: values taken from the screen's live objects cannot be stored as they are.
  const e = newEntry({ sessionId: app.sessionId, locationId: app.locationId, countedByName: app.counterName || app.user?.email || null, ...$state.snapshot(fields) });
  saves++;
  await store.put('entries', e);
  saves++;
  // If the count on screen changed while saving, the entry is on the device but belongs to the other list.
  if (e.session_id === app.sessionId && !app.entries.some((x) => x.id === e.id)) app.entries.push(e);
  app.pending++;
  syncNow();
  return e;
}

export async function voidEntry(id) {
  const e = await store.get('entries', id);
  if (!e || e.voided_at) return;
  const voided_at = new Date().toISOString();
  // Read and written in one step, so a sync finishing at the same moment cannot be overwritten or overwrite this.
  saves++;
  await store.merge('entries', [e], (cur) => (cur && !cur.voided_at ? { ...cur, voided_at, _dirty: cur._dirty === 'new' ? 'new' : 'void' } : undefined));
  saves++;
  await refresh();
  syncNow();
}

/** Remembers a drug the first time it is seen, so the next scan of it needs no lookup. */
export async function rememberItem(item) {
  if (!item?.ndc11 || app.items[item.ndc11]) return;
  const row = { ndc11: item.ndc11, ndc10: item.ndc10 ?? null, name: item.name, strength: item.strength ?? '', form: item.form ?? '', labeler: item.labeler ?? '', package_description: item.package_description ?? '', _dirty: true };
  saves++;
  await store.put('items', row);
  saves++;
  app.items[item.ndc11] = row;
}

export async function addSession(name) {
  const s = { id: uuid(), name: name.trim(), started_at: new Date().toISOString(), closed_at: null, _dirty: true };
  saves++;
  await store.put('sessions', s);
  saves++;
  await selectSession(s.id);
}

export async function selectSession(id) {
  app.sessionId = id;
  await store.setSetting('sessionId', id);
  await refresh();
  syncNow();
}

export async function closeSession(id) {
  const closed_at = new Date().toISOString();
  saves++;
  await store.merge('sessions', [{ id }], (cur) => (cur && !cur.closed_at ? { ...cur, closed_at, _dirty: true } : undefined));
  saves++;
  await refresh();
  syncNow();
}

export async function addLocation(name) {
  const clean = name.trim();
  if (!clean) return;
  const existing = app.locations.find((l) => l.name.toLowerCase() === clean.toLowerCase());
  const l = existing ?? { id: uuid(), name: clean, active: true, _dirty: true };
  saves++;
  if (!existing) await store.put('locations', l);
  saves++;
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

// --- What the label reader has learned ---------------------------------------------------------------

// Profiles are handed to the learning code as plain copies, not as the live reactive objects.
const plain = (key) => $state.snapshot(app.profiles[key]);
const productKey = (ndc11) => `n:${ndc11}`;
const labelerKey = (ndc11) => `l:${ndc11.slice(0, 5)}`;

/** The profile to read a label with: the product's own lot shapes, the manufacturer's date habits. */
export function profileFor(ndc11) {
  if (!ndc11) return emptyProfile();
  return combine(app.profiles[productKey(ndc11)], app.profiles[labelerKey(ndc11)]);
}

async function saveProfiles(changes) {
  const now = new Date().toISOString();
  saves++;
  await store.putMany('profiles', Object.entries(changes).map(([key, data]) => ({ key, data, updated_at: now, _dirty: true })));
  saves++;
  Object.assign(app.profiles, changes);
  app.pending = await pendingCount();
  syncNow();
}

/** A lot confirmed by a 2D barcode teaches the lot format for that product and manufacturer. */
export async function learnScannedLot(ndc11, lot) {
  if (!ndc11 || !lot) return;
  await saveProfiles({
    [productKey(ndc11)]: learnLot(plain(productKey(ndc11)), lot),
    [labelerKey(ndc11)]: learnLot(plain(labelerKey(ndc11)), lot),
  });
}

/** A label read by the camera and then saved: learn from what the person kept or corrected. */
export async function learnLabelRead(ndc11, read) {
  const clean = !!(read.lot && read.expiry && read.filled?.lot === read.lot && read.filled?.expiry === read.expiry);
  const score = plain('g:all') ?? { outcomes: '' };
  const changes = { 'g:all': { outcomes: (score.outcomes + (clean ? '1' : '0')).slice(-500) } };
  if (ndc11) {
    changes[productKey(ndc11)] = learnRead(plain(productKey(ndc11)), read);
    changes[labelerKey(ndc11)] = learnRead(plain(labelerKey(ndc11)), read);
  }
  await saveProfiles(changes);
}

// --- Bins ----------------------------------------------------------------------------------------------

async function putBins(rows) {
  saves++;
  await store.putMany('bins', rows);
  saves++;
  await refresh();
  syncNow();
}

/** Adds a bin, or with an id changes one. Throws when the place already has a bin with that code. */
export async function saveBin(fields, id = null) {
  const clean = cleanBin($state.snapshot(fields));
  const twin = duplicateOf(app.bins, clean, id);
  if (twin) throw new Error(`${twin.code} is already a bin here (${twin.name})`);
  const old = id ? await store.get('bins', id) : null;
  if (id && !old) throw new Error('That bin is no longer on this device');
  const row = old ? { ...old, ...clean, updated_at: new Date().toISOString(), _dirty: true } : newBin(clean);
  await putBins([row]);
  return row;
}

/**
 * Adds the pockets of a shelf in one go. Each is a bin of its own with a code under the shelf's
 * ("02-01/1", "02-01/2"). Throws, naming the pocket, when one cannot be saved; then none are.
 */
export async function saveShelf(shelf, locationId, pockets) {
  const code = cleanShelf(shelf);
  const taken = [];
  const rows = $state.snapshot(pockets).map((p, i) => {
    let clean;
    try {
      clean = cleanBin({ ...p, code: nextPocketCode(app.bins, code, locationId, taken), location_id: locationId });
    } catch (e) {
      throw new Error(`Pocket ${i + 1}: ${e.message}`);
    }
    taken.push(clean.code);
    return newBin(clean);
  });
  if (!rows.length) throw new Error('Add at least one pocket');
  await putBins(rows);
  return rows;
}

/** Keeps the edges last drawn for pockets: [{id, region}]. */
export async function setPocketRegions(list) {
  const now = new Date().toISOString();
  const rows = [];
  for (const { id, region } of $state.snapshot(list)) {
    const old = await store.get('bins', id);
    const r = cleanRegion(region);
    if (old && r && JSON.stringify(old.region ?? null) !== JSON.stringify(r)) rows.push({ ...old, region: r, updated_at: now, _dirty: true });
  }
  if (rows.length) await putBins(rows);
}

/** Takes a bin out of use. It is kept, so that old labels and old counts still say what they were. */
export async function retireBin(id) {
  const old = await store.get('bins', id);
  if (!old) return;
  await putBins([{ ...old, active: false, updated_at: new Date().toISOString(), _dirty: true }]);
}

/**
 * Adds a pasted list to one place. A code already there is updated, not added twice, and keeps its id, so a
 * label that was already printed still works. Resolves with {added, updated}.
 */
export async function importBins(rows, locationId) {
  const out = [];
  let added = 0, updated = 0;
  const now = new Date().toISOString();
  for (const r of rows) {
    const clean = cleanBin({ ...r, location_id: locationId });
    const twin = duplicateOf(app.bins, clean);
    if (twin) {
      const old = await store.get('bins', twin.id);
      // A blank PAR or item number in the list does not wipe one already entered.
      out.push({ ...old, ...clean, par: clean.par ?? old.par, item_no: clean.item_no ?? old.item_no, note: clean.note ?? old.note, lot: clean.lot ?? old.lot ?? null, expiry: clean.expiry ?? old.expiry ?? null, per_pack: clean.per_pack ?? old.per_pack ?? null, arrangement: clean.arrangement ?? old.arrangement ?? null, updated_at: now, _dirty: true });
      updated++;
    } else {
      out.push(newBin(clean));
      added++;
    }
  }
  if (out.length) await putBins(out);
  return { added, updated };
}

/** Saves how many are in a bin: the person's own count, or a photo estimate they accepted. */
/**
 * Keeps the photo of a bin a person counted, with their count, as a teaching example. It is stored on this
 * device first and sent when the database can take it, so nothing is lost before sign-in or set-up.
 */
export async function keepBinExample(canvas, fields) {
  const kept = await prepareExample(canvas, fields);
  await store.put('binExamples', kept);
  app.keptExamples++;
  sendKeptExamples();
  return kept;
}

let sendingKept = false;
/** Sends the kept examples that can be sent. One that is refused stays on the device for the next try. */
export async function sendKeptExamples() {
  if (sendingKept || !supabase || !app.user || !navigator.onLine) return;
  sendingKept = true;
  try {
    for (const kept of await store.all('binExamples')) {
      try {
        await sendExample(supabase, kept);
        await store.remove('binExamples', kept.id);
      } catch (e) {
        console.error('A teaching photo is still waiting on this device:', e);
        break; // the same refusal would meet the rest
      }
    }
    app.keptExamples = (await store.all('binExamples')).length;
  } catch (e) {
    console.error(e);
  } finally {
    sendingKept = false;
  }
}

export async function addBinCount(fields) {
  const c = newBinCount({ countedByName: app.counterName || app.user?.email || null, ...$state.snapshot(fields) });
  saves++;
  await store.put('binCounts', c);
  saves++;
  app.onHand[c.bin_id] = c;
  app.pending++;
  syncNow();
  return c;
}
