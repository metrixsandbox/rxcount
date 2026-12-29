// Everything counted is written to the device first (IndexedDB), so counting works with no signal in the
// basement or the fridge room. Rows that the server has not seen yet carry `_dirty`.

const DB = 'rxcount';
const VERSION = 6;
const STORES = { entries: 'id', items: 'ndc11', locations: 'id', sessions: 'id', kv: 'key', profiles: 'key', bins: 'id', binCounts: 'id', binExamples: 'id' };
// Entries pile up over the years, so the two questions asked all the time ("the entries of this count" and
// "the entries not sent yet") are answered from indexes instead of by reading every entry ever made.
// An entry's `_dirty` is 'new' or 'void'; sent entries do not have the field and so are not in that index.
const INDEXES = { entries: { session_id: 'session_id', _dirty: '_dirty' }, binCounts: { _dirty: '_dirty' } };

let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  const mine = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    let blockedTimer;
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      }
      for (const [name, indexes] of Object.entries(INDEXES)) {
        const os = req.transaction.objectStore(name);
        for (const [index, keyPath] of Object.entries(indexes)) {
          if (!os.indexNames.contains(index)) os.createIndex(index, keyPath);
        }
      }
    };
    // Another tab or window still has the old layout open. It usually lets go at once; if it does not, say
    // so instead of showing "Loading…" for ever.
    req.onblocked = () => {
      blockedTimer ??= setTimeout(() => reject(new Error('RxCount is open in another tab or window. Close the others and open it again')), 4000);
    };
    req.onsuccess = () => {
      clearTimeout(blockedTimer);
      const db = req.result;
      const opened = Promise.resolve(db);
      const forget = () => {
        if (dbPromise === mine || dbPromise === opened) dbPromise = undefined;
      };
      // A newer version of the app wants to change the layout: let it, and reopen on the next use.
      db.onversionchange = () => {
        db.close();
        forget();
      };
      // The browser closed the database itself (it can under storage pressure): reopen on the next use.
      db.onclose = forget;
      if (dbPromise === undefined) dbPromise = opened; // a "blocked" that cleared after we gave up waiting
      else if (dbPromise !== mine) {
        db.close(); // a later attempt is already under way: do not keep two connections
        return;
      }
      resolve(db);
    };
    req.onerror = () => {
      clearTimeout(blockedTimer);
      reject(req.error ?? new Error('The database could not be opened'));
    };
  });
  dbPromise = mine;
  // A failed open can be tried again.
  mine.catch(() => {
    if (dbPromise === mine) dbPromise = undefined;
  });
  return mine;
}

const isRequest = (x) => typeof IDBRequest !== 'undefined' && x instanceof IDBRequest;

/**
 * One transaction. `stores` is a store name (fn gets that store) or a list of names (fn gets the transaction).
 * Resolves, once everything is written, with what fn returned; a request is replaced by its result.
 */
async function run(stores, mode, fn, retry = true) {
  const db = await open();
  let tx;
  try {
    // Changes are asked to reach the disk before a save is reported as done, not just the system's buffers.
    tx = mode === 'readwrite' ? db.transaction(stores, mode, { durability: 'strict' }) : db.transaction(stores, mode);
  } catch (e) {
    if (retry && e?.name === 'InvalidStateError') {
      dbPromise = undefined; // the connection was closed under us
      return run(stores, mode, fn, false);
    }
    throw e;
  }
  return new Promise((resolve, reject) => {
    let out;
    tx.oncomplete = () => resolve(isRequest(out) ? out.result : out);
    tx.onerror = () => reject(tx.error ?? new Error('The device could not save'));
    tx.onabort = () => reject(tx.error ?? new Error('The device could not save'));
    try {
      out = fn(Array.isArray(stores) ? tx : tx.objectStore(stores));
    } catch (e) {
      reject(e);
      try {
        tx.abort();
      } catch {
        // already finished
      }
    }
  });
}

export const all = (store) => run(store, 'readonly', (s) => s.getAll());
export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const put = (store, row) => run(store, 'readwrite', (s) => s.put(row));
export const putMany = (store, rows) => run(store, 'readwrite', (s) => { for (const r of rows) s.put(r); });
export const remove = (store, key) => run(store, 'readwrite', (s) => s.delete(key));

/** Rows whose indexed field equals `value`, e.g. allBy('entries', 'session_id', id). */
export const allBy = (store, index, value) => run(store, 'readonly', (s) => s.index(index).getAll(value));

/** Rows the server has not seen yet. */
export const dirty = async (store) =>
  INDEXES[store]?._dirty ? run(store, 'readonly', (s) => s.index('_dirty').getAll()) : (await all(store)).filter((r) => r._dirty);

export const dirtyCount = async (store) =>
  INDEXES[store]?._dirty ? run(store, 'readonly', (s) => s.index('_dirty').count()) : (await dirty(store)).length;

/**
 * Looks at the stored row for each given row and decides what to keep, all in one transaction, so that
 * nothing saved in between is overwritten by accident. `decide(stored, given)` returns the row to store, or
 * undefined to leave things as they are. Resolves with the number of rows written.
 */
export function merge(store, rows, decide) {
  if (!rows.length) return Promise.resolve(0);
  let written = 0;
  return run(store, 'readwrite', (s) => {
    for (const row of rows) {
      const req = s.get(row[s.keyPath]);
      req.onsuccess = () => {
        const next = decide(req.result, row);
        if (next !== undefined) {
          s.put(next);
          written++;
        }
      };
    }
  }).then(() => written);
}

/** A change across several stores that happens completely or not at all. `fn` gets the transaction. */
export const transaction = (stores, fn) => run(stores, 'readwrite', (tx) => { fn(tx); });

export const getSetting = async (key, fallback = null) => (await get('kv', key))?.value ?? fallback;
export const setSetting = (key, value) => put('kv', { key, value });

/** For tests: forget the open connection so a fresh fake database is used. */
export function _reset() {
  dbPromise = undefined;
}
