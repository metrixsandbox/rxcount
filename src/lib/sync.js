// Sends what was counted on this device to the shared database and brings back what others counted.
// Safe to run at any time and to run again after a failure: every row has an id made on the device,
// and sending a row twice changes nothing.

import * as store from './store.js';

const clean = ({ _dirty, ...row }) => row;

async function must(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

/** Sends rows marked dirty in a simple table (locations, sessions, items), then clears the mark. */
async function pushTable(db, local, table, onConflict) {
  const dirty = (await store.all(local)).filter((r) => r._dirty);
  if (!dirty.length) return 0;
  await must(db.from(table).upsert(dirty.map(clean), { onConflict }));
  await store.putMany(local, dirty.map(clean));
  return dirty.length;
}

/** Replaces local copies with the server's, keeping rows this device has not sent yet. */
async function pullTable(local, keyField, rows) {
  const mine = new Map((await store.all(local)).filter((r) => r._dirty).map((r) => [r[keyField], r]));
  await store.putMany(local, rows.filter((r) => !mine.has(r[keyField])));
}

/**
 * One round of sync. `db` is a Supabase client. Returns {sent, received}.
 * Order matters: sessions and locations go first because entries point at them.
 */
export async function sync(db, sessionId) {
  let sent = 0;
  sent += await pushTable(db, 'sessions', 'count_sessions', 'id');
  sent += await pushTable(db, 'locations', 'locations', 'id');
  sent += await pushTable(db, 'items', 'items', 'ndc11');
  sent += await pushTable(db, 'profiles', 'label_profiles', 'key');

  const entries = await store.all('entries');
  const fresh = entries.filter((e) => e._dirty === 'new');
  if (fresh.length) {
    // ignoreDuplicates: a row that arrived on an earlier try that lost its reply is left as it is.
    await must(db.from('count_entries').upsert(fresh.map(clean), { onConflict: 'id', ignoreDuplicates: true }));
    await store.putMany('entries', fresh.map(clean));
    sent += fresh.length;
  }
  for (const e of entries.filter((x) => x._dirty === 'void')) {
    await must(db.from('count_entries').update({ voided_at: e.voided_at }).eq('id', e.id).is('voided_at', null));
    await store.put('entries', clean(e));
    sent++;
  }

  const [sessions, locations] = await Promise.all([
    must(db.from('count_sessions').select('*').order('started_at', { ascending: false }).limit(50)),
    must(db.from('locations').select('*').order('name')),
  ]);
  await pullTable('sessions', 'id', sessions);
  await pullTable('locations', 'id', locations);
  await pullTable('profiles', 'key', await must(db.from('label_profiles').select('*').limit(5000)));

  let received = 0;
  if (sessionId) {
    const remote = await fetchAll((from, to) => db.from('count_entries').select('*').eq('session_id', sessionId).order('counted_at').range(from, to));
    await pullTable('entries', 'id', remote);
    received = remote.length;
    const ndcs = [...new Set(remote.map((e) => e.ndc11).filter(Boolean))];
    const known = new Set((await store.all('items')).map((i) => i.ndc11));
    const missing = ndcs.filter((n) => !known.has(n));
    for (let i = 0; i < missing.length; i += 200) {
      await store.putMany('items', await must(db.from('items').select('*').in('ndc11', missing.slice(i, i + 200))));
    }
  }
  return { sent, received };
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
  const all = await Promise.all(['entries', 'sessions', 'locations', 'items', 'profiles'].map((t) => store.all(t)));
  return all.flat().filter((r) => r._dirty).length;
}
