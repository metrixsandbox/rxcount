// Everything counted is written to the device first (IndexedDB), so counting works with no signal in the
// basement or the fridge room. Rows that the server has not seen yet carry `_dirty`.

const DB = 'rxcount';
const STORES = { entries: 'id', items: 'ndc11', locations: 'id', sessions: 'id', kv: 'key', profiles: 'key' };

let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const out = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(out?.result ?? out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const all = (store) => run(store, 'readonly', (s) => s.getAll());
export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const put = (store, row) => run(store, 'readwrite', (s) => s.put(row));
export const putMany = (store, rows) => run(store, 'readwrite', (s) => { for (const r of rows) s.put(r); });
export const remove = (store, key) => run(store, 'readwrite', (s) => s.delete(key));

export const getSetting = async (key, fallback = null) => (await get('kv', key))?.value ?? fallback;
export const setSetting = (key, value) => put('kv', { key, value });

/** For tests: forget the open connection so a fresh fake database is used. */
export function _reset() {
  dbPromise = undefined;
}
