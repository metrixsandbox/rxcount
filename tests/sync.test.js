import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach } from 'vitest';
import * as store from '../src/lib/store.js';
import { sync, pendingCount } from '../src/lib/sync.js';
import { newEntry } from '../src/lib/counts.js';

/** A stand-in for the Supabase client, holding tables in memory. */
function fakeDb(tables = {}, { failOn } = {}) {
  const t = (name) => (tables[name] ??= []);
  const keyOf = { items: 'ndc11' };
  return {
    tables,
    from(name) {
      let op = 'select', payload, opts = {}, filters = [], range;
      const q = {
        upsert(rows, o) { op = 'upsert'; payload = rows; opts = o ?? {}; return q; },
        update(v) { op = 'update'; payload = v; return q; },
        select() { return q; },
        order() { return q; },
        limit() { return q; },
        eq(f, v) { filters.push((r) => r[f] === v); return q; },
        is(f, v) { filters.push((r) => (r[f] ?? null) === v); return q; },
        in(f, vs) { filters.push((r) => vs.includes(r[f])); return q; },
        range(a, b) { range = [a, b]; return q; },
        then(resolve) {
          if (failOn === `${op}:${name}`) return resolve({ data: null, error: { message: 'network down' } });
          const key = keyOf[name] ?? 'id';
          if (op === 'upsert') {
            for (const row of payload) {
              if ('_dirty' in row) return resolve({ data: null, error: { message: 'unknown column _dirty' } });
              const i = t(name).findIndex((r) => r[key] === row[key]);
              if (i === -1) t(name).push({ ...row });
              else if (!opts.ignoreDuplicates) t(name)[i] = { ...row };
            }
            return resolve({ data: null, error: null });
          }
          const hit = t(name).filter((r) => filters.every((f) => f(r)));
          if (op === 'update') {
            hit.forEach((r) => Object.assign(r, payload));
            return resolve({ data: null, error: null });
          }
          return resolve({ data: range ? hit.slice(range[0], range[1] + 1) : hit, error: null });
        },
      };
      return q;
    },
  };
}

const entry = (over = {}) => newEntry({ sessionId: 's1', locationId: 'L1', ndc11: '00409490234', qty: 1, unit: 'package', method: 'scan', ...over });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  store._reset();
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
});
