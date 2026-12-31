// Sends what was counted on this device to the shared database and brings back what others counted.
// Safe to run at any time and to run again after a failure: every row has an id made on the device,
// and sending a row twice changes nothing.
//
// Rules this file keeps:
// - A row's mark is cleared only if the row is still exactly what was sent. Something saved while the
//   request was in the air (a void, a closed count) stays marked and goes out on the next round.
// - One row the server refuses does not hold back the others. It stays marked and is reported.
// - What comes from the server never replaces a row this device has not sent yet, and never un-voids an entry.

import * as store from './store.js';

const CHUNK = 200; // rows per request: small enough to get through on poor Wi-Fi, and progress is kept per chunk
const FULL_EVERY = 10 * 60_000; // how often the whole count is read again rather than just what is new
const OVERLAP = 5 * 60_000; // how far back "what is new" reaches, for rows whose saving overlapped the last look
const RETRY_REFUSED = 10 * 60_000; // a row the server refused is not offered again for this long

const clean = ({ _dirty, ...row }) => row;
// Who counted, when the server stored it and who voided are filled in by the server.
const outgoingEntry = ({ _dirty, counted_by, created_at, voided_by, ...row }) => row;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function asError(error) {
  const e = new Error(error?.message || 'The server could not be reached');
  e.code = error?.code;
  return e;
}

async function must(promise) {
  const { data, error } = await promise;
  if (error) throw asError(error);
  return data;
}

// The database refusing particular rows (a broken rule, a missing parent, the entries trigger), as opposed
// to no connection, an expired sign-in or anything else that would stop every row alike.
const isRowError = (error) => /^(22|23)/.test(error?.code ?? '') || error?.code === 'P0001';

const chunks = (rows, size = CHUNK) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));

// Rows the server refused, so they are not sent again every minute: "table:key" -> {until, message}.
const refusedRows = new Map();

/**
 * Sends rows in one request. If the database refuses the request because of some row in it, the rows are
 * split in half and tried again, down to the one at fault, so the rest still get through.
 */
async function send(rows, post, done, refused) {
  if (!rows.length) return;
  const { error } = await post(rows);
  if (!error) return done(rows);
  if (!isRowError(error)) throw asError(error);
  if (rows.length === 1) return refused(rows[0], error);
  const mid = rows.length >> 1;
  await send(rows.slice(0, mid), post, done, refused);
  await send(rows.slice(mid), post, done, refused);
}

/** Leaves out rows refused a short while ago (they are still reported), and returns the rest. */
function notRecentlyRefused(out, table, key, rows, now) {
  return rows.filter((row) => {
    const was = refusedRows.get(`${table}:${row[key]}`);
    if (!was || was.until <= now) return true;
    out.failed.push({ table, key: row[key], message: was.message });
    return false;
  });
}

function noteRefused(out, table, key, row, error, now) {
  refusedRows.set(`${table}:${row[key]}`, { until: now + RETRY_REFUSED, message: error.message });
  out.failed.push({ table, key: row[key], message: error.message });
}

/** Sends rows marked dirty in a simple table (sessions, locations, items, profiles), then clears the mark. */
async function pushTable(db, out, now, local, table, key, onRefused) {
  const rows = notRecentlyRefused(out, local, key, await store.dirty(local), now);
  for (const chunk of chunks(rows)) {
    await send(
      chunk,
      (part) => db.from(table).upsert(part.map(clean), { onConflict: key, defaultToNull: false }),
      async (part) => {
        out.sent += await store.merge(local, part, (cur, sent) => (cur && same(cur, sent) ? clean(cur) : undefined));
      },
      async (row, error) => {
        if (onRefused && (await onRefused(row, error))) return;
        noteRefused(out, local, key, row, error, now);
      }
    );
  }
}

/**
 * Two phones that each added "Fridge" while offline made two different ids for one name, and the server
 * allows a name once. The second phone adopts the server's location: its own copy is replaced, and its
 * entries are pointed at the server's id (see applyAliases) before they are sent.
 */
