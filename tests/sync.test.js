import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach } from 'vitest';
import * as store from '../src/lib/store.js';
import { sync, pendingCount, _reset as resetSync } from '../src/lib/sync.js';
import { newEntry } from '../src/lib/counts.js';

/**
 * A stand-in for the Supabase client, holding tables in memory.
 * - failOn: 'op:table' fails like a dropped connection (an error with no database code).
 * - refuse(table, row): return {code, message} to have the database refuse any request containing that row.
 * - during(op, table, payload): runs while a request is "in the air", before its reply arrives.
 * - stamp(): the server's clock, written to created_at when a row is first stored.
 * Every request is noted in `calls`.
 */
function fakeDb(tables = {}, { failOn, refuse, during, stamp } = {}) {
  const t = (name) => (tables[name] ??= []);
  const keyOf = { items: 'ndc11', label_profiles: 'key' };
  const calls = [];
  return {
    tables,
    calls,
    count: (op, name) => calls.filter((c) => c.op === op && c.name === name).length,
    from(name) {
      let op = 'select', payload, opts = {}, filters = [], range, cap;
      const q = {
        upsert(rows, o) { op = 'upsert'; payload = rows; opts = o ?? {}; return q; },
        update(v) { op = 'update'; payload = v; return q; },
        select() { return q; },
        order() { return q; },
        limit(n) { cap = n; return q; },
        eq(f, v) { filters.push((r) => r[f] === v); return q; },
        is(f, v) { filters.push((r) => (r[f] ?? null) === v); return q; },
        not(f, _op, v) { filters.push((r) => (r[f] ?? null) !== v); return q; },
        gte(f, v) { filters.push((r) => Date.parse(r[f]) >= Date.parse(v)); return q; },
        in(f, vs) { filters.push((r) => vs.includes(r[f])); return q; },
        range(a, b) { range = [a, b]; return q; },
        then(resolve, reject) {
          calls.push({ op, name, payload });
          return Promise.resolve(during?.(op, name, payload)).then(() => resolve(answer()), reject);
        },
      };
      function answer() {
        if (failOn === `${op}:${name}`) return { data: null, error: { message: 'network down' } };
        const key = keyOf[name] ?? 'id';
        if (op === 'upsert') {
          for (const row of payload) {
            if ('_dirty' in row) return { data: null, error: { message: 'unknown column _dirty', code: 'PGRST204' } };
            const no = refuse?.(name, row, t(name));
            if (no) return { data: null, error: no };
          }
          for (const row of payload) {
            const i = t(name).findIndex((r) => r[key] === row[key]);
            if (i === -1) t(name).push({ ...row, ...(stamp ? { created_at: stamp() } : {}) });
            else if (!opts.ignoreDuplicates) t(name)[i] = { ...t(name)[i], ...row };
          }
          return { data: null, error: null };
        }
        const hit = t(name).filter((r) => filters.every((f) => f(r)));
        if (op === 'update') {
          hit.forEach((r) => Object.assign(r, payload));
          return { data: null, error: null };
        }
        const rows = range ? hit.slice(range[0], range[1] + 1) : cap ? hit.slice(0, cap) : hit;
        return { data: rows.map((r) => ({ ...r })), error: null };
      }
      return q;
    },
  };
}

const serverCopy = ({ _dirty, ...row }) => row;
const entry = (over = {}) => newEntry({ sessionId: 's1', locationId: 'L1', ndc11: '00409490234', qty: 1, unit: 'package', method: 'scan', ...over });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  store._reset();
  resetSync();
});

