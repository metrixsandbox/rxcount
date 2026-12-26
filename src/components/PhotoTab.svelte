<script>
  // Photograph a shelf, bin or label; Claude lists what it can read; a person confirms each line.
  import LocationPicker from './LocationPicker.svelte';
  import TeachPanel from './TeachPanel.svelte';
  import { saveExample } from '../lib/examples.js';
  import { fileToCanvas, canvasToBase64 } from '../lib/image.js';
  import { supabase } from '../lib/supabase.js';
  import { identify } from '../lib/lookup.js';
  import { app, addEntry, rememberItem } from '../lib/state.svelte.js';

  let mode = $state('read'); // 'read' a photo for the count, or 'teach' with a known amount
  let preview = $state('');
  let image = '';
  let canvas = null;
  let examplesUsed = $state(0);
  let hint = $state('');
  let busy = $state(false);
  let error = $state('');
  let rows = $state(null);
  let problems = $state([]);

  const ready = $derived(app.configured && app.user);

  async function take(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    error = '';
    rows = null;
    try {
      canvas = await fileToCanvas(file, 1568);
      image = canvasToBase64(canvas);
      preview = `data:image/jpeg;base64,${image}`;
    } catch (err) {
      error = `Could not read that photo (${err.message}).`;
    }
  }

  async function send() {
    busy = true;
    error = '';
    try {
      const { data, error: fnError } = await supabase.functions.invoke('identify', { body: { image, media_type: 'image/jpeg', hint } });
      if (fnError) {
        let detail = fnError.message;
        try { detail = (await fnError.context.json()).error ?? detail; } catch { /* keep the generic message */ }
        throw new Error(detail);
      }
      problems = data.problems ?? [];
      examplesUsed = data.examples_used ?? 0;
      rows = (data.items ?? []).map((r, i) => ({ ...r, id: i, qty: r.quantity ?? '', state: 'new', matched: null, taught: '', description: [r.name, r.strength, r.form].filter(Boolean).join(' ') }));
      // Check each NDC that was read against the drug databases, so the person sees both readings side by side.
      for (const row of rows) {
        if (!row.ndc) continue;
        identify(row.ndc, app.items).then((r) => { row.matched = r?.item ?? false; }, () => { row.matched = false; });
      }
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }

  async function add(row) {
    const qty = Number(row.qty);
    if (row.qty === '' || !Number.isFinite(qty) || qty < 0) return;
    if (row.matched) await rememberItem(row.matched);
    await addEntry({
      ndc11: row.matched ? row.matched.ndc11 : null,
      description: row.description,
      lot: row.lot || null,
      expiry: /^\d{4}-\d{2}-\d{2}$/.test(row.expiry ?? '') ? row.expiry : null,
      qty,
      unit: row.unit,
      method: 'photo_ai',
      note: row.quantity_is_exact ? null : 'estimated from a photo',
    });
    row.state = 'added';
  }

  // A photo of one product with a confirmed amount is a ready-made training example.
  async function teach(row) {
    row.taught = 'saving';
    try {
      await saveExample(supabase, canvas, {
        label: row.description,
        ndc11: row.matched ? row.matched.ndc11 : null,
        quantity: row.qty,
        unit: row.unit,
        note: hint,
        source: Number(row.qty) === row.quantity ? 'taught' : 'correction',
        aiQuantity: row.quantity,
      });
      row.taught = 'saved';
    } catch (err) {
      row.taught = '';
      error = `Could not save the example: ${err.message}`;
    }
  }

  function again() {
    preview = '';
    image = '';
    canvas = null;
    rows = null;
    hint = '';
    error = '';
  }
</script>

<div class="stack">
  {#if !ready}
    <div class="card stack">
      <h2>Photo identification needs the shared database</h2>
      <p class="muted">{app.configured ? 'Sign in on the Setup tab to use it.' : 'Connect the app to Supabase and deploy the identify function (see the README), then sign in.'}</p>
    </div>
  {:else}
    <div class="row" role="group" aria-label="Mode">
      <button type="button" class={['grow', { secondary: mode !== 'read' }]} aria-pressed={mode === 'read'} onclick={() => (mode = 'read')}>Read a photo</button>
      <button type="button" class={['grow', { secondary: mode !== 'teach' }]} aria-pressed={mode === 'teach'} onclick={() => (mode = 'teach')}>Teach it</button>
    </div>
  {/if}
  {#if ready && mode === 'teach'}
    <TeachPanel />
  {:else if ready}
    <LocationPicker />
    {#if !preview}
      <label class="shoot">
        <input type="file" accept="image/*" capture="environment" onchange={take} />
        <span>Photograph a shelf, bin or label</span>
      </label>
      <p class="muted">Best for items with no barcode, or a quick shelf estimate. The photo is sent to Claude (Anthropic) to be read, so keep patient labels out of the frame. Every line is yours to check before it is saved.</p>
    {:else}
      <img src={preview} alt="The stock that was photographed" />
      {#if !rows}
        <label>Anything to tell the reader? <input type="text" bind:value={hint} placeholder="optional, e.g. two rows deep" /></label>
        <div class="row">
          <button type="button" class="grow" onclick={send} disabled={busy}>{busy ? 'Reading the photo…' : 'Read this photo'}</button>
          <button type="button" class="secondary" onclick={again} disabled={busy}>Retake</button>
        </div>
      {/if}
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#if rows}
      <p class="muted">{examplesUsed ? `Calibrated with ${examplesUsed} of your examples.` : 'No training examples were used. Add some under “Teach it” for better estimates.'}</p>
      {#each problems as p}<p class="chip warn">{p}</p>{/each}
      {#if !rows.length}<p>No medication could be read in this photo.</p>{/if}
      {#each rows as row (row.id)}
        <div class={['card', 'stack', { done: row.state === 'skipped' }]}>
          <div class="row">
            <span class="chip {row.confidence === 'high' ? 'ok' : row.confidence === 'medium' ? 'info' : 'warn'}">{row.confidence} confidence</span>
            {#if !row.quantity_is_exact}<span class="chip warn">quantity estimated</span>{/if}
          </div>
          <label>Read from the photo <input type="text" bind:value={row.description} disabled={row.state !== 'new'} /></label>
          {#if row.ndc}
            <p class="muted">
              NDC read: <span class="mono">{row.ndc}</span>
              {#if row.matched}<br />Database says: <strong>{row.matched.name} {row.matched.strength}</strong>. Check it matches the label.
              {:else if row.matched === false}<br />Not found in the drug databases; it will be saved by description.{/if}
            </p>
          {/if}
          {#if row.note}<p class="muted">{row.note}</p>{/if}
          <div class="row">
            <label class="grow">Lot <input type="text" bind:value={row.lot} disabled={row.state !== 'new'} /></label>
            <label class="grow">Expiry <input type="date" bind:value={row.expiry} disabled={row.state !== 'new'} /></label>
          </div>
          <div class="row">
            <label class="grow">Quantity <input class="num" type="number" inputmode="decimal" min="0" step="any" bind:value={row.qty} disabled={row.state !== 'new'} /></label>
            <label class="grow">Unit
              <select bind:value={row.unit} disabled={row.state !== 'new'}><option value="package">packages</option><option value="each">each</option></select>
            </label>
          </div>
          {#if row.state === 'new'}
            <div class="row">
              <button type="button" class="grow" onclick={() => add(row)} disabled={row.qty === '' || row.qty === null || !row.description.trim()}>Confirm and add</button>
              <button type="button" class="secondary" onclick={() => (row.state = 'skipped')}>Skip</button>
            </div>
          {:else}
            <p class="muted">{row.state === 'added' ? 'Added to the count.' : 'Skipped.'}</p>
            {#if row.state === 'added' && rows.length === 1}
              {#if row.taught === 'saved'}<p class="chip ok">Saved as a training example</p>
              {:else}
                <button type="button" class="secondary" onclick={() => teach(row)} disabled={row.taught === 'saving'}>
                  {row.taught === 'saving' ? 'Saving…' : Number(row.qty) === row.quantity ? 'Use this photo as a training example' : `Teach it: this photo is ${row.qty}, not ${row.quantity ?? 'unknown'}`}
                </button>
              {/if}
            {/if}
          {/if}
        </div>
      {/each}
      <button type="button" class="secondary" onclick={again}>Photograph something else</button>
    {/if}
  {/if}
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
  .done { opacity: 0.6; }
  p { margin: 0; }
  p.chip { justify-self: start; }
</style>