async function adoptExistingLocation(db, out, row, error) {
  if (error.code !== '23505') return false;
  const [theirs] = await must(db.from('locations').select('*').eq('name', row.name).limit(1));
  if (!theirs || theirs.id === row.id) return false;
  await store.transaction(['locations', 'kv'], (tx) => {
    const locations = tx.objectStore('locations');
    locations.delete(row.id);
    locations.put(theirs);
    const kv = tx.objectStore('kv');
    const aliases = kv.get('locationAliases');
    aliases.onsuccess = () => kv.put({ key: 'locationAliases', value: { ...aliases.result?.value, [row.id]: theirs.id } });
    const chosen = kv.get('locationId');
    chosen.onsuccess = () => {
      if (chosen.result?.value === row.id) kv.put({ key: 'locationId', value: theirs.id });
    };
  });
  out.remapped.locations[row.id] = theirs.id;
  return true;
}

/** Points unsent entries at the server's location where this device's own copy was replaced by it. */
async function applyAliases(rows) {
  const aliases = await store.getSetting('locationAliases', {});
  const stale = rows.filter((e) => aliases[e.location_id]);
  if (!stale.length) return rows;
  await store.merge('entries', stale, (cur) => (cur?._dirty && aliases[cur.location_id] ? { ...cur, location_id: aliases[cur.location_id] } : undefined));
  return store.dirty('entries');
}

async function pushEntries(db, out, now) {
  const unsent = await applyAliases(await store.dirty('entries'));

  // An entry whose count or location the server refused cannot be accepted either: do not try, but say so.
  const refusedParent = (t) => new Set(out.failed.filter((f) => f.table === t).map((f) => f.key));
  const noSession = refusedParent('sessions');
  const noLocation = refusedParent('locations');
  const sendable = (e) => {
    if (!noSession.has(e.session_id) && !noLocation.has(e.location_id)) return true;
    out.failed.push({ table: 'entries', key: e.id, message: 'Waiting for its count or location to be accepted' });
    return false;
  };

  const fresh = notRecentlyRefused(out, 'entries', 'id', unsent.filter((e) => e._dirty === 'new').filter(sendable), now);
  for (const chunk of chunks(fresh)) {
    await send(
      chunk,
      // ignoreDuplicates: a row that arrived on an earlier try that lost its reply is left as it is.
      (part) => db.from('count_entries').upsert(part.map(outgoingEntry), { onConflict: 'id', ignoreDuplicates: true, defaultToNull: false }),
      async (part) => {
        let cleared = 0;
        await store.merge('entries', part, (cur) => {
          if (cur?._dirty !== 'new') return undefined;
          // Voided before the server had it, or while this request was in the air. The server may hold an
          // un-voided copy (from an earlier try that lost its reply, or from this one), so the void is sent
          // on its own below. Sending it when the server already has it changes nothing.
          if (cur.voided_at) return { ...cur, _dirty: 'void' };
          cleared++;
          return clean(cur);
        });
        out.sent += cleared;
      },
      (row, error) => noteRefused(out, 'entries', 'id', row, error, now)
    );
  }

  const voids = notRecentlyRefused(out, 'voids', 'id', (await store.dirty('entries')).filter((e) => e._dirty === 'void'), now);
  for (const e of voids) {
    const { error } = await db.from('count_entries').update({ voided_at: e.voided_at }).eq('id', e.id).is('voided_at', null);
    if (error) {
      if (!isRowError(error)) throw asError(error);
      noteRefused(out, 'voids', 'id', e, error, now);
      continue;
    }
    out.sent += await store.merge('entries', [e], (cur) => (cur?._dirty === 'void' ? clean(cur) : undefined));
  }
}

// The bin list arrived after the first databases were set up. Until its table has been added (migration 0007)
// the rest of sync must carry on as before.
const tableMissing = (e) => e?.code === '42P01' || e?.code === 'PGRST205';

const BIN_COUNT_DAYS = 90; // how far back other people's bin counts are fetched: what is on hand is the newest

/**
 * A part of sync that the first databases were set up without. When its table is not there the round goes
 * on; it is said only when something is waiting to be sent, since a phone with nothing to send has nothing
 * to complain about.
 */
async function optional(out, local, migration, fn) {
  try {
    await fn();
  } catch (e) {
    // A column added later (the drawn edges of a pocket) that this database does not have yet.
    if (e?.code === 'PGRST204' || e?.code === '42703') {
      out.failed.push({ table: local, key: '*', message: 'the database is missing a column for the bin list: run supabase/migrations/0011_pocket_edges.sql' });
      return;
    }
    if (!tableMissing(e)) throw e;
    if (await store.dirtyCount(local)) out.failed.push({ table: local, key: '*', message: `the bin list is not set up in the database yet: run supabase/migrations/${migration}` });
  }
}