describe('sync', () => {
  it('sends new entries, sessions and locations and clears their marks', async () => {
    await store.put('sessions', { id: 's1', name: 'Annual', started_at: '2026-12-25T00:00:00Z', _dirty: true });
    await store.put('locations', { id: 'L1', name: 'Fridge', _dirty: true });
    await store.putMany('entries', [entry(), entry({ qty: 4 })]);
    expect(await pendingCount()).toBe(4);
    const db = fakeDb();
    const r = await sync(db, 's1');
    expect(r.sent).toBe(4);
    expect(db.tables.count_entries).toHaveLength(2);
    expect(db.tables.count_sessions[0].name).toBe('Annual');
    expect(await pendingCount()).toBe(0);
  });

  it('brings in what other people counted, with the drugs they scanned', async () => {
    const theirs = { ...entry({ ndc11: '00143931110' }) };
    delete theirs._dirty;
    const db = fakeDb({ count_entries: [theirs], items: [{ ndc11: '00143931110', name: 'ondansetron' }] });
    const r = await sync(db, 's1');
    expect(r.received).toBe(1);
    expect((await store.all('entries'))[0].id).toBe(theirs.id);
    expect((await store.get('items', '00143931110')).name).toBe('ondansetron');
  });

  it('sends a void as an update and does not un-void on the next pull', async () => {
    const e = entry();
    const sent = { ...e };
    delete sent._dirty;
    const db = fakeDb({ count_entries: [sent] });
    await store.put('entries', { ...sent, voided_at: '2026-12-25T10:00:00Z', _dirty: 'void' });
    await sync(db, 's1');
    expect(db.tables.count_entries[0].voided_at).toBe('2026-12-25T10:00:00Z');
    expect((await store.get('entries', e.id)).voided_at).toBe('2026-12-25T10:00:00Z');
    expect(await pendingCount()).toBe(0);
  });

  it('keeps everything marked when sending fails, and sends once when retried', async () => {
    await store.putMany('entries', [entry(), entry()]);
    await expect(sync(fakeDb({}, { failOn: 'upsert:count_entries' }), 's1')).rejects.toThrow('network down');
    expect(await pendingCount()).toBe(2);
    const db = fakeDb();
    await sync(db, 's1');
    await sync(db, 's1');
    expect(db.tables.count_entries).toHaveLength(2);
  });

  it('reads past the first page of a large session', async () => {
    const many = Array.from({ length: 2300 }, () => { const e = entry(); delete e._dirty; return e; });
    const r = await sync(fakeDb({ count_entries: many }), 's1');
    expect(r.received).toBe(2300);
  });

  it('does not lose a void made while the entry was being sent', async () => {
    const e = entry();
    await store.put('entries', e);
    const db = fakeDb({}, {
      during: (op, name) => (op === 'upsert' && name === 'count_entries' ? store.put('entries', { ...e, voided_at: '2026-12-25T10:00:00Z' }) : null),
    });
    await sync(db, 's1');
    expect((await store.get('entries', e.id)).voided_at).toBe('2026-12-25T10:00:00Z');
    expect(db.tables.count_entries[0].voided_at).toBe('2026-12-25T10:00:00Z');
    expect(await pendingCount()).toBe(0);
  });

  it('voids on the server an entry that was voided before its first send got a reply', async () => {
    const e = entry();
    // The first try reached the server but its reply was lost; the entry was then voided on the phone.
    const db = fakeDb({ count_entries: [serverCopy(e)] });
    await store.put('entries', { ...e, voided_at: '2026-12-25T10:00:00Z' });
    await sync(db, 's1');
    expect(db.tables.count_entries).toHaveLength(1);
    expect(db.tables.count_entries[0].voided_at).toBe('2026-12-25T10:00:00Z');
    expect((await store.get('entries', e.id)).voided_at).toBe('2026-12-25T10:00:00Z');
    expect(await pendingCount()).toBe(0);
  });

  it('never un-voids an entry because the server has not heard of the void', async () => {
    const e = serverCopy(entry());
    const db = fakeDb({ count_entries: [{ ...e }] });
    await store.put('entries', { ...e, voided_at: '2026-12-25T10:00:00Z' }); // not marked, yet the server disagrees
    await sync(db, 's1');
    expect((await store.get('entries', e.id)).voided_at).toBe('2026-12-25T10:00:00Z');
    await sync(db, 's1');
    expect(db.tables.count_entries[0].voided_at).toBe('2026-12-25T10:00:00Z');
    expect(await pendingCount()).toBe(0);
  });

  it('keeps a count marked when it was closed while being sent', async () => {
    const s = { id: 's1', name: 'Annual', started_at: '2026-12-25T00:00:00Z', closed_at: null, _dirty: true };
    await store.put('sessions', s);
    const db = fakeDb({}, {
      during: (op, name) => (op === 'upsert' && name === 'count_sessions' ? store.put('sessions', { ...s, closed_at: '2026-12-26T00:00:00Z' }) : null),
    });
    await sync(db, 's1');
    expect((await store.get('sessions', 's1')).closed_at).toBe('2026-12-26T00:00:00Z');
    expect(await pendingCount()).toBe(1);
    await sync(db, 's1');
    expect(db.tables.count_sessions[0].closed_at).toBe('2026-12-26T00:00:00Z');
    expect(await pendingCount()).toBe(0);
  });

  it('does not let what the server says replace something saved during the round', async () => {
    const e = serverCopy(entry());
    await store.put('entries', e);
    // The void is made on the phone after the push, while the pull is on its way back.
    const db = fakeDb({ count_entries: [{ ...e }] }, {
      during: (op, name) => (op === 'select' && name === 'count_entries' ? store.put('entries', { ...e, voided_at: '2026-12-25T10:00:00Z', _dirty: 'void' }) : null),
    });
    await sync(db, 's1');
    expect(await store.get('entries', e.id)).toMatchObject({ voided_at: '2026-12-25T10:00:00Z', _dirty: 'void' });
  });

  it('sends the other entries when the server refuses one, and reports the one', async () => {
    const rows = [entry(), entry(), entry({ qty: 999 }), entry(), entry()];
    await store.putMany('entries', rows);
    const refuse = (name, row) => (name === 'count_entries' && row.qty === 999 ? { code: '23514', message: 'violates check constraint' } : null);
    const db = fakeDb({}, { refuse });
    const r = await sync(db, 's1');
    expect(db.tables.count_entries).toHaveLength(4);
    expect(r.sent).toBe(4);
    expect(r.failed).toEqual([{ table: 'entries', key: rows[2].id, message: 'violates check constraint' }]);
    expect(await pendingCount()).toBe(1);
    expect((await store.get('entries', rows[2].id))._dirty).toBe('new');

    // Still reported on the next round, without asking the server again every minute...
    const before = db.count('upsert', 'count_entries');
    expect((await sync(db, 's1')).failed).toHaveLength(1);
    expect(db.count('upsert', 'count_entries')).toBe(before);
    // ...and tried again when a person presses Sync now.
    await sync(db, 's1', { full: true });
    expect(db.count('upsert', 'count_entries')).toBe(before + 1);
  });

  it('finds one refused row among many in a handful of requests', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => entry({ qty: i === 77 ? 999 : 1 }));
    await store.putMany('entries', rows);
    const db = fakeDb({}, { refuse: (name, row) => (row.qty === 999 ? { code: '23514', message: 'no' } : null) });
    await sync(db, 's1');
    expect(db.tables.count_entries).toHaveLength(149);
    expect(db.count('upsert', 'count_entries')).toBeLessThan(20);
  });

  it('holds back the entries of a count the server refused, and sends the rest', async () => {
    await store.put('sessions', { id: 's1', name: 'Annual', started_at: '2026-12-25T00:00:00Z', _dirty: true });
    await store.put('sessions', { id: 's2', name: '', started_at: '2026-12-26T00:00:00Z', _dirty: true });
    await store.putMany('entries', [entry(), entry({ sessionId: 's2' })]);
    const db = fakeDb({}, { refuse: (name, row) => (name === 'count_sessions' && !row.name ? { code: '23502', message: 'null value in column "name"' } : null) });
    const r = await sync(db, 's1');
    expect(db.tables.count_sessions.map((s) => s.id)).toEqual(['s1']);
    expect(db.tables.count_entries.map((e) => e.session_id)).toEqual(['s1']);
    expect(r.failed.map((f) => f.table)).toEqual(['sessions', 'entries']);
    expect(await pendingCount()).toBe(2);
  });

  it('stops at once when the connection drops, without marking anything refused', async () => {
    await store.putMany('entries', [entry(), entry(), entry()]);
    const down = fakeDb({}, { failOn: 'upsert:count_entries' });
    await expect(sync(down, 's1')).rejects.toThrow('network down');
    expect(down.count('upsert', 'count_entries')).toBe(1);
    const db = fakeDb();
    expect((await sync(db, 's1')).failed).toEqual([]);
    expect(db.tables.count_entries).toHaveLength(3);
  });

  it('adopts the location another phone already added under the same name', async () => {
    await store.put('sessions', { id: 's1', name: 'Annual', started_at: '2026-12-25T00:00:00Z', _dirty: true });
    await store.put('locations', { id: 'L1', name: 'Fridge', active: true, _dirty: true });
    await store.put('locations', { id: 'L2', name: 'Vault', active: true, _dirty: true });
    await store.setSetting('locationId', 'L1');
    await store.putMany('entries', [entry(), entry({ locationId: 'L2' })]);
    const refuse = (name, row, have) => (name === 'locations' && have.some((l) => l.name === row.name && l.id !== row.id) ? { code: '23505', message: 'duplicate key value violates unique constraint "locations_name_key"' } : null);
    const db = fakeDb({ locations: [{ id: 'S9', name: 'Fridge', active: true }] }, { refuse });
    const r = await sync(db, 's1');
    expect(r.failed).toEqual([]);
    expect(r.remapped.locations).toEqual({ L1: 'S9' });
    expect(db.tables.locations.map((l) => l.id).sort()).toEqual(['L2', 'S9']);
    expect(db.tables.count_entries.map((e) => e.location_id).sort()).toEqual(['L2', 'S9']);
    expect((await store.all('locations')).map((l) => l.id).sort()).toEqual(['L2', 'S9']);
    expect(await store.getSetting('locationId')).toBe('S9');
    expect(await pendingCount()).toBe(0);

    // An entry saved with the old id a moment later (the screen had not caught up) is pointed at the new one.
    const late = entry();
    await store.put('entries', late);
    await sync(db, 's1');
    expect(db.tables.count_entries.find((e) => e.id === late.id).location_id).toBe('S9');
    expect((await store.get('entries', late.id)).location_id).toBe('S9');
  });

  it('sends a large backlog in several requests', async () => {
    await store.putMany('entries', Array.from({ length: 450 }, () => entry()));
    const db = fakeDb();
    const r = await sync(db, 's1');
    expect(r.sent).toBe(450);
    expect(db.count('upsert', 'count_entries')).toBe(3);
    expect(db.tables.count_entries).toHaveLength(450);
  });

  it('keeps the chunks that arrived when a later chunk fails', async () => {
    await store.putMany('entries', Array.from({ length: 450 }, () => entry()));
    let n = 0;
    const db = fakeDb({}, { refuse: (name) => (name === 'count_entries' && ++n > 200 ? { message: 'network down' } : null) });
    await expect(sync(db, 's1')).rejects.toThrow('network down');
    expect(db.tables.count_entries).toHaveLength(200);
    expect(await pendingCount()).toBe(250);
  });

  it('leaves who counted and when it was stored to the server', async () => {
    const theirs = { ...serverCopy(entry()), counted_by: 'someone-else', created_at: '2026-12-25T10:00:00Z', voided_by: null };
    await store.put('entries', { ...theirs, _dirty: 'new' });
    const db = fakeDb();
    await sync(db, 's1');
    const sent = db.calls.find((c) => c.op === 'upsert' && c.name === 'count_entries').payload[0];
    expect(Object.keys(sent)).not.toEqual(expect.arrayContaining(['counted_by']));
    expect(sent).not.toHaveProperty('created_at');
    expect(sent).not.toHaveProperty('voided_by');
    expect(sent.counted_by_name).toBe(theirs.counted_by_name);
  });

  it('runs one round at a time when asked twice at once', async () => {
    await store.putMany('entries', [entry(), entry()]);
    const db = fakeDb();
    const [a, b] = await Promise.all([sync(db, 's1'), sync(db, 's1')]);
    expect(a.sent + b.sent).toBe(2);
    expect(db.count('upsert', 'count_entries')).toBe(1);
    expect(db.tables.count_entries).toHaveLength(2);
  });

  it('carries on after a failed round', async () => {
    await store.put('entries', entry());
    await expect(sync(fakeDb({}, { failOn: 'select:locations' }), 's1')).rejects.toThrow('network down');
    const r = await sync(fakeDb(), 's1');
    expect(r.failed).toEqual([]);
  });

  it('sends again an entry the server turns out not to have', async () => {
    const lost = serverCopy(entry());
    const kept = serverCopy(entry());
    await store.putMany('entries', [lost, kept]); // both believed sent
    const db = fakeDb({ count_entries: [{ ...kept }] });
    const r = await sync(db, 's1');
    expect(r.resent).toBe(1);
    expect((await store.get('entries', lost.id))._dirty).toBe('new');
    expect(await store.get('entries', kept.id)).not.toHaveProperty('_dirty');
    await sync(db, 's1');
    expect(db.tables.count_entries.map((e) => e.id).sort()).toEqual([lost.id, kept.id].sort());
    expect(await pendingCount()).toBe(0);
  });

  it('between full reads asks only for what is new, and still hears of voids', async () => {
    const at = (time) => `2026-12-25T${time}:00.000Z`;
    const old = Array.from({ length: 30 }, (_, i) => ({ ...serverCopy(entry()), created_at: at(i === 29 ? '09:00' : '08:00') }));
    const db = fakeDb({ count_entries: old });
    const t0 = 1_000_000;
    expect((await sync(db, 's1', { now: t0 })).received).toBe(30);

    // Someone else counts one and voids an old one.
    const theirs = { ...serverCopy(entry({ ndc11: '00143931110' })), created_at: at('09:20') };
    db.tables.count_entries.push(theirs);
    db.tables.count_entries[3].voided_at = at('07:00'); // a phone's clock, older than anything seen
    db.tables.items = [{ ndc11: '00143931110', name: 'ondansetron' }];
    const r = await sync(db, 's1', { now: t0 + 60_000 });
    expect(r.received).toBe(2); // the new one, and the last one seen before (the overlap)
    expect(await store.get('entries', theirs.id)).toBeTruthy();
    expect((await store.get('entries', old[3].id)).voided_at).toBe(at('07:00'));
    expect((await store.get('items', '00143931110')).name).toBe('ondansetron');

    // After ten minutes, and whenever asked, the whole count is read again.
    expect((await sync(db, 's1', { now: t0 + 11 * 60_000 })).received).toBe(31);
    expect((await sync(db, 's1', { now: t0 + 12 * 60_000 })).received).toBe(1);
    expect((await sync(db, 's1', { now: t0 + 12 * 60_000, full: true })).received).toBe(31);
  });

  it('does not rewrite rows that have not changed', async () => {
    const e = serverCopy(entry());
    const db = fakeDb({ count_entries: [{ ...e }], locations: [{ id: 'L1', name: 'Fridge', active: true }] });
    await sync(db, 's1');
    const first = await store.get('entries', e.id);
    await store.put('kv', { key: 'probe', value: 1 });
    await sync(db, 's1', { full: true });
    expect(await store.get('entries', e.id)).toEqual(first);
    expect(await store.merge('locations', db.tables.locations, () => undefined)).toBe(0);
  });

  it('keeps a local change to a location or profile when the server copy arrives', async () => {
    await store.put('profiles', { key: 'g:all', data: { outcomes: '11' }, updated_at: '2026-12-25T10:00:00Z', _dirty: true });
    const db = fakeDb({ label_profiles: [{ key: 'g:all', data: { outcomes: '1' }, updated_at: '2026-12-25T09:00:00Z' }] }, { failOn: 'upsert:label_profiles' });
    await expect(sync(db, 's1')).rejects.toThrow();
    const ok = fakeDb({ label_profiles: [{ key: 'g:all', data: { outcomes: '1' }, updated_at: '2026-12-25T09:00:00Z' }] });
    await sync(ok, 's1');
    expect(ok.tables.label_profiles[0].data.outcomes).toBe('11');
    expect((await store.get('profiles', 'g:all')).data.outcomes).toBe('11');
  });

  it('sends counts before drug names and label-reader notes, so a failure there cannot hold counts back', async () => {
    await store.put('items', { ndc11: '00409490234', name: 'x', _dirty: true });
    await store.put('entries', entry());
    const db = fakeDb({}, { failOn: 'upsert:items' });
    await expect(sync(db, 's1')).rejects.toThrow('network down');
    expect(db.tables.count_entries).toHaveLength(1);
    expect(await pendingCount()).toBe(1);
  });
});

