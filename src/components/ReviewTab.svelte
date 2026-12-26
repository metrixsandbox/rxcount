<script>
  import { app, syncNow } from '../lib/state.svelte.js';
  import { summarize, summaryCsv, expiryFlag } from '../lib/counts.js';
  import { hyphen11 } from '../lib/ndc.js';

  let { onreport } = $props();
  let filter = $state('');
  let location = $state('');
  let onlyExpiring = $state(false);

  const session = $derived(app.sessions.find((s) => s.id === app.sessionId));
  const all = $derived(summarize(app.entries, app.items, Object.fromEntries(app.locations.map((l) => [l.id, l.name]))));
  const rows = $derived(all.filter((r) => {
    if (location && r.location_id !== location) return false;
    if (onlyExpiring && !expiryFlag(r.expiry)) return false;
    const f = filter.trim().toLowerCase();
    return !f || `${r.name} ${r.strength} ${r.ndc11 ?? ''} ${r.ndc11 ? hyphen11(r.ndc11) : ''} ${r.lot ?? ''}`.toLowerCase().includes(f);
  }));
  const drugs = $derived(new Set(all.map((r) => r.ndc11 ?? r.name)).size);

  function exportCsv() {
    const blob = new Blob([summaryCsv(rows)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(session?.name ?? 'count').replace(/[^\w-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
</script>

<div class="stack">
  <div class="row">
    <div class="grow">
      <h2>{session?.name ?? 'No count'}</h2>
      <div class="muted">{all.length} line{all.length === 1 ? '' : 's'} · {drugs} product{drugs === 1 ? '' : 's'} · {app.entries.filter((e) => !e.voided_at).length} entries</div>
    </div>
    <button type="button" class="secondary" onclick={exportCsv} disabled={!rows.length}>CSV</button>
  </div>
  <button type="button" onclick={() => onreport(location)} disabled={!all.length}>
    Printable lot and expiry list{location ? ` for ${app.locations.find((l) => l.id === location)?.name ?? ''}` : ''}
  </button>
  {#if !location && app.locations.length > 1}<p class="muted">Choose a location below to print the list for one cart.</p>{/if}

  <div class="card sync">
    {#if !app.configured}
      Kept on this device only. Export the CSV, or connect a shared database (see Setup).
    {:else if !app.user}
      Not signed in: {app.pending} change{app.pending === 1 ? '' : 's'} waiting on this device.
    {:else}
      <div class="row">
        <span class="grow">
          {#if app.syncError}<span class="error">Sync failed: {app.syncError}</span>
          {:else if app.pending}{app.pending} change{app.pending === 1 ? '' : 's'} waiting to send
          {:else}Everything is saved to the shared database{app.lastSync ? ` (${app.lastSync.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : ''}{/if}
        </span>
        <button type="button" class="secondary small" onclick={syncNow} disabled={app.syncing}>{app.syncing ? 'Syncing…' : 'Sync now'}</button>
      </div>
    {/if}
  </div>

  <input type="text" bind:value={filter} placeholder="Filter by name, NDC or lot" aria-label="Filter" />
  <div class="row">
    <select class="grow" bind:value={location} aria-label="Location">
      <option value="">All locations</option>
      {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
    </select>
    <label class="check"><input type="checkbox" bind:checked={onlyExpiring} /> Expiring</label>
  </div>

  {#if !rows.length}
    <p class="muted">{all.length ? 'Nothing matches.' : 'Nothing counted yet.'}</p>
  {:else}
    <ul>
      {#each rows as r (r.key)}
        <li>
          <div class="grow">
            <div><strong>{r.name}</strong> {r.strength}</div>
            <div class="muted small">
              {r.location || 'No location'}{r.ndc11 ? ` · ${hyphen11(r.ndc11)}` : ''}{r.lot ? ` · lot ${r.lot}` : ''}{r.expiry ? ` · exp ${r.expiry}` : ''}
              {#if expiryFlag(r.expiry) === 'expired'}<span class="chip bad">expired</span>{:else if expiryFlag(r.expiry) === 'soon'}<span class="chip warn">expiring</span>{/if}
            </div>
          </div>
          <div class="qty"><strong class="num">{r.qty}</strong><span class="muted small">{r.unit === 'package' ? 'pkg' : 'ea'}</span></div>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 10px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--line); }
  .grow { flex: 1; min-width: 0; }
  .small { font-size: 13px; }
  .qty { text-align: right; display: grid; }
  .qty strong { font-size: 20px; }
  .sync { padding: 10px 14px; font-size: 14px; }
  .check { display: flex; align-items: center; gap: 6px; color: var(--ink); font-size: 16px; }
  .chip { font-size: 12px; padding: 1px 8px; }
  p { margin: 0; }
</style>