/** Sends and fetches the bin list. Bins point at locations, so a location this device gave up is followed first. */
async function syncBins(db, out, now, full, readOnly = false) {
  await optional(out, 'bins', '0007_bins.sql', async () => {
    if (!readOnly) {
      const aliases = await store.getSetting('locationAliases', {});
      await store.merge('bins', (await store.dirty('bins')).filter((b) => aliases[b.location_id]), (cur) => (cur?._dirty && aliases[cur.location_id] ? { ...cur, location_id: aliases[cur.location_id] } : undefined));
      await pushTable(db, out, now, 'bins', 'bins', 'id');
    }
    // The list changes slowly: it is not read every minute.
    const at = await store.getSetting('pull:bins', 0);
    if (full || !(now - at < FULL_EVERY)) {
      await pullTable('bins', await fetchAll((from, to) => db.from('bins').select('*').order('id').range(from, to)));
      await store.setSetting('pull:bins', now);
    }
  });
  await optional(out, 'binCounts', '0008_bin_counts.sql', async () => {
    // Counts are only ever added. Who counted and when it was stored are the server's to fill in.
    const rows = readOnly ? [] : notRecentlyRefused(out, 'binCounts', 'id', await store.dirty('binCounts'), now);
    for (const chunk of chunks(rows)) {
      await send(
        chunk,
        (part) => db.from('bin_counts').upsert(part.map(outgoingEntry), { onConflict: 'id', ignoreDuplicates: true, defaultToNull: false }),
        async (part) => {
          out.sent += await store.merge('binCounts', part, (cur) => (cur?._dirty ? clean(cur) : undefined));
        },
        (row, error) => noteRefused(out, 'binCounts', 'id', row, error, now)
      );
    }
    const at = await store.getSetting('pull:binCounts', 0);
    if (full || !(now - at < FULL_EVERY)) {
      const since = new Date(now - BIN_COUNT_DAYS * 86_400_000).toISOString();
      await pullTable('binCounts', await fetchAll((from, to) => db.from('bin_counts').select('*').gte('counted_at', since).order('counted_at').order('id').range(from, to)));
      await store.setSetting('pull:binCounts', now);
    }
  });
}

/** Takes the server's copies, keeping rows this device has not sent yet. Unchanged rows are not rewritten. */
const pullTable = (local, rows) => store.merge(local, rows, (cur, remote) => (cur?._dirty || same(cur, remote) ? undefined : remote));

const pullEntries = (rows) =>
  store.merge('entries', rows, (cur, remote) => {
    if (!cur) return remote;
    if (cur._dirty) return undefined;
    // A void is never undone by what the server says: if it does not know of the void, it is sent again.
    if (cur.voided_at && !remote.voided_at) return { ...remote, voided_at: cur.voided_at, _dirty: 'void' };
    return same(cur, remote) ? undefined : remote;
  });

/**
 * The whole count is on the server's list, so any entry this device believes was sent but the server does
 * not have is marked to be sent again. It should never happen; if it does, the count is not lost.
 */
async function resendMissing(db, sessionId, remote) {
  const ids = new Set(remote.map((r) => r.id));
  const absent = (await store.allBy('entries', 'session_id', sessionId)).filter((e) => !e._dirty && !ids.has(e.id));
  if (!absent.length) return 0;
  // Ask again by id: the list is read a page at a time and can miss a row when others are saving meanwhile.
  const present = new Set();
  for (const part of chunks(absent, 100)) {
    for (const r of await must(db.from('count_entries').select('id').in('id', part.map((e) => e.id)))) present.add(r.id);
  }
  return store.merge('entries', absent.filter((e) => !present.has(e.id)), (cur) => (cur && !cur._dirty ? { ...cur, _dirty: 'new' } : undefined));
}

const latest = (cursor, rows) => rows.reduce((max, r) => (r.created_at && (!max || Date.parse(r.created_at) > Date.parse(max)) ? r.created_at : max), cursor ?? null);

