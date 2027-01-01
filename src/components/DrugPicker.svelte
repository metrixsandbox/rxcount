<script>
  // Finds a drug three ways: scan the package, type an NDC, or search by name. Calls onpick with
  // {item, lot, expiry, warnings} or {unresolved, ...} (an NDC that could not be looked up).
  import Scanner from './Scanner.svelte';
  import { identify, searchByName, itemFromHit, resolveCandidates, lookupErrorMessage } from '../lib/lookup.js';
  import { parseTypedNdc } from '../lib/ndc.js';
  import { app } from '../lib/state.svelte.js';
  import { parseBinLabel } from '../lib/bins.js';

  let { onpick, scanning = $bindable(false), recent = [], continuous = false, hint = 'Start with the barcode. A square 2D barcode carries the lot and expiry. With a striped one, the camera reads them from the printed label as step 2.', describeLabel = 'Count', typeHint = 'or type an NDC or a drug name' } = $props();
  let text = $state('');
  let busy = $state(false);
  let message = $state('');
  let results = $state(null);
  let describe = $state(''); // what was typed, when no lookup found it: it can still be counted by description

  /** For something with no NDC, or when the lookup cannot be made: count it under the words typed. */
  function byDescription() {
    const description = describe;
    describe = '';
    message = '';
    results = null;
    text = '';
    onpick({ item: null, description, lot: null, expiry: null, warnings: [], method: 'manual' });
  }

  async function handle(raw, fromCamera = false) {
    busy = true;
    message = '';
    results = null;
    describe = '';
    try {
      const binId = fromCamera && parseBinLabel(raw);
      if (binId) {
        const bin = app.bins.find((b) => b.id === binId);
        message = `That is a bin label${bin ? ` (${bin.code}, ${bin.name})` : ''}, not a package. Scan the barcode on the package itself; bins are under the Bins tab.`;
        return;
      }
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
        if (!results.length) {
          message = 'No drug by that name or NDC.';
          describe = raw;
        }
      }
    } catch (e) {
      message = lookupErrorMessage(e);
      if (!fromCamera) describe = raw;
    } finally {
      busy = false;
    }
  }

  async function pickPackage(product, pkg) {
    busy = true;
    message = '';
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
      message = lookupErrorMessage(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="stack">
  {#if scanning}
    <Scanner {continuous} onresult={(t) => { if (!continuous) scanning = false; handle(t, true); }} onclose={() => (scanning = false)} />
  {:else}
    <button type="button" class="big" onclick={() => { message = ''; scanning = true; }} disabled={busy}>Scan the barcode</button>
    <p class="muted hint">{hint}</p>
    <form class="row" onsubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) handle(text.trim()); }}>
      <input class="grow" type="text" bind:value={text} placeholder={typeHint} aria-label="NDC or drug name" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search" />
      <button type="submit" class="secondary" disabled={busy || !text.trim()}>Find</button>
    </form>
  {/if}
  {#if busy}<p class="muted" role="status">Looking it up…</p>{/if}
  {#if message}<p class="error" role="alert">{message}</p>{/if}
  {#if describe && !scanning && !busy}
    <button type="button" class="secondary" onclick={byDescription}>{describeLabel} “{describe.length > 30 ? `${describe.slice(0, 30)}…` : describe}” without a lookup</button>
  {/if}
  {#if recent.length && !scanning && !results}
    <div class="row">
      {#each recent as item (item.ndc11)}
        <button type="button" class="secondary small pkg" onclick={() => onpick({ item, lot: null, expiry: null, warnings: [], method: 'manual' })}>{item.name} {item.strength}</button>
      {/each}
    </div>
  {/if}
  {#if results?.length}
    <p class="muted">Pick the package that matches the NDC on the label.</p>
    <ul class="results">
      {#each results as p (p.product_ndc + p.labeler)}
        <li>
          <div><strong>{p.generic || p.brand}</strong> {p.strength} <span class="muted">{p.form} · {p.labeler}</span></div>
          <div class="row">
            {#each p.packages as pkg (pkg.ndc)}
              <button type="button" class="secondary small pkg" onclick={() => pickPackage(p, pkg)} disabled={busy}>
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
  .pkg { min-height: 44px; text-align: left; } /* the choice that decides what gets counted: no small targets */
  .results { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .results li { display: grid; gap: 6px; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
  p { margin: 0; }
  .hint { font-size: 14px; }
</style>
