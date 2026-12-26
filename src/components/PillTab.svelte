<script>
  // Count loose tablets from a photo. The picture never leaves the phone.
  import DrugPicker from './DrugPicker.svelte';
  import EntryForm from './EntryForm.svelte';
  import LocationPicker from './LocationPicker.svelte';
  import { countPills } from '../lib/pillcount.js';
  import { fileToCanvas } from '../lib/image.js';
  import { app, addEntry, rememberItem } from '../lib/state.svelte.js';

  let view = $state(); // the canvas on screen
  let photo = null; // untouched copy of the picture
  let markers = $state([]); // [{x, y, n}]
  let radius = $state(12);
  let warnings = $state([]);
  let removing = $state(false);
  let error = $state('');
  let hasPhoto = $state(false);
  let trays = $state([]); // counts of trays already added to the running total
  let draft = $state(null);
  let saved = $state('');

  const onTray = $derived(markers.reduce((s, m) => s + m.n, 0));
  const total = $derived(trays.reduce((s, n) => s + n, 0) + (hasPhoto ? onTray : 0));
  const recent = $derived([...new Set(app.entries.filter((e) => e.ndc11).map((e) => e.ndc11).reverse())].slice(0, 4).map((n) => app.items[n]).filter(Boolean));

  async function take(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    error = '';
    try {
      photo = await fileToCanvas(file, 1280);
      const img = photo.getContext('2d').getImageData(0, 0, photo.width, photo.height);
      const r = countPills(img);
      markers = r.blobs.map((b) => ({ x: b.x, y: b.y, n: b.n }));
      radius = Math.max(8, r.radius || photo.width * 0.02);
      warnings = r.warnings;
      hasPhoto = true;
    } catch (err) {
      error = `Could not read that photo (${err.message}).`;
    }
  }

  $effect(() => {
    if (!view || !hasPhoto || !photo) return;
    view.width = photo.width;
    view.height = photo.height;
    const ctx = view.getContext('2d');
    ctx.drawImage(photo, 0, 0);
    ctx.lineWidth = Math.max(2, radius * 0.18);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(radius * 1.1)}px system-ui, sans-serif`;
    for (const m of markers) {
      ctx.beginPath();
      ctx.arc(m.x, m.y, radius * 0.8, 0, Math.PI * 2);
      ctx.fillStyle = m.n > 1 ? 'rgba(200, 110, 0, 0.85)' : 'rgba(15, 110, 95, 0.8)';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      if (m.n > 1) {
        ctx.fillStyle = '#fff';
        ctx.fillText(String(m.n), m.x, m.y);
      }
    }
  });

  function tap(e) {
    const box = view.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * view.width;
    const y = ((e.clientY - box.top) / box.height) * view.height;
    let best = -1, bestD = (radius * 1.4) ** 2;
    markers.forEach((m, i) => {
      const d = (m.x - x) ** 2 + (m.y - y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    });
    if (removing) {
      if (best === -1) return;
      if (markers[best].n > 1) markers[best].n--;
      else markers.splice(best, 1);
    } else if (best !== -1) markers[best].n++;
    else markers.push({ x, y, n: 1 });
    navigator.vibrate?.(15);
  }

  function nextTray() {
    trays.push(onTray);
    clearPhoto();
  }
  function clearPhoto() {
    hasPhoto = false;
    photo = null;
    markers = [];
    warnings = [];
    removing = false;
  }
  function reset() {
    clearPhoto();
    trays = [];
    draft = null;
  }

  async function save(fields) {
    if (draft.item) await rememberItem(draft.item);
    await addEntry({ ...fields, method: 'pill_count' });
    saved = `Saved ${fields.qty} × ${draft.item?.name ?? fields.description}`;
    reset();
    setTimeout(() => (saved = ''), 2500);
  }
</script>

<div class="stack">
  <LocationPicker />
  {#if draft}
    <EntryForm {draft} onsave={save} oncancel={() => (draft = null)} />
  {:else}
    {#if !hasPhoto}
      <label class="shoot">
        <input type="file" accept="image/*" capture="environment" onchange={take} />
        <span>{trays.length ? 'Photograph the next tray' : 'Photograph the tray'}</span>
      </label>
      <p class="muted">Spread the tablets in one layer on a plain tray that contrasts with them. Hold the phone straight above, with the tray filling the frame and no shadows across it.</p>
    {:else}
      <div class="total"><span class="num">{onTray}</span> on this tray</div>
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <canvas bind:this={view} onclick={tap} aria-label="Photo of the tray with a dot on each tablet counted"></canvas>
      <div class="row">
        <button type="button" class={removing ? 'secondary' : ''} onclick={() => (removing = false)} aria-pressed={!removing}>Tap adds</button>
        <button type="button" class={removing ? 'danger' : 'secondary'} onclick={() => (removing = true)} aria-pressed={removing}>Tap removes</button>
        <button type="button" class="secondary" onclick={clearPhoto}>Retake</button>
      </div>
      <p class="muted">Check every tablet has a dot. Orange dots are groups counted by size; tap to correct.</p>
      {#each warnings as w}<p class="chip warn">{w}</p>{/each}
      <button type="button" class="secondary" onclick={nextTray}>Add another tray to this count</button>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#if trays.length}
      <p>Running total: <strong class="num">{total}</strong> ({[...trays, ...(hasPhoto ? [onTray] : [])].join(' + ')})</p>
    {/if}
    {#if total > 0}
      <section class="card stack">
        <h2>Save {total} as…</h2>
        <DrugPicker recent={recent} onpick={(r) => (draft = { ...r, qty: total, unit: 'each', note: trays.length ? `${trays.length + (hasPhoto ? 1 : 0)} trays` : '' })} />
      </section>
      <button type="button" class="secondary" onclick={reset}>Discard this count</button>
    {/if}
  {/if}
  {#if saved}<p class="chip ok" role="status">{saved}</p>{/if}
</div>

<style>
  canvas { width: 100%; height: auto; border-radius: 12px; touch-action: manipulation; display: block; }
  .shoot { display: block; }
  .shoot input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .shoot span {
    display: block; text-align: center; padding: 18px; font-size: 18px; font-weight: 600; border-radius: 10px;
    background: var(--accent); color: #fff; cursor: pointer;
  }
  @media (prefers-color-scheme: dark) { .shoot span { color: #06231d; } }
  .shoot input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
  .total { font-size: 18px; }
  .total .num { font-size: 40px; font-weight: 800; }
  p { margin: 0; }
  p.chip { justify-self: start; }
</style>