async function pullSession(db, out, sessionId, full, now) {
  const markKey = `pull:${sessionId}`;
  const mark = await store.getSetting(markKey);
  full ||= !mark?.cursor || !(now - mark.fullAt < FULL_EVERY);
  const entries = () => db.from('count_entries');
  let rows;
  if (full) {
    rows = await fetchAll((from, to) => entries().select('*').eq('session_id', sessionId).order('counted_at').order('id').range(from, to));
    await pullEntries(rows);
    out.resent = await resendMissing(db, sessionId, rows);
  } else {
    // Between full reads: only entries stored since the last look, and the (short) list of voided ones.
    // voided_at is a phone's clock and may be old by the time it arrives, so voids cannot be asked for "since".
    const since = new Date(Date.parse(mark.cursor) - OVERLAP).toISOString();
    rows = await fetchAll((from, to) => entries().select('*').eq('session_id', sessionId).gte('created_at', since).order('created_at').order('id').range(from, to));
    await pullEntries(rows);
    const voided = await fetchAll((from, to) => entries().select('id,voided_at').eq('session_id', sessionId).not('voided_at', 'is', null).order('id').range(from, to));
    await store.merge('entries', voided, (cur, v) => (cur && !cur._dirty && !cur.voided_at ? { ...cur, voided_at: v.voided_at } : undefined));
  }
  out.received = rows.length;

  const ndcs = [...new Set(rows.map((e) => e.ndc11).filter(Boolean))];
  const known = new Set((await store.all('items')).map((i) => i.ndc11));
  for (const part of chunks(ndcs.filter((n) => !known.has(n)))) {
    await pullTable('items', await must(db.from('items').select('*').in('ndc11', part)));
  }
  await store.setSetting(markKey, { cursor: latest(mark?.cursor, rows), fullAt: full ? now : mark.fullAt });
}

async function round(db, sessionId, { full = false, now = Date.now(), readOnly = false } = {}) {
  const out = { sent: 0, received: 0, resent: 0, failed: [], remapped: { locations: {} } };
  if (full) refusedRows.clear(); // asked for by a person: try everything again

  // An account that may only look sends nothing: whatever this device holds unsent stays here, and is not
  // offered to a server that would refuse it.
  if (!readOnly) {
    // Order matters: sessions and locations go first because entries point at them.
    await pushTable(db, out, now, 'sessions', 'count_sessions', 'id');
    await pushTable(db, out, now, 'locations', 'locations', 'id', (row, error) => adoptExistingLocation(db, out, row, error));
    await pushEntries(db, out, now);
    // The counts are safe before anything that is only a convenience is sent.
    await pushTable(db, out, now, 'items', 'items', 'ndc11');
    await pushTable(db, out, now, 'profiles', 'label_profiles', 'key');
  }

  const [sessions, locations] = await Promise.all([
    must(db.from('count_sessions').select('*').order('started_at', { ascending: false }).limit(50)),
    must(db.from('locations').select('*').order('name')),
  ]);
  await pullTable('sessions', sessions);
  await pullTable('locations', locations);

  // What the label reader has learned changes slowly and can be large: it is not read every minute.
  const profilesAt = await store.getSetting('pull:profiles', 0);
  if (full || !(now - profilesAt < FULL_EVERY)) {
    await pullTable('profiles', await fetchAll((from, to) => db.from('label_profiles').select('*').order('key').range(from, to)));
    await store.setSetting('pull:profiles', now);
  }

  if (sessionId && !readOnly) await pullSession(db, out, sessionId, full, now);
  // Last, so that nothing about the bin list can hold back a count.
  await syncBins(db, out, now, full, readOnly);
  return out;
}

let queue = Promise.resolve();

/**
 * One round of sync. `db` is a Supabase client. Rounds never overlap: a second call waits for the first.
 * `full` reads the whole count again and retries rows the server refused earlier (the "Sync now" button).
 * Resolves with {sent, received, resent, failed: [{table, key, message}], remapped: {locations: {old: new}}};
 * rejects when the server could not be reached or would not accept anything (signed out, for example).
 */
export function sync(db, sessionId, opts = {}) {
  const run = queue.then(() => round(db, sessionId, opts));
  queue = run.catch(() => {});
  return run;
}

/** Reads every page of a query (the server returns at most 1000 rows at a time). */
async function fetchAll(page, size = 1000) {
  const out = [];
  for (let from = 0; ; from += size) {
    const rows = await must(page(from, from + size - 1));
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

export async function pendingCount() {
  const counts = await Promise.all(['entries', 'sessions', 'locations', 'items', 'profiles', 'bins', 'binCounts'].map((t) => store.dirtyCount(t)));
  return counts.reduce((a, b) => a + b, 0);
}

/** For tests: forget which rows the server refused. */
export function _reset() {
  refusedRows.clear();
  queue = Promise.resolve();
}