describe('bin list sync', () => {
  const bin = (over = {}) => ({ id: 'b1', code: '01-01-01', name: 'Vasopressin', par: 4, unit: 'vial', location_id: 'L1', active: true, updated_at: '2026-12-29T00:00:00Z', _dirty: true, ...over });

  it('sends bins and brings in the ones others added', async () => {
    await store.put('bins', bin());
    const db = fakeDb({ bins: [serverCopy(bin({ id: 'b2', code: '01-01-02', name: 'Insulin' }))] });
    const r = await sync(db, null);
    expect(r.failed).toEqual([]);
    expect(db.tables.bins.map((b) => b.id).sort()).toEqual(['b1', 'b2']);
    expect(db.tables.bins.find((b) => b.id === 'b1')).not.toHaveProperty('_dirty');
    expect((await store.all('bins')).map((b) => b.id).sort()).toEqual(['b1', 'b2']);
    expect(await pendingCount()).toBe(0);
  });

  it('sends nothing for an account that may only look, and still brings in what others added', async () => {
    await store.put('bins', bin());
    await store.put('sessions', { id: 's1', name: 'Annual', started_at: '2026-12-25T00:00:00Z', _dirty: true });
    const db = fakeDb({ bins: [serverCopy(bin({ id: 'b2', code: '01-01-02', name: 'Insulin' }))] });
    const r = await sync(db, null, { readOnly: true });
    expect(r.failed).toEqual([]);
    expect(db.calls.filter((c) => c.op !== 'select')).toEqual([]);
    expect((await store.all('bins')).map((b) => b.id).sort()).toEqual(['b1', 'b2']);
    expect((await store.get('bins', 'b1'))._dirty).toBe(true);
  });

  it('carries on with the count when the database has no bin table yet, and says so only if bins are waiting', async () => {
    const noTable = (name) => (name === 'bins' ? { code: 'PGRST205', message: "Could not find the table 'public.bins' in the schema cache" } : null);
    const failing = () => {
      const db = fakeDb();
      const from = db.from.bind(db);
      db.from = (name) => {
        const q = from(name);
        if (name !== 'bins') return q;
        return { ...q, upsert: () => q2, select: () => q2 };
      };
      const q2 = { order: () => q2, range: () => q2, then: (resolve) => resolve({ data: null, error: noTable('bins') }) };
      return db;
    };
    await store.put('sessions', { id: 's1', name: 'Annual', started_at: '2026-12-25T00:00:00Z', _dirty: true });
    await store.put('locations', { id: 'L1', name: 'Fridge', _dirty: true });
    await store.put('entries', entry());
    let db = failing();
    let r = await sync(db, 's1');
    expect(db.tables.count_entries).toHaveLength(1);
    expect(r.failed).toEqual([]);

    await store.put('bins', bin());
    resetSync();
    db = failing();
    r = await sync(db, 's1', { full: true });
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0].message).toMatch(/0007_bins/);
    expect((await store.get('bins', 'b1'))._dirty).toBe(true);
  });

  it('sends bin counts once, leaves who counted to the server, and brings in other people\'s', async () => {
    const mine = { id: 'c1', bin_id: 'b1', qty: 3, unit: 'vial', method: 'hand', counted_at: new Date().toISOString(), counted_by_name: 'A', _dirty: 'new' };
    const theirs = { id: 'c2', bin_id: 'b1', qty: 9, unit: 'vial', method: 'photo', low: 7, high: 11, counted_at: new Date().toISOString(), counted_by: 'u2' };
    await store.put('binCounts', mine);
    const db = fakeDb({ bin_counts: [theirs] });
    const r = await sync(db, null);
    expect(r.failed).toEqual([]);
    expect(db.tables.bin_counts.find((c) => c.id === 'c1')).toEqual({ id: 'c1', bin_id: 'b1', qty: 3, unit: 'vial', method: 'hand', counted_at: mine.counted_at, counted_by_name: 'A' });
    expect((await store.all('binCounts')).map((c) => c.id).sort()).toEqual(['c1', 'c2']);
    expect(await pendingCount()).toBe(0);
    await sync(db, null, { full: true });
    expect(db.tables.bin_counts).toHaveLength(2);
  });

  it('points a bin at the server\'s location when this phone\'s copy was replaced by it', async () => {
    await store.setSetting('locationAliases', { mine: 'theirs' });
    await store.put('bins', bin({ location_id: 'mine' }));
    const db = fakeDb();
    await sync(db, null);
    expect(db.tables.bins[0].location_id).toBe('theirs');
  });
});

