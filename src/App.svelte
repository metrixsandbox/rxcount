<script>
  import { onMount } from 'svelte';
  import CountTab from './components/CountTab.svelte';
  import PillTab from './components/PillTab.svelte';
  import PhotoTab from './components/PhotoTab.svelte';
  import ReviewTab from './components/ReviewTab.svelte';
  import SetupTab from './components/SetupTab.svelte';
  import Report from './components/Report.svelte';
  import BinsTab from './components/BinsTab.svelte';
  import BinLabels from './components/BinLabels.svelte';
  import Reorder from './components/Reorder.svelte';
  import Stock from './components/Stock.svelte';
  import { app, load } from './lib/state.svelte.js';

  const TABS = [
    ['count', 'Scan'],
    ['pills', 'Tablets'],
    ['photo', 'Photo'],
    ['bins', 'Bins'],
    ['review', 'Review'],
    ['setup', 'Setup'],
  ];
  let tab = $state(TABS.some(([id]) => id === sessionStorage.getItem('tab')) ? sessionStorage.getItem('tab') : 'count');
  $effect(() => sessionStorage.setItem('tab', tab));
  let loadError = $state('');
  let report = $state(null); // {locationId} while the printable list is open
  let labels = $state(null); // {locationId} while the sheet of bin labels is open
  // The stock page is where a pharmacist at a desk lives: it is what opens on a computer screen, and at the
  // address ending in #stock, which can be kept as a bookmark. A phone opens on the counting screens.
  const atDesk = typeof matchMedia === 'function' && matchMedia('(min-width: 900px) and (pointer: fine)').matches;
  const wantsStock = () => location.hash === '#stock' || (atDesk && location.hash !== '#count' && !sessionStorage.getItem('tab'));
  let stock = $state(wantsStock() ? { locationId: '' } : null); // {locationId} while the stock page is open
  if (stock) history.replaceState(null, '', '#stock'); // so that a reload comes back here
  function showStock(to) {
    stock = to;
    history.replaceState(null, '', to ? '#stock' : '#count');
  }
  let reorder = $state(null); // {locationId} while the reorder list is open

  onMount(() => load().catch((e) => (loadError = e.message)));

  const session = $derived(app.sessions.find((s) => s.id === app.sessionId));
  const counting = $derived(['count', 'pills', 'photo'].includes(tab));
  const needsSession = $derived(app.ready && !session && counting);
  const status = $derived(
    !app.configured ? ['info', 'On this device']
    : !app.user ? ['warn', 'Signed out']
    : app.syncError ? ['bad', 'Sync failed']
    : app.pending ? ['warn', `${app.pending} to send`]
    : ['ok', 'Saved']
  );
</script>

{#if report}
  <Report locationId={report.locationId} onclose={() => (report = null)} />
{:else if labels}
  <BinLabels locationId={labels.locationId} onclose={() => (labels = null)} />
{:else if reorder}
  <Reorder locationId={reorder.locationId} onclose={() => (reorder = null)} />
{:else if stock || app.viewOnly}
  <!-- A view-only account has this page and the reorder list, and nothing that changes anything. -->
  <Stock locationId={stock?.locationId ?? ''} onclose={app.viewOnly ? null : () => showStock(null)} onreorder={(locationId) => (reorder = { locationId })} />
{:else}
<header>
  <div>
    <h1>RxCount</h1>
    <div class="muted sub">{session ? session.name : 'No count started'}{session?.closed_at ? ' (closed)' : ''}</div>
  </div>
  <button type="button" class="chip {status[0]}" onclick={() => (tab = 'review')} aria-label="Sync status: {status[1]}. Open Review.">{status[1]}</button>
</header>

<main>
  {#if loadError}
    <p class="error" role="alert">The app could not open its storage on this device ({loadError}). Private browsing can cause this.</p>
  {:else if !app.ready}
    <p class="muted">Loading…</p>
  {:else if needsSession}
    <div class="card stack">
      <h2>Start a count first</h2>
      <p class="muted">A count groups everything scanned for one inventory, such as the annual count or a weekly fridge check.</p>
      <button type="button" onclick={() => (tab = 'setup')}>Go to Setup</button>
    </div>
  {:else}
    {#if counting && session?.closed_at}
      <p class="chip warn closed" role="status">This count is closed, but anything saved now is still added to it. To count into another one, pick or start it in Setup.</p>
    {/if}
    {#if tab === 'count'}<CountTab />
    {:else if tab === 'pills'}<PillTab />
    {:else if tab === 'photo'}<PhotoTab />
    {:else if tab === 'bins'}<BinsTab onlabels={(locationId) => (labels = { locationId })} onreorder={(locationId) => (reorder = { locationId })} onstock={(locationId) => showStock({ locationId })} />
    {:else if tab === 'review'}<ReviewTab onreport={(locationId) => (report = { locationId })} />
    {:else}<SetupTab />{/if}
  {/if}
</main>

<nav aria-label="Sections">
  {#each TABS as [id, name] (id)}
    <button type="button" class={{ on: tab === id }} aria-current={tab === id ? 'page' : undefined} onclick={() => (tab = id)}>{name}</button>
  {/each}
</nav>
{/if}

<style>
  header {
    display: flex; justify-content: space-between; align-items: center; gap: 12px;
    padding: 12px 16px; position: sticky; top: 0; z-index: 2; background: var(--bg); border-bottom: 1px solid var(--line);
  }
  h1 { font-size: 20px; }
  .sub { font-size: 13px; }
  header .chip { border: 0; cursor: pointer; white-space: nowrap; padding: 3px 14px; }
  .closed { display: block; border-radius: 10px; margin-bottom: 12px; padding: 8px 12px; }
  main { padding: 16px 16px 96px; max-width: 640px; margin: 0 auto; }
  nav {
    position: fixed; bottom: 0; left: 0; right: 0; display: flex; background: var(--panel); border-top: 1px solid var(--line);
    padding-bottom: env(safe-area-inset-bottom); z-index: 2;
  }
  nav button {
    flex: 1; min-width: 0; background: none; color: var(--muted); border-radius: 0; padding: 16px 0; font-size: 14px; min-height: 56px;
    border-top: 3px solid transparent;
  }
  nav button.on { color: var(--accent); border-top-color: var(--accent); }
  p { margin: 0; }
</style>
