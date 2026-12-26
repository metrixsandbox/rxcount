<script>
  import DrugPicker from './DrugPicker.svelte';
  import EntryForm from './EntryForm.svelte';
  import LocationPicker from './LocationPicker.svelte';
  import { app, addEntry, voidEntry, rememberItem, learnScannedLot } from '../lib/state.svelte.js';
  import { hyphen11 } from '../lib/ndc.js';
  import { expiryFlag } from '../lib/counts.js';

  let draft = $state(null);
  let scanning = $state(false);
  let saved = $state('');
  // Rapid mode: every scan that carries a lot and expiry is saved at once as one package, camera left open.
  let rapid = $state(localStorage.getItem('rapid') === '1');
  $effect(() => localStorage.setItem('rapid', rapid ? '1' : '0'));
  let last = $state(null); // the scan just saved in rapid mode
  let rapidCount = $state(0);

  async function picked(r) {
    if (!(rapid && r.method === 'scan')) return (draft = r);
    if (!r.item || !r.lot || !r.expiry) {
      // A linear barcode has no lot or expiry: stop for this one so they can be read from the label or typed.
      scanning = false;
      const missing = [!r.lot && 'lot', !r.expiry && 'expiry'].filter(Boolean).join(' or ');
      draft = { ...r, autoRead: !!r.item, warnings: [...(r.warnings ?? []), r.item ? `This barcode has no ${missing}. Point the camera at the printed lot and expiry.` : 'This NDC could not be looked up.'] };
      return;
    }
    await rememberItem(r.item);
    await addEntry({ ndc11: r.item.ndc11, lot: r.lot, expiry: r.expiry, qty: 1, unit: 'package', method: 'scan' });
    // A barcode lot is certain: it teaches the label reader this manufacturer's lot format.
    learnScannedLot(r.item.ndc11, r.lot).catch((e) => console.error('Could not record the lot format:', e));
    rapidCount++;
    last = { item: r.item, lot: r.lot, expiry: r.expiry, n: 1, flag: expiryFlag(r.expiry), warnings: r.warnings ?? [] };
    if (last.flag === 'expired') navigator.vibrate?.([120, 80, 120, 80, 120]);
  }

  async function oneMore() {
    await addEntry({ ndc11: last.item.ndc11, lot: last.lot, expiry: last.expiry, qty: 1, unit: 'package', method: 'scan' });
    last.n++;
    rapidCount++;
  }

  const here = $derived(app.entries.filter((e) => (e.location_id ?? null) === (app.locationId ?? null)).slice(-20).reverse());
  const label = (e) => (e.ndc11 ? `${app.items[e.ndc11]?.name ?? hyphen11(e.ndc11)} ${app.items[e.ndc11]?.strength ?? ''}` : e.description);

  async function save(fields) {
    const wasScan = draft.method === 'scan';
    if (draft.item) await rememberItem(draft.item);
    await addEntry({ ...fields, method: draft.method });
    if (draft.method === 'scan' && draft.lot && fields.lot === draft.lot) learnScannedLot(draft.item?.ndc11, draft.lot).catch((e) => console.error('Could not record the lot format:', e));
    saved = `Saved ${fields.qty} × ${draft.item?.name ?? fields.description}`;
    draft = null;
    scanning = wasScan; // straight back to the camera for the next package
    last = null;
    setTimeout(() => (saved = ''), 2500);
  }
</script>

<div class="stack">
  <LocationPicker />
  {#if draft}
    <EntryForm {draft} onsave={save} oncancel={() => (draft = null)} saveLabel={draft.method === 'scan' ? 'Save and scan next' : 'Save'} />
  {:else}
    <label class="check"><input type="checkbox" bind:checked={rapid} /> Rapid scan: save each 2D barcode at once (lot and expiry included, quantity 1)</label>
    <DrugPicker bind:scanning continuous={rapid} onpick={picked} />
    {#if rapid && last}
      <div class={['card', 'lastscan', last.flag]} role="status">
        <div class="grow">
          <div><strong>{last.item.name}</strong> {last.item.strength}</div>
          <div class="num">Lot <strong>{last.lot}</strong> · Exp <strong>{last.expiry}</strong>{last.n > 1 ? ` · ×${last.n}` : ''}</div>
          {#if last.flag === 'expired'}<div class="chip bad">EXPIRED</div>{:else if last.flag === 'soon'}<div class="chip warn">Expires within 90 days</div>{/if}
          {#each last.warnings as w}<div class="chip warn">{w}</div>{/each}
        </div>
        <button type="button" class="secondary" onclick={oneMore} aria-label="Add one more of the same">+1</button>
      </div>
      <p class="muted">{rapidCount} saved this run. Use +1 for another package with the same barcode.</p>
    {/if}
  {/if}
  {#if saved}<p class="chip ok" role="status">{saved}</p>{/if}

  {#if here.length}
    <section class="stack">
      <h2>Counted here</h2>
      <ul>
        {#each here as e (e.id)}
          <li class={{ voided: e.voided_at }}>
            <div class="grow">
              <div><strong class="num">{e.qty}</strong> {e.unit === 'package' ? 'pkg' : 'ea'} · {label(e)}</div>
              <div class="muted small">
                {e.lot ? `lot ${e.lot} · ` : ''}{e.expiry ? `exp ${e.expiry} · ` : ''}{new Date(e.counted_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{e.counted_by_name ? ` · ${e.counted_by_name}` : ''}{app.configured && e._dirty ? ' · not sent yet' : ''}
              </div>
            </div>
            {#if e.voided_at}<span class="muted small">voided</span>
            {:else}<button type="button" class="danger small" onclick={() => confirm('Void this entry? It stays in the record, crossed out.') && voidEntry(e.id)}>Void</button>{/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 8px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--line); }
  li.voided .grow { text-decoration: line-through; opacity: 0.55; }
  .grow { flex: 1; min-width: 0; }
  .small { font-size: 13px; }
  .check { display: flex; align-items: center; gap: 8px; color: var(--ink); font-size: 15px; }
  .check input { width: 20px; height: 20px; flex: none; }
  .lastscan { display: flex; gap: 10px; align-items: center; border-left: 6px solid var(--accent); }
  .lastscan.expired { border-left-color: var(--bad); }
  .lastscan.soon { border-left-color: var(--warn); }
  .lastscan button { font-size: 20px; padding: 14px 18px; }
  .lastscan .chip { margin-top: 4px; }
  p { margin: 0; justify-self: start; }
</style>
