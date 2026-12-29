// Offline shell: keeps the app's own files on the phone so it opens without a connection. Counts are kept
// on the device and sync when the connection returns. Nothing from the shared database or any other site
// is ever stored here: only this site's own files.
//
// Three stores, because the files behave differently:
// - shell: the page itself, the icon and the manifest. Network first, so a new version shows on the next
//   open; the stored copy answers when offline, or when the network has not answered in a few seconds.
// - assets: the built files, whose names change whenever their contents do. A stored copy is always right.
// - ocr: the label reader's engine and language data (large, same names every time). The stored copy is
//   used at once and quietly checked against the server afterwards.
const SHELL = 'rxcount-shell-v2';
const ASSETS = 'rxcount-assets-v2';
const OCR = 'rxcount-ocr-v2';
const SCOPE = self.registration.scope;
const SLOW = 4000; // how long the page waits for the network before the stored copy is shown

const storable = (res) => res && res.ok && res.type === 'basic';

self.addEventListener('install', (e) => {
  self.skipWaiting();
  // Keep the page from the very first visit, so the second one works offline. Not being able to is no reason
  // to fail the install.
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll([SCOPE, `${SCOPE}icon.svg`, `${SCOPE}manifest.webmanifest`])).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  const keep = [SHELL, ASSETS, OCR];
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('rxcount-') && !keep.includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function store(cacheName, key, res) {
  if (!storable(res)) return;
  try {
    await (await caches.open(cacheName)).put(key, res);
  } catch {
    // the phone is out of space: the app still works from the network
  }
}

/** The stored copy if there is one; otherwise the network, keeping a copy. */
async function cacheFirst(e, cacheName) {
  const hit = await (await caches.open(cacheName)).match(e.request.url);
  if (hit) return hit;
  const res = await fetch(e.request);
  e.waitUntil(store(cacheName, e.request.url, res.clone()));
  return res;
}

const checked = new Set();

/** The stored copy at once, then a check with the server (a few bytes when nothing has changed). */
async function staleWhileRevalidate(e, cacheName) {
  const url = e.request.url;
  const hit = await (await caches.open(cacheName)).match(url);
  if (hit && checked.has(url)) return hit;
  checked.add(url);
  const fresh = fetch(url, { cache: 'no-cache' }).then(async (res) => {
    await store(cacheName, url, res.clone());
    return res;
  });
  if (!hit) return fresh;
  e.waitUntil(fresh.catch(() => checked.delete(url)));
  return hit;
}

/** The network if it answers in time; otherwise the stored copy; otherwise whatever the network ends up saying. */
async function networkFirst(e, key) {
  const fresh = fetch(e.request).then(async (res) => {
    await store(SHELL, key, res.clone());
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));
  let timer;
  const slow = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('slow')), SLOW)));
  try {
    return await Promise.race([fresh, slow]);
  } catch {
    return (await (await caches.open(SHELL)).match(key)) ?? fresh;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Saving, signing in and anything on another site (the shared database, drug lookups) go straight to the network.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(SCOPE)) return;
  if (e.request.headers.has('range')) return;
  const path = url.href.slice(SCOPE.length);
  if (e.request.mode === 'navigate') e.respondWith(networkFirst(e, SCOPE)); // one page, whatever follows the "?"
  else if (path.startsWith('assets/')) e.respondWith(cacheFirst(e, ASSETS));
  else if (path.startsWith('ocr/')) e.respondWith(staleWhileRevalidate(e, OCR));
  else e.respondWith(networkFirst(e, url.href.split('?')[0]));
});

// --- Getting ready for the basement ---------------------------------------------------------------------
// Parts of the app are only fetched when first used (the label reader and its engines, about 20 MB). The page asks
// for them to be fetched ahead of time while there is a good connection, so the first use can be offline.

// Which engine file the label reader will ask for on this phone (the same test its own code makes).
const wasmOk = (bytes) => {
  try {
    return WebAssembly.validate(new Uint8Array(bytes));
  } catch {
    return false;
  }
};
function ocrCore() {
  const relaxed = wasmOk([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);
  const simd = wasmOk([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  return `tesseract-core-${relaxed ? 'relaxedsimd-' : simd ? 'simd-' : ''}lstm.wasm.js`;
}

let warming = null;

async function warm(entry) {
  // The built files: start at the page, follow what it names, and what those files name in turn.
  const assets = await caches.open(ASSETS);
  const page = await fetch(SCOPE, { cache: 'no-cache' });
  if (!storable(page)) return;
  const html = await page.clone().text();
  await store(SHELL, SCOPE, page);
  const queue = [...html.matchAll(/(?:src|href)="([^"]*assets\/[^"]+)"/g)].map((m) => new URL(m[1], SCOPE).href);
  const seen = new Set();
  let complete = queue.length > 0;
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url) || !url.startsWith(`${SCOPE}assets/`)) continue;
    seen.add(url);
    let res = await assets.match(url);
    if (!res) {
      try {
        res = await fetch(url);
      } catch {
        res = null;
      }
      if (!storable(res)) {
        // Either the connection went, or the name was not a file after all (names are picked out by their shape).
        seen.delete(url);
        if (res?.status !== 404) complete = false;
        continue;
      }
      await store(ASSETS, url, res.clone());
    }
    if (!/\.js$/.test(url)) continue;
    const code = await res.text();
    for (const m of code.matchAll(/["'`](?:\.\/)?([\w.-]+-[\w-]{8}\.(?:js|css|wasm))["'`]/g)) queue.push(new URL(m[1], url).href);
  }
  // Built files of earlier versions are dropped, but only when asked by a page of the current version (an
  // older page still open may yet need its own files) and only when the whole list was read.
  if (complete && entry && seen.has(entry)) {
    for (const req of await assets.keys()) if (!seen.has(req.url)) await assets.delete(req);
  }

  // The label reader's files, the reader in use first, then the one that stands in for it.
  const ocr = await caches.open(OCR);
  for (const name of ['pp/det.onnx', 'pp/rec.onnx', 'pp/dict.txt', 'worker.min.js', 'eng.traineddata.gz', ocrCore()]) {
    const url = `${SCOPE}ocr/${name}`;
    if (await ocr.match(url)) continue;
    try {
      await store(OCR, url, await fetch(url));
    } catch {
      return; // no connection: the next open tries again
    }
  }
}

self.addEventListener('message', (e) => {
  if (e.data?.type !== 'warm') return;
  warming ??= warm(e.data.entry).catch(() => {}).finally(() => (warming = null));
  e.waitUntil(warming);
});
