import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { app } from './lib/state.svelte.js';

mount(App, { target: document.getElementById('app') });

// Ask the phone not to clear this app's storage when it runs short of space: counts that have not been
// sent yet exist nowhere else. (Android grants this to installed apps; asking is harmless elsewhere.)
navigator.storage?.persist?.().catch(() => {});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const entry = import.meta.url; // this version's main file; its name changes with every release
  const CHECK_EVERY = 30 * 60_000;
  const AWAY_LONG = 15 * 60_000;
  let warmed = false;
  let checkedAt = Date.now();
  let hiddenAt = 0;

  // Fetch ahead of time what is otherwise only fetched on first use (the label reader), so that the first
  // use can be in a room with no signal. Not on a connection the person has asked to go easy on.
  async function warm() {
    if (warmed || !navigator.onLine || navigator.connection?.saveData) return;
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active) return;
    warmed = true;
    reg.active.postMessage({ type: 'warm', entry });
  }

  // The app can stay open on a phone for days, so it looks for a newer version itself.
  async function checkForUpdate() {
    if (!navigator.onLine || Date.now() - checkedAt < CHECK_EVERY) return;
    checkedAt = Date.now();
    try {
      (await navigator.serviceWorker.getRegistration())?.update().catch(() => {});
      const res = await fetch('./', { cache: 'no-store' });
      if (!res.ok) return;
      const html = await res.text();
      const name = entry.split('/').pop().split('?')[0];
      // Only when the page clearly is this app's page and names a different main file.
      if (html.includes('assets/') && !html.includes(name)) app.updateReady = true;
    } catch {
      // offline or a poor connection: look again later
    }
  }

  navigator.serviceWorker.register('./sw.js').then(() => setTimeout(warm, 8000), () => {});
  window.addEventListener('online', () => setTimeout(warm, 8000));
  setInterval(() => document.visibilityState === 'visible' && checkForUpdate(), CHECK_EVERY);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    // Coming back after a long break with a newer version waiting: load it now, before work resumes.
    // Everything saved is on the device already; only a half-filled form from before the break is given up.
    if (app.updateReady && hiddenAt && Date.now() - hiddenAt > AWAY_LONG) location.reload();
    else checkForUpdate();
  });
}
