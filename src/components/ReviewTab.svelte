<script>
  import { app, syncNow, voidEntry } from '../lib/state.svelte.js';
  import { summarize, summaryCsv, expiryFlag, isIsoDate, longDate, keyOf } from '../lib/counts.js';
  import { hyphen11 } from '../lib/ndc.js';

  let { onreport } = $props();
  let filter = $state('');
  let location = $state('');
  let onlyExpiring = $state(false);

  const session = $derived(app.sessions.find((s) => s.id === app.sessionId));
  const all = $derived(summarize(app.entries, app.items, Object.fromEntries(app.locations.map((l) => [l.id, l.name]))));
  // "Needs attention" is anything expired, expiring within 90 days, or with no usable expiry date.
  const attention = (r) => !isIsoDate(r.expiry) || !!expiryFlag(r.expiry);
  const rows = $derived(all.filter((r) => {
    if (location && r.location_id !== location) return false;
    if (onlyExpiring && !attention(r)) return false;
    const f = filter.trim().toLowerCase();
    return !f || `${r.name} ${r.strength} ${r.ndc11 ?? ''} ${r.ndc11 ? hyphen11(r.ndc11) : ''} ${r.lot ?? ''}`.toLowerCase().includes(f);
  }).sort( // with the box ticked the soonest date comes first; lines with no date go to the end
    (a, b) => !onlyExpiring ? 0 : (isIsoDate(a.expiry) ? a.expiry : '9').localeCompare(isIsoDate(b.expiry) ? b.expiry : '9')));
  // Counts for the place chosen, whatever the other filters say, so a problem is not hidden by a search.
  const here = $derived(all.filter((r) => (!location || r.location_id === location) && r.qty !== 0));
  const expired = $derived(here.filter((r) => expiryFlag(r.expiry) === 'expired').length);
  const soon = $derived(here.filter((r) => expiryFlag(r.expiry) === 'soon').length);
  const undated = $derived(here.filter((r) => !isIsoDate(r.expiry)).length);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const drugs = $derived(new Set(all.map((r) => r.ndc11 ?? r.name)).size);

  // A line can be opened to show the entries that make it up, each of which can be voided: the way to take
  // back a package counted by mistake.
  let opened = $state(null); // the key of the line that is open
  let error = $state('');
  const entriesOf = (row) => app.entries.filter((e) => !e.voided_at && keyOf(e) === row.key).sort((a, b) => b.counted_at.localeCompare(a.counted_at));
  async function voidOne(e) {
    if (!confirm('Void this entry? It stays in the record, crossed out, and no longer counts.')) return;
    error = '';
    try {
      await voidEntry(e.id);
    } catch (err) {
      error = `Could not void it (${err.message}).`;
    }
  }

  function exportCsv() {
    const blob = new Blob(['\uFEFF', summaryCsv(rows)], { type: 'text/csv;charset=utf-8' }); // the mark at the start makes Excel read accents and symbols correctly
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
    <button type="button" class="secondary" onclick={exportCsv} disabled={!rows.length} aria-label="Export the lines shown below as a CSV file">CSV</button>
  </div>
  <button type="button" onclick={() => onreport(location)} disabled={!all.length}>
    Printable lot and expiry list{location ? ` for ${app.locations.find((l) => l.id === location)?.name ?? ''}` : ''}
  </button>
  {#if !location && app.locations.length > 1}<p class="muted">Choose a location below to print the list for one cart.</p>{/if}

  {#if expired}<p class="chip bad" role="status">{plural(expired, 'expired line')}. Remove and replace.</p>{/if}
  {#if soon}<p class="chip warn">{plural(soon, 'line expires', 'lines expire')} within 90 days.</p>{/if}
  {#if undated}<p class="chip warn">{plural(undated, 'line has', 'lines have')} no expiry date.</p>{/if}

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
    <label class="check"><input type="checkbox" bind:checked={onlyExpiring} /> Needs attention</label>
  </div>

  {#if !rows.length}
    <p class="muted">{all.length ? 'Nothing matches.' : 'Nothing counted yet.'}</p>
  {:else}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <p class="muted small">Counted something by mistake? Tap Fix on its line, then Void the entry.</p>
    <ul>
      {#each rows as r (r.key)}
        <li class={{ expired: expiryFlag(r.expiry) === 'expired' }}>
          <div class="grow">
            <div><strong>{r.name}</strong> {r.strength}</div>
            <div class="muted small">
              {r.location || 'No location'}{r.ndc11 ? ` · ${hyphen11(r.ndc11)}` : ''}{r.lot ? ` · lot ${r.lot}` : ''}{r.expiry ? ` · exp ${longDate(r.expiry, 'short')}` : ''}
              {#if expiryFlag(r.expiry) === 'expired'}<span class="chip bad">EXPIRED</span>{:else if expiryFlag(r.expiry) === 'soon'}<span class="chip warn">expires soon</span>{/if}
              {#if !isIsoDate(r.expiry)}<span class="chip warn">no expiry</span>{/if}
              {#if !r.lot}<span class="chip warn">no lot</span>{/if}
            </div>
          </div>
          <div class="qty"><strong class="num">{r.qty}</strong><span class="muted small">{r.unit === 'package' ? 'pkg' : 'ea'}</span></div>
          <button type="button" class="secondary small fix" aria-expanded={opened === r.key} onclick={() => (opened = opened === r.key ? null : r.key)}>{opened === r.key ? 'Close' : 'Fix'}</button>
          {#if opened === r.key}
            <ul class="entries" aria-label="Entries in this line">
              {#each entriesOf(r) as e (e.id)}
                <li>
                  <div class="grow small">
                    <strong class="num">{e.qty}</strong> {e.unit === 'package' ? 'pkg' : 'ea'} · {new Date(e.counted_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{e.counted_by_name ? ` · ${e.counted_by_name}` : ''}{e.note ? ` · ${e.note}` : ''}{app.configured && e._dirty ? ' · not sent yet' : ''}
                  </div>
                  <button type="button" class="danger small" onclick={() => voidOne(e)}>Void</button>
                </li>
              {/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--line); }
  .fix { min-height: 40px; }
  .entries { flex: 0 0 100%; padding-left: 12px; border-left: 3px solid var(--line); }
  .entries li { padding: 6px 0; }
  .entries li:last-child { border-bottom: 0; }
  .entries button { min-height: 40px; }
  /* Expired lines carry the word EXPIRED and a thick bar, so they stand out without relying on colour. */
  li.expired { border-left: 6px solid var(--bad); padding-left: 10px; }
  p.chip { justify-self: start; }
  .grow { flex: 1; min-width: 0; }
  .small { font-size: 13px; }
  .qty { text-align: right; display: grid; }
  .qty strong { font-size: 20px; }
  .sync { padding: 10px 14px; font-size: 14px; }
  .check { display: flex; align-items: center; gap: 6px; color: var(--ink); font-size: 16px; }
  .chip { font-size: 12px; padding: 1px 8px; }
  p { margin: 0; }
</style>
