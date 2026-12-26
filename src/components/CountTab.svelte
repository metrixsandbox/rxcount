<script>
  import DrugPicker from './DrugPicker.svelte';
  import EntryForm from './EntryForm.svelte';
  import LocationPicker from './LocationPicker.svelte';
  import { app, addEntry, voidEntry, rememberItem } from '../lib/state.svelte.js';
  import { hyphen11 } from '../lib/ndc.js';

  let draft = $state(null);
  let scanning = $state(false);
  let saved = $state('');

  const here = $derived(app.entries.filter((e) => (e.location_id ?? null) === (app.locationId ?? null)).slice(-20).reverse());
  const label = (e) => (e.ndc11 ? `${app.items[e.ndc11]?.name ?? hyphen11(e.ndc11)} ${app.items[e.ndc11]?.strength ?? ''}` : e.description);

  async function save(fields) {
    const wasScan = draft.method === 'scan';
    if (draft.item) await rememberItem(draft.item);
    await addEntry({ ...fields, method: draft.method });
    saved = `Saved ${fields.qty} × ${draft.item?.name ?? fields.description}`;
    draft = null;
    scanning = wasScan; // straight back to the camera for the next package
    setTimeout(() => (saved = ''), 2500);
  }
</script>

<div class="stack">
  <LocationPicker />
  {#if draft}
    <EntryForm {draft} onsave={save} oncancel={() => (draft = null)} saveLabel={draft.method === 'scan' ? 'Save and scan next' : 'Save'} />
  {:else}
    <DrugPicker bind:scanning onpick={(r) => (draft = r)} />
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
                {e.lot ? `lot ${e.lot} · ` : ''}{e.expiry ? `exp ${e.expiry} · ` : ''}{new Date(e.counted_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{e.counted_by_name ? ` · ${e.counted_by_name}` : ''}{e._dirty ? ' · not sent yet' : ''}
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
  p { margin: 0; justify-self: start; }
</style>
