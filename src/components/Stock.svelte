<script>
  // What is in stock: every bin with what is on hand, its PAR, lot and expiry, and when it was last counted.
  // For a pharmacist at a desk as much as for the person at the shelf: it reads wide on a computer screen.
  import { onMount } from 'svelte';
  import { app, syncNow, signIn, signOut } from '../lib/state.svelte.js';
  import { stockRows, stockTally, stockCsvRows, statusWord, rangeText, unitWord } from '../lib/bincount.js';
  import { csvCell } from '../lib/counts.js';

  // onclose: leads to the counting screens; absent for an account that may only look.
  let { locationId = '', onclose = null, oncount = null, onreorder = null } = $props();
  let where = $state(locationId);
  let query = $state('');
  let only = $state('');
  const now = new Date();
  const placeName = (id) => app.locations.find((l) => l.id === id)?.name ?? '';
  const all = $derived(stockRows(app.bins, app.onHand, { locationId: where, now }));
  const tally = $derived(stockTally(all));
  const rows = $derived(stockRows(app.bins, app.onHand, { locationId: where, query, only, now }));
  const when = (r) => (r.age === null ? 'never' : r.age === 0 ? 'today' : r.age === 1 ? 'yesterday' : `${r.age} days ago`);
  const pick = (kind) => { only = only === kind ? '' : kind; };

  // Left open on a desk all day, it fetches the phones' counts every few minutes while it is on screen.
  onMount(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && syncNow(true), 5 * 60_000);
    return () => clearInterval(t);
  });

  let email = $state('');
  let password = $state('');
  let authError = $state('');
  let busy = $state(false);
  async function login(e) {
    e.preventDefault();
    busy = true;
    authError = '';
    try {
      await signIn(email, password);
      password = '';
    } catch (err) {
      authError = err.message;
    } finally {
      busy = false;
    }
  }

  function exportCsv() {
    const csv = stockCsvRows(rows, placeName).map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `stock_${(placeName(where) || 'all').replace(/[^\w-]+/g, '_')}_${now.toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
</script>

<div class="page stack">
  <div class="row top">
    <h1 class="grow">In stock</h1>
    <button type="button" class="secondary" onclick={() => syncNow(true)} disabled={!app.user || app.syncing}>{app.syncing ? 'Refreshing…' : 'Refresh'}</button>
    <button type="button" class="secondary" onclick={exportCsv} disabled={!rows.length} aria-label="Export what is shown as a CSV file">CSV</button>
    {#if onreorder}<button type="button" class="secondary" onclick={() => onreorder(where)}>Reorder list</button>{/if}
    {#if onclose}<button type="button" class="secondary" onclick={onclose}>Counting app</button>{/if}
  </div>
  {#if !app.ready}
    <p class="muted">Loading…</p>
  {:else if !app.configured}
    <p class="chip warn note">No database is connected, so this shows only what was counted on this device.</p>
  {:else if !app.user}
    <form class="card stack signin" onsubmit={login}>
      <strong>Sign in to see every phone’s counts</strong>
      <div class="row">
        <label class="grow">Email <input type="email" bind:value={email} autocomplete="username" required /></label>
        <label class="grow">Password <input type="password" bind:value={password} autocomplete="current-password" required /></label>
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </div>
      {#if authError}<p class="error" role="alert">{authError}</p>{/if}
      <p class="muted fine">Until then this shows only what was counted on this device.</p>
    </form>
  {:else if app.syncError}
    <p class="chip warn note">The last refresh did not finish, so this may be missing other phones’ counts: {app.syncError}.</p>
  {/if}

  <div class="tiles">
    <button type="button" class="tile" class:on={only === ''} onclick={() => (only = '')}><span class="n">{tally.bins}</span>bins</button>
    <button type="button" class="tile" class:on={only === 'below'} class:bad={tally.below > 0} onclick={() => pick('below')}><span class="n">{tally.below}</span>below PAR</button>
    <button type="button" class="tile" class:on={only === 'expiring'} class:bad={tally.expired > 0} class:warn={tally.expiring > 0} onclick={() => pick('expiring')}><span class="n">{tally.expiring}</span>expired or within 90 days</button>
    <button type="button" class="tile" class:on={only === 'old'} class:warn={tally.old > 0} onclick={() => pick('old')}><span class="n">{tally.old}</span>not counted in 7 days</button>
  </div>

  <div class="row">
    <input class="grow" type="search" bind:value={query} placeholder="Find a drug, bin, item number or lot" aria-label="Find in stock" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" />
    <select bind:value={where} aria-label="Location">
      <option value="">All locations</option>
      {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
    </select>
  </div>

  {#if rows.length}
    <div class="wrap">
      <table>
        <thead><tr><th>Bin</th><th>Contents</th><th class="q">On hand</th><th class="q">PAR</th><th>Status</th><th>Lot</th><th>Expiry</th><th>Counted</th></tr></thead>
        <tbody>
          {#each rows as r (r.bin.id)}
            <tr class:clickable={!!oncount} onclick={() => oncount?.(r.bin)}>
              <td class="mono code">{r.bin.code}{#if !where && placeName(r.bin.location_id)}<div class="sub">{placeName(r.bin.location_id)}</div>{/if}</td>
              <td>{r.bin.name}{#if r.bin.item_no}<div class="sub">item {r.bin.item_no}</div>{/if}</td>
              <td class="q">
                {#if r.count}
                  <strong>{r.count.method === 'photo' && rangeText(r.count) ? '~' : ''}{r.count.qty}</strong> {unitWord(r.bin.unit, r.count.qty)}
                  {#if r.total !== null}<div class="sub">{r.total} in all</div>{/if}
                  {#if r.count.method === 'photo' && rangeText(r.count)}<div class="sub">could be {rangeText(r.count)}</div>{/if}
                {:else}—{/if}
              </td>
              <td class="q">{r.bin.par ?? '—'}</td>
              <td><span class="tag {r.status}">{statusWord(r.status)}</span></td>
              <td class="mono">{r.bin.lot ?? ''}</td>
              <td class="nowrap">{r.bin.expiry ?? ''}{#if r.expiry}<div class="sub {r.expiry}">{r.expiry === 'expired' ? 'EXPIRED' : 'expires soon'}</div>{/if}</td>
              <td class="nowrap">{when(r)}{#if r.count}<div class="sub">{[r.count.method === 'photo' ? 'photo' : 'by hand', r.count.counted_by_name].filter(Boolean).join(' · ')}</div>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="muted fine">{rows.length} of {tally.bins} bins shown{app.user ? ` · signed in as ${app.user.email}${app.viewOnly ? ' (view only)' : ''}` : ''} · “~” marks a photo estimate · Lot and expiry are what was entered for the bin, not checked at each count{app.lastSync ? ` · refreshed ${app.lastSync.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}</p>
  {:else if tally.bins}
    <p class="muted">Nothing matches.</p>
  {:else}
    <p class="muted">No bins {where ? 'in this location' : 'yet'}.{app.viewOnly ? '' : ' Add them under Bins.'}</p>
  {/if}
  {#if app.user}<button type="button" class="secondary small out" onclick={() => signOut()}>Sign out</button>{/if}
</div>

<style>
  .page { padding: 16px; max-width: 1100px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0; }
  p { margin: 0; }
  .top { align-items: center; }
  .signin .row { align-items: flex-end; flex-wrap: wrap; }
  .signin label { min-width: 200px; }
  .note { display: block; padding: 8px 12px; border-radius: 10px; }
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .tile { display: grid; gap: 2px; text-align: left; background: var(--panel); color: var(--muted); border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; font-size: 13px; font-weight: 500; min-height: 0; }
  .tile .n { font-size: 26px; font-weight: 800; line-height: 1.1; color: var(--ink); }
  .tile.warn .n { color: var(--warn, #9a6200); }
  .tile.bad .n { color: var(--bad, #b3261e); }
  .tile.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  select { width: auto; max-width: 45%; }
  input[type='search'] { font: inherit; font-size: 16px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--ink); min-width: 0; appearance: none; -webkit-appearance: none; }
  .wrap { overflow-x: auto; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  tbody tr:last-child td { border-bottom: 0; }
  th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); white-space: nowrap; }
  .q { text-align: right; white-space: nowrap; }
  .nowrap, .code { white-space: nowrap; }
  .code { font-weight: 700; }
  .sub { font-size: 12px; font-weight: 400; color: var(--muted); font-family: system-ui, sans-serif; }
  .sub.expired { color: var(--bad, #b3261e); font-weight: 700; }
  .sub.soon { color: var(--warn, #9a6200); font-weight: 600; }
  .clickable { cursor: pointer; }
  .tag { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; border: 1px solid var(--line); color: var(--muted); }
  .tag.below { background: var(--bad-soft); border-color: var(--bad); color: var(--bad); }
  .tag.ok { color: var(--accent); border-color: var(--accent); }
  .tag.unsure { color: var(--warn, #9a6200); border-color: currentColor; }
  .fine { font-size: 12px; }
  .out { justify-self: start; }
  @media (max-width: 640px) {
    .tiles { grid-template-columns: repeat(2, 1fr); }
    th, td { padding: 6px 8px; }
  }
</style>
