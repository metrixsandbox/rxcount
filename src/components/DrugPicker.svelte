<script>
  // Finds a drug three ways: scan the package, type an NDC, or search by name. Calls onpick with
  // {item, lot, expiry, warnings} or {unresolved, ...} (an NDC that could not be looked up).
  import Scanner from './Scanner.svelte';
  import { identify, searchByName, itemFromHit, resolveCandidates } from '../lib/lookup.js';
  import { parseTypedNdc } from '../lib/ndc.js';
  import { app } from '../lib/state.svelte.js';

  let { onpick, scanning = $bindable(false), recent = [], continuous = false } = $props();
  let text = $state('');
  let busy = $state(false);
  let message = $state('');
  let results = $state(null);

  async function handle(raw, fromCamera = false) {
    busy = true;
    message = '';
    results = null;
    try {
      const r = await identify(raw, app.items);
      if (r) {
        if (!r.item && !r.unresolved) message = 'That barcode has no NDC in it (not a US drug package code).';
        else {
          text = '';
          onpick({ ...r, method: fromCamera ? 'scan' : 'manual' });
        }
      } else if (fromCamera) {
        message = `Read "${raw.slice(0, 40)}", which is not a drug barcode.`;
      } else {
        const found = await searchByName(raw);
        results = found.products.slice(0, 30);
        if (!results.length) message = 'No drug by that name or NDC.';
      }
    } catch (e) {
      message = `Lookup failed: ${e.message}`;
    } finally {
      busy = false;
    }
  }

  async function pickPackage(product, pkg) {
    busy = true;
    try {
      const typed = parseTypedNdc(pkg.ndc);
      const hits = typed ? await resolveCandidates(typed.candidates) : [];
      const item = hits.length
        ? itemFromHit(hits[0])
        : null;
      if (item) onpick({ item: { ...item, package_description: item.package_description || pkg.description }, lot: null, expiry: null, warnings: [], method: 'manual' });
      else message = 'Could not confirm that package.';
      results = null;
      text = '';
    } catch (e) {
      message = `Lookup failed: ${e.message}`;
    } finally {
      busy = false;
    }
  }
</script>

<div class="stack">
  {#if scanning}
    <Scanner {continuous} onresult={(t) => { if (!continuous) scanning = false; handle(t, true); }} onclose={() => (scanning = false)} />
  {:else}
    <button type="button" class="big" onclick={() => (scanning = true)} disabled={busy}>Scan a package</button>
    <form class="row" onsubmit={(e) => { e.preventDefault(); if (text.trim()) handle(text.trim()); }}>
      <input class="grow" type="text" bind:value={text} placeholder="or type an NDC or a drug name" aria-label="NDC or drug name" autocomplete="off" autocapitalize="off" />
      <button type="submit" class="secondary" disabled={busy || !text.trim()}>{busy ? '…' : 'Find'}</button>
    </form>
  {/if}
  {#if message}<p class="error" role="alert">{message}</p>{/if}
  {#if recent.length && !scanning && !results}
    <div class="row">
      {#each recent as item (item.ndc11)}
        <button type="button" class="secondary small" onclick={() => onpick({ item, lot: null, expiry: null, warnings: [], method: 'manual' })}>{item.name} {item.strength}</button>
      {/each}
    </div>
  {/if}
  {#if results?.length}
    <ul class="results">
      {#each results as p (p.product_ndc + p.labeler)}
        <li>
          <div><strong>{p.generic || p.brand}</strong> {p.strength} <span class="muted">{p.form} · {p.labeler}</span></div>
          <div class="row">
            {#each p.packages as pkg (pkg.ndc)}
              <button type="button" class="secondary small" onclick={() => pickPackage(p, pkg)} disabled={busy}>
                <span class="mono">{pkg.ndc}</span> <span class="muted">{pkg.description.split(' in 1 ')[0].toLowerCase()}</span>
              </button>
            {/each}
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .big { padding: 18px; font-size: 18px; }
  .results { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .results li { display: grid; gap: 6px; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
  p { margin: 0; }
</style>
