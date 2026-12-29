import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach, vi } from 'vitest';

// No shared database here: these tests are about what happens on the device alone.
vi.mock('../src/lib/supabase.js', () => ({ supabase: null, configured: false }));

import * as store from '../src/lib/store.js';
import { app, load, addEntry, voidEntry, addSession, selectSession, closeSession, addLocation, rememberItem, syncNow, saveBin, retireBin, importBins, addBinCount } from '../src/lib/state.svelte.js';

const scan = (over = {}) => ({ ndc11: '00409490234', qty: 1, unit: 'package', method: 'scan', ...over });

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  store._reset();
  app.sessionId = null;
  app.locationId = null;
  await load();
});

describe('app state on the device', () => {
  it('saves an entry to the device before showing it, marked as not sent', async () => {
    await addSession('Annual');
    const e = await addEntry(scan({ qty: 3 }));
    expect(await store.get('entries', e.id)).toMatchObject({ qty: 3, session_id: app.sessionId, _dirty: 'new' });
    expect(app.entries.map((x) => x.id)).toEqual([e.id]);
    expect(app.pending).toBe(2); // the count itself and the entry
  });

  it('refuses an entry when no count is started', async () => {
    await expect(addEntry(scan())).rejects.toThrow('Start a count first');
    expect(await store.all('entries')).toEqual([]);
  });

  it('shows each entry once when the screen is refreshed while entries are being saved', async () => {
    await addSession('Annual');
    await Promise.all([addEntry(scan()), selectSession(app.sessionId), addEntry(scan()), closeSession('nope'), addEntry(scan())]);
    const stored = (await store.all('entries')).map((e) => e.id).sort();
    expect(stored).toHaveLength(3);
    expect(app.entries.map((e) => e.id).sort()).toEqual(stored);
  });

  it('voids an entry once, keeps it, and ignores an id it does not know', async () => {
    await addSession('Annual');
    const e = await addEntry(scan());
    await voidEntry('not-an-entry');
    expect(await store.all('entries')).toHaveLength(1);
    await voidEntry(e.id);
    const first = (await store.get('entries', e.id)).voided_at;
    expect(first).toBeTruthy();
    expect((await store.get('entries', e.id))._dirty).toBe('new'); // never sent: still goes as a new row
    await voidEntry(e.id);
    expect((await store.get('entries', e.id)).voided_at).toBe(first);
    expect(app.entries[0].voided_at).toBe(first);
  });

  it('marks the void of an entry the server already has', async () => {
    await addSession('Annual');
    const e = await addEntry(scan());
    const { _dirty, ...sent } = await store.get('entries', e.id);
    await store.put('entries', sent);
    await voidEntry(e.id);
    expect((await store.get('entries', e.id))._dirty).toBe('void');
  });

  it('shows only the entries of the chosen count', async () => {
    await addSession('First');
    const first = app.sessionId;
    const a = await addEntry(scan());
    await addSession('Second');
    expect(app.entries).toEqual([]);
    const b = await addEntry(scan());
    expect(app.entries.map((e) => e.id)).toEqual([b.id]);
    await selectSession(first);
    expect(app.entries.map((e) => e.id)).toEqual([a.id]);
  });

  it('closes a count without losing other changes, and only once', async () => {
    await addSession('Annual');
    const id = app.sessionId;
    await closeSession(id);
    const closed = (await store.get('sessions', id)).closed_at;
    expect(closed).toBeTruthy();
    await closeSession(id);
    expect((await store.get('sessions', id)).closed_at).toBe(closed);
  });

  it('reuses a location of the same name and remembers drugs', async () => {
    await addLocation('Fridge');
    const id = app.locationId;
    await addLocation(' fridge ');
    expect(app.locationId).toBe(id);
    expect(await store.all('locations')).toHaveLength(1);
    await rememberItem({ ndc11: '00409490234', name: 'ondansetron' });
    expect((await store.get('items', '00409490234'))._dirty).toBe(true);
  });

  it('does nothing, and does not fail, when asked to sync with no shared database', async () => {
    await expect(syncNow()).resolves.toBeUndefined();
    expect(app.syncing).toBe(false);
  });
});

describe('the bin list on the device', () => {
  it('adds, changes and retires a bin, and refuses the same code twice in one place', async () => {
    await addLocation('Fridge 1');
    const b = await saveBin({ code: '03-04-02', name: 'Fosphenytoin', par: '4', unit: 'vial', location_id: app.locationId });
    expect(app.bins).toHaveLength(1);
    expect(await store.get('bins', b.id)).toMatchObject({ par: 4, _dirty: true, active: true });
    await expect(saveBin({ code: '03-04-02', name: 'Other', location_id: app.locationId })).rejects.toThrow(/already a bin/);
    await saveBin({ code: '03-04-02', name: 'Fosphenytoin', par: 6, unit: 'vial', location_id: app.locationId }, b.id);
    expect(app.bins[0]).toMatchObject({ id: b.id, par: 6 });
    await retireBin(b.id);
    expect(app.bins).toHaveLength(0);
    expect((await store.get('bins', b.id)).active).toBe(false);
  });

  it('imports a list, updating a code already there without changing its id or wiping its PAR', async () => {
    await addLocation('Fridge 1');
    const b = await saveBin({ code: 'A1', name: 'Old name', par: 5, location_id: app.locationId });
    const r = await importBins([{ code: 'A1', name: 'New name' }, { code: 'A2', name: 'Second', par: 2, unit: 'box' }], app.locationId);
    expect(r).toEqual({ added: 1, updated: 1 });
    expect(app.bins.map((x) => [x.code, x.name, x.par])).toEqual([['A1', 'New name', 5], ['A2', 'Second', 2]]);
    expect(app.bins[0].id).toBe(b.id);
  });

  it('keeps the newest count of a bin as what is on hand', async () => {
    const b = await saveBin({ code: 'A1', name: 'Saline', par: 12, unit: 'bag' });
    await addBinCount({ bin: b, qty: 14, counted: false, estimate: { count: 14, low: 12, high: 18, exact: false, model: 'm' } });
    expect(app.onHand[b.id]).toMatchObject({ qty: 14, method: 'photo', low: 12, high: 18 });
    await new Promise((r) => setTimeout(r, 5)); // a later moment on the clock
    const c = await addBinCount({ bin: b, qty: 9, counted: true });
    expect(app.onHand[b.id]).toMatchObject({ id: c.id, qty: 9, method: 'hand' });
    expect(await store.all('binCounts')).toHaveLength(2);
    await load();
    expect(app.onHand[b.id].id).toBe(c.id);
  });
});