describe('store', () => {
  it('answers undefined for a key that is not there', async () => {
    expect(await store.get('entries', 'nope')).toBeUndefined();
    expect(await store.getSetting('nope', 'fallback')).toBe('fallback');
  });

  it('finds the entries of one count and the unsent ones without reading the rest', async () => {
    const a = entry(), b = entry({ sessionId: 's2' }), c = serverCopy(entry());
    await store.putMany('entries', [a, b, c]);
    expect((await store.allBy('entries', 'session_id', 's1')).map((e) => e.id).sort()).toEqual([a.id, c.id].sort());
    expect((await store.dirty('entries')).map((e) => e.id).sort()).toEqual([a.id, b.id].sort());
    expect(await store.dirtyCount('entries')).toBe(2);
    await store.put('sessions', { id: 's1', name: 'A', started_at: 'x', _dirty: true });
    await store.put('sessions', { id: 's2', name: 'B', started_at: 'x' });
    expect(await store.dirtyCount('sessions')).toBe(1);
  });

  it('merge decides row by row and reports how many it wrote', async () => {
    await store.putMany('locations', [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', _dirty: true }]);
    const n = await store.merge('locations', [{ id: 'a', name: 'A2' }, { id: 'b', name: 'B2' }, { id: 'c', name: 'C' }], (cur, row) => (cur?._dirty ? undefined : row));
    expect(n).toBe(2);
    expect((await store.all('locations')).map((l) => l.name).sort()).toEqual(['A2', 'B', 'C']);
  });

  it('undoes the whole transaction when part of it fails', async () => {
    await store.put('locations', { id: 'a', name: 'A' });
    await expect(store.transaction(['locations', 'kv'], (tx) => {
      tx.objectStore('locations').delete('a');
      tx.objectStore('kv').put({ noKey: true }); // cannot be stored
    })).rejects.toThrow();
    expect(await store.get('locations', 'a')).toBeTruthy();
  });

  it('keeps what was on the phone when the layout is upgraded', async () => {
    const e = entry();
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('rxcount', 2); // the layout before the indexes were added
      req.onupgradeneeded = () => {
        req.result.createObjectStore('entries', { keyPath: 'id' });
        req.result.createObjectStore('kv', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const tx = req.result.transaction(['entries', 'kv'], 'readwrite');
        tx.objectStore('entries').put(e);
        tx.objectStore('kv').put({ key: 'sessionId', value: 's1' });
        tx.oncomplete = () => { req.result.close(); resolve(); };
      };
      req.onerror = () => reject(req.error);
    });
    expect(await store.get('entries', e.id)).toEqual(e);
    expect(await store.getSetting('sessionId')).toBe('s1');
    expect((await store.dirty('entries')).map((x) => x.id)).toEqual([e.id]);
    expect(await store.all('profiles')).toEqual([]);
  });
});
