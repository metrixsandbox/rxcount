<script>
  // Count loose tablets from a photo. The picture never leaves the phone.
  import DrugPicker from './DrugPicker.svelte';
  import PhotoButton from './PhotoButton.svelte';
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
  let savedTimer;
  let counting = $state(false);

  const onTray = $derived(markers.reduce((s, m) => s + m.n, 0));
  const total = $derived(trays.reduce((s, n) => s + n, 0) + (hasPhoto ? onTray : 0));
  const recent = $derived([...new Set(app.entries.filter((e) => e.ndc11).map((e) => e.ndc11).reverse())].slice(0, 4).map((n) => app.items[n]).filter(Boolean));

  async function take(file) {
    error = '';
    counting = true;
    try {
      photo = await fileToCanvas(file, 1280);
      const img = photo.getContext('2d').getImageData(0, 0, photo.width, photo.height);
      const r = countPills(img);
      markers = r.blobs.map((b) => ({ x: b.x, y: b.y, n: b.n }));
      radius = Math.max(8, r.radius || photo.width * 0.02);
      warnings = r.warnings;
      hasPhoto = true;
    } catch (err) {
      photo = null;
      error = `Could not read that photo (${err.message}). Take it again.`;
    } finally {
      counting = false;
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
  // One tap must not throw away several trays, or a tray that has been corrected dot by dot.
  function discard() {
    if (confirm(`Discard this count of ${total}? Nothing has been saved.`)) reset();
  }
  function retake() {
    if (!trays.length || confirm('Retake this tray? The trays already added are kept.')) clearPhoto();
  }

  async function save(fields) {
    if (draft.item) await rememberItem(draft.item);
    await addEntry({ ...fields, method: 'pill_count' });
    navigator.vibrate?.(40);
    saved = `Saved ${fields.qty} ${fields.unit === 'package' ? 'packages' : 'each'} of ${draft.item?.name ?? fields.description}`;
    reset();
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (saved = ''), 4000);
  }
</script>

<div class="stack">
  <LocationPicker />
  {#if draft}
    <EntryForm {draft} onsave={save} oncancel={() => (draft = null)} />
  {:else}
    {#if !hasPhoto}
      <PhotoButton label={trays.length ? 'Photograph the next tray' : 'Photograph the tray'} onphoto={take} hint="Hold the phone straight above the tray, with the tray filling the frame." />
      <p class="muted">Spread the tablets in one layer on a plain tray that contrasts with them. Hold the phone straight above, with the tray filling the frame and no shadows across it.</p>
    {:else}
      <div class="total" role="status"><span class="num">{onTray}</span> on this tray</div>
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <canvas bind:this={view} onclick={tap} aria-label="Photo of the tray with a dot on each tablet counted"></canvas>
      <div class="row">
        <button type="button" class={removing ? 'secondary' : ''} onclick={() => (removing = false)} aria-pressed={!removing}>Tap adds</button>
        <button type="button" class={removing ? 'danger' : 'secondary'} onclick={() => (removing = true)} aria-pressed={removing}>Tap removes</button>
        <button type="button" class="secondary" onclick={retake}>Retake</button>
      </div>
      <p class="muted">Check every tablet has a dot. Orange dots are groups counted by size; tap to correct.</p>
      {#each warnings as w}<p class="chip warn">{w}</p>{/each}
      <button type="button" class="secondary" onclick={nextTray}>Add another tray to this count</button>
    {/if}
    {#if counting}<p class="muted" role="status">Counting…</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#if trays.length}
      <p>Running total: <strong class="num">{total}</strong> ({[...trays, ...(hasPhoto ? [onTray] : [])].join(' + ')})</p>
    {/if}
    {#if total > 0}
      <section class="card stack">
        <h2>Save {total} as…</h2>
        <DrugPicker recent={recent} onpick={(r) => (draft = { ...r, qty: total, unit: 'each', note: trays.length ? `${trays.length + (hasPhoto ? 1 : 0)} trays` : '' })} />
      </section>
      <button type="button" class="secondary" onclick={discard}>Discard this count</button>
    {/if}
  {/if}
  <p class="chip ok" role="status" hidden={!saved}>{saved}</p>
</div>

<style>
  canvas { width: 100%; height: auto; border-radius: 12px; touch-action: manipulation; display: block; }
  .total { font-size: 18px; }
  .total .num { font-size: 40px; font-weight: 800; }
  p { margin: 0; }
  p.chip { justify-self: start; }
  p[hidden] { display: none; }
  .row button { min-height: 48px; }
</style>
