<script>
  // Setting up a shelf, drawer or divided bin that holds several products: one photo, and the server lists
  // what is kept there. The person corrects the list, and each line becomes a pocket with its own PAR.
  import PhotoButton from './PhotoButton.svelte';
  import PocketBoxes from './PocketBoxes.svelte';
  import { fileToCanvas, markCanvas } from '../lib/image.js';
  import { askPhoto } from '../lib/photoask.js';
  import { app, saveShelf } from '../lib/state.svelte.js';
  import { UNIT_CHOICES, pocketsOf, cleanShelf } from '../lib/bins.js';

  let { locationId = '', shelf = '', onclose } = $props();

  const adding = !!shelf; // more pockets for a shelf already on the list
  let code = $state(shelf);
  let where = $state(locationId);
  let rows = $state([]);
  let canvas = null;
  let preview = $state('');
  let busy = $state(false);
  let saving = $state(false);
  let error = $state('');
  let problems = $state([]);

  const canAsk = $derived(app.configured && !!app.user);
  let redraw = $state(null); // the row whose edges are being drawn again
  const named = $derived(rows.filter((r) => r.name.trim()));
  const unread = $derived(rows.filter((r) => !r.name.trim()).length);

  /** A box was drawn on the photo: it is a new pocket, or the new edges of the one being redrawn. */
  function drawn(region) {
    if (redraw !== null && rows[redraw]) rows[redraw].region = region;
    else rows = [...rows, { name: '', arrangement: '', unit: 'box', per_pack: '', par: '', region }];
    redraw = null;
  }
  const already = $derived.by(() => {
    try { return pocketsOf(app.bins, cleanShelf(code), where || null); } catch { return []; }
  });

  async function take(file) {
    error = '';
    try {
      canvas = await fileToCanvas(file, 2000);
      preview = canvas.toDataURL('image/jpeg', 0.7);
      // Edges belong to the photo they were drawn on.
      rows = [];
      problems = [];
      redraw = null;
    } catch (e) {
      error = `Could not read that photo (${e.message}).`;
    }
  }

  /** Reads what is inside each drawn box, for the pockets not yet named. */
  async function find() {
    if (busy || !canvas || !rows.length) return;
    busy = true;
    error = '';
    try {
      const data = await askPhoto(markCanvas(canvas, rows.map((r) => r.region)), { layout: true, boxes: rows.length });
      problems = data.problems ?? [];
      let filled = 0;
      for (const p of data.pockets ?? []) {
        const r = rows[Number(p.n) - 1];
        if (!r || r.name.trim() || !p.name || /not legible/i.test(p.name)) continue;
        Object.assign(r, { name: p.name, arrangement: p.arrangement ?? '', unit: p.unit ?? 'each', per_pack: p.per_pack ?? '' });
        filled++;
      }
      if (!filled) error = 'Nothing could be read inside the boxes. Type what each pocket holds.';
    } catch (e) {
      error = `The pockets could not be read from the photo: ${e.message} Type what each pocket holds.`;
    } finally {
      busy = false;
    }
  }

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    saving = true;
    error = '';
    try {
      if (unread) throw new Error(`Say what is kept in ${unread === 1 ? 'the pocket' : 'each pocket'} with no name, or remove it.`);
      const made = await saveShelf(code, where || null, rows);
      onclose(`${adding ? 'Added' : 'Set up'} ${cleanShelf(code)}: ${made.length} pocket${made.length === 1 ? '' : 's'}. Tap “Count” on it to count them all from one photo.`);
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<form class="card stack" onsubmit={save} aria-label="Set up a shelf">
  <h2>{adding ? `More pockets for ${shelf}` : 'A shelf or drawer with several pockets'}</h2>
  <p class="muted">For a drawer, tray or divided bin that holds more than one product. Each product gets its own pocket with its own PAR, and the whole shelf is counted from one photo.</p>
  {#if !adding}
    <div class="row">
      <label class="code">Shelf code <input type="text" bind:value={code} placeholder="02-01" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" /></label>
      <label class="grow">Where
        <select bind:value={where}>
          <option value="">No location</option>
          {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </label>
    </div>
    {#if already.length}<p class="chip warn">{cleanShelf(code)} already has {already.length} pocket{already.length === 1 ? '' : 's'} here. What you add is added to them.</p>{/if}
  {/if}

  {#if preview}
    <p class="chip info status" role="status">{redraw !== null ? `Drag a new box round pocket ${already.length + redraw + 1}.` : rows.length ? 'Drag a box round the next pocket: one product in each box.' : 'Drag a box round each pocket on the photo: one product in each box.'}</p>
    <PocketBoxes src={preview} boxes={rows.map((r) => r.region)} active={redraw} ondrawn={drawn} disabled={busy || saving} />
  {/if}
  <PhotoButton label={preview ? 'Take the photo again' : 'Photograph the whole shelf'} quiet={!!preview} hint="The whole shelf or drawer, from above, labels readable." onphoto={take} disabled={busy || saving} />
  {#if !preview}<p class="muted hint">From above, with the whole shelf in the picture. Then you draw the edges of each pocket on the photo, so that every product has its own place.</p>{/if}
  {#if busy}<p class="chip info status" role="status">Reading what is in each box…</p>{/if}
  {#if preview && canAsk && !busy && unread}<button type="button" class="secondary" onclick={find}>Read what is in {unread === 1 ? 'the unnamed box' : `the ${unread} unnamed boxes`}</button>{/if}
  {#each problems as p (p)}<p class="chip warn status">{p}</p>{/each}

  {#if named.length}<p class="muted">Check each line against the shelf: the name and strength above all. Set each PAR.</p>{/if}
  {#each rows as r, i (r)}
    <fieldset class={["pocket stack", { on: redraw === i }]}>
      <legend><span class="tag">{i + 1}</span> Pocket {already.length + i + 1}</legend>
      <label>What is kept in it <input type="text" bind:value={r.name} placeholder="Rituxan 500 mg/50 mL" autocomplete="off" /></label>
      <label>How it sits <input type="text" bind:value={r.arrangement} placeholder="cartons on end, one layer" autocomplete="off" /></label>
      <div class="row">
        <label class="num">PAR <input type="number" inputmode="decimal" min="0" step="any" bind:value={r.par} placeholder="none" /></label>
        <label class="grow">Counted in
          <select bind:value={r.unit}>
            {#each [...new Set([...UNIT_CHOICES, r.unit])] as u (u)}<option value={u}>{u}</option>{/each}
          </select>
        </label>
        {#if r.unit !== 'each'}<label class="num">In each <input type="number" inputmode="decimal" min="0" step="any" bind:value={r.per_pack} placeholder="10" /></label>{/if}
      </div>
      <div class="row">
        <button type="button" class="secondary small grow" onclick={() => (redraw = redraw === i ? null : i)}>{redraw === i ? 'Cancel' : 'Draw its edges again'}</button>
        <button type="button" class="secondary small grow" onclick={() => { rows = rows.filter((x) => x !== r); redraw = null; }}>Remove</button>
      </div>
    </fieldset>
  {/each}

  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="row">
    <button type="submit" class="grow" disabled={saving || busy || !rows.length}>{saving ? 'Saving…' : `Save ${rows.length || ''} pocket${rows.length === 1 ? '' : 's'}`}</button>
    <button type="button" class="secondary" onclick={() => onclose('')} disabled={saving}>Cancel</button>
  </div>
</form>

<style>
  p { margin: 0; }
  .code { width: 8.5em; flex: none; }
  .num { width: 5.5em; flex: none; }
  .grow { flex: 1; min-width: 0; }
  .hint { font-size: 14px; }
  .status { display: block; justify-self: stretch; padding: 10px 14px; border-radius: 10px; }
  .pocket { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin: 0; }
  .pocket legend { font-weight: 700; font-size: 14px; padding: 0 6px; }
  .pocket.on { border-color: #ff00c8; }
  .tag { background: #ff00c8; color: #fff; padding: 1px 6px; border-radius: 4px; }
</style>
