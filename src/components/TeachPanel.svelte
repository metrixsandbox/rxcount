<script>
  // Teach the photo reader with known amounts: photograph stock you have counted and say how many there are.
  import { onMount } from 'svelte';
  import { fileToCanvas } from '../lib/image.js';
  import { supabase } from '../lib/supabase.js';
  import { saveExample, listExamples, retireExample } from '../lib/examples.js';

  let canvas = null;
  let preview = $state('');
  let label = $state('');
  let quantity = $state('');
  let unit = $state('package');
  let note = $state('');
  let busy = $state(false);
  let error = $state('');
  let saved = $state('');
  let examples = $state(null);

  const refresh = () => listExamples(supabase).then((r) => (examples = r), (e) => (error = `Could not load the examples: ${e.message}`));
  onMount(refresh);

  async function take(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    error = '';
    saved = '';
    try {
      canvas = await fileToCanvas(file, 1024);
      preview = canvas.toDataURL('image/jpeg', 0.8);
    } catch (err) {
      error = `Could not read that photo (${err.message}).`;
    }
  }

  async function save(e) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      const row = await saveExample(supabase, canvas, { label, quantity, unit, note });
      saved = `Saved: ${row.quantity} × ${row.label}`;
      canvas = null;
      preview = '';
      quantity = '';
      note = '';
      await refresh();
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  async function retire(ex) {
    if (!confirm(`Stop using "${ex.label}" as an example?`)) return;
    try {
      await retireExample(supabase, ex.id);
      await refresh();
    } catch (err) {
      error = err.message;
    }
  }
</script>

<div class="stack">
  {#if !preview}
    <label class="shoot">
      <input type="file" accept="image/*" capture="environment" onchange={take} />
      <span>Photograph a known amount</span>
    </label>
    <p class="muted">Count something by hand, photograph it the way you would during a count, and enter the amount. The reader is shown the closest few examples with every new photo, so teach the cases it gets wrong: full bins, rows that run deep, stacked cartons, a tray of loose tablets.</p>
  {:else}
    <img src={preview} alt="The counted stock that was photographed" />
    <form class="stack" onsubmit={save}>
      <label>What does it show?
        <input type="text" bind:value={label} placeholder="e.g. ondansetron 4 mg vials, blue fridge bin" required />
      </label>
      <div class="row">
        <label class="grow">Amount you counted
          <input class="num" type="number" inputmode="decimal" min="0" step="any" bind:value={quantity} required />
        </label>
        <label class="grow">Unit
          <select bind:value={unit}><option value="package">packages</option><option value="each">each</option></select>
        </label>
      </div>
      <label>How is it arranged? <input type="text" bind:value={note} placeholder="optional, e.g. 5 across, 3 rows deep" /></label>
      <div class="row">
        <button type="submit" class="grow" disabled={busy || !label.trim() || quantity === '' || quantity === null}>{busy ? 'Saving…' : 'Save example'}</button>
        <button type="button" class="secondary" onclick={() => { preview = ''; canvas = null; }} disabled={busy}>Retake</button>
      </div>
    </form>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if saved}<p class="chip ok" role="status">{saved}</p>{/if}

  <section class="stack">
    <h2>Examples in use{examples ? ` (${examples.length})` : ''}</h2>
    {#if examples === null}<p class="muted">Loading…</p>
    {:else if !examples.length}<p class="muted">None yet. Estimates are uncalibrated until you add some.</p>
    {:else}
      <ul>
        {#each examples as ex (ex.id)}
          <li>
            <div class="grow">
              <div><strong class="num">{ex.quantity}</strong> {ex.unit === 'package' ? 'pkg' : 'ea'} · {ex.label}</div>
              <div class="muted small">
                {ex.source === 'correction' ? `correction${ex.ai_quantity != null ? ` (was estimated ${ex.ai_quantity})` : ''}` : 'taught'}{ex.note ? ` · ${ex.note}` : ''} · {new Date(ex.created_at).toLocaleDateString()}
              </div>
            </div>
            <button type="button" class="danger small" onclick={() => retire(ex)}>Remove</button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  img { width: 100%; border-radius: 12px; display: block; }
  .shoot { display: block; }
  .shoot input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .shoot span {
    display: block; text-align: center; padding: 18px; font-size: 18px; font-weight: 600; border-radius: 10px;
    background: var(--accent); color: #fff; cursor: pointer;
  }
  @media (prefers-color-scheme: dark) { .shoot span { color: #06231d; } }
  .shoot input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 8px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--line); }
  .grow { flex: 1; min-width: 0; }
  .small { font-size: 13px; }
  p { margin: 0; }
  p.chip { justify-self: start; }
</style>
