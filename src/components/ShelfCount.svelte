<script>
  // Counting every pocket of a shelf from one photo. Each pocket gets its own estimate and range; the person
  // accepts a number or types their own, and a photo with numbers they counted teaches the next estimate.
  import PhotoButton from './PhotoButton.svelte';
  import PocketBoxes from './PocketBoxes.svelte';
  import { fileToCanvas, markCanvas } from '../lib/image.js';
  import { askPhoto } from '../lib/photoask.js';
  import { app, addBinCount, keepBinExample, setPocketRegions } from '../lib/state.svelte.js';
  import { readShelfEstimate, shelfExampleNote, parStatus, rangeText, unitWord } from '../lib/bincount.js';

  let { shelf, pockets, onclose, onmore } = $props();

  let canvas = null;
  let preview = $state('');
  let estimates = $state(null); // one per pocket once a photo has been read
  let other = $state('');
  let rows = $state(pockets.map(() => ({ qty: '', mine: false })));
  // Where each pocket is on this photo: the edges kept from last time, to be drawn again where they are off.
  let boxes = $state(pockets.map((b) => b.region ?? null));
  let redraw = $state(null);
  const missing = $derived(boxes.filter((b) => !b).length);
  function drawn(region) {
    const i = redraw ?? boxes.findIndex((b) => !b);
    if (i < 0) return;
    boxes[i] = region;
    estimates = null;
    redraw = null;
  }
  let all = $state(false); // "I counted every pocket myself"
  let busy = $state(false);
  let saving = $state(false);
  let error = $state('');

  const canEstimate = $derived(app.configured && !!app.user);
  const place = $derived(app.locations.find((l) => l.id === pockets[0]?.location_id)?.name ?? '');
  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const ok = (v) => num(v) !== null && Number.isFinite(num(v)) && num(v) >= 0;
  const est = (i) => estimates?.[i] ?? null;
  // A row is saved as an estimate only when its number is the photo's and nobody said they counted it.
  const asEstimate = (i) => !all && !rows[i].mine && est(i)?.count !== null && est(i) && num(rows[i].qty) === est(i).count;
  const status = (i) => (!ok(rows[i].qty) ? 'none' : parStatus(pockets[i].par, asEstimate(i) ? { qty: num(rows[i].qty), low: est(i).low, high: est(i).high, method: 'photo' } : { qty: num(rows[i].qty) }));
  const filled = $derived(rows.filter((r) => ok(r.qty)).length);

  async function take(file) {
    error = '';
    estimates = null;
    other = '';
    try {
      canvas = await fileToCanvas(file, 2000);
      preview = canvas.toDataURL('image/jpeg', 0.7);
    } catch (e) {
      error = `Could not read that photo (${e.message}).`;
    }
  }

  async function ask() {
    if (busy || !canvas) return;
    busy = true;
    error = '';
    try {
      const data = await askPhoto(markCanvas(canvas, boxes), { shelf: { code: shelf, outlined: boxes.some(Boolean), pockets: pockets.map((b, i) => ({ outlined: !!boxes[i], id: b.id, code: b.code, name: b.name, unit: b.unit, par: b.par ?? null, per_pack: b.per_pack ?? null, arrangement: b.arrangement ?? null, note: b.note ?? null })) } });
      const read = readShelfEstimate(data, pockets);
      estimates = read.estimates;
      other = read.other;
      if (read.retake) error = read.retake;
      read.estimates.forEach((e, i) => {
        if (e.count !== null && !rows[i].mine) rows[i].qty = e.count;
      });
    } catch (e) {
      error = `No estimate: ${e.message} You can still count the pockets and type the numbers.`;
    } finally {
      busy = false;
    }
  }

  async function save(e) {
    e.preventDefault();
    if (saving || !filled) return;
    saving = true;
    error = '';
    try {
      const hand = [];
      let below = 0;
      for (let i = 0; i < pockets.length; i++) {
        if (!ok(rows[i].qty)) continue;
        if (status(i) === 'below') below++;
        const c = await addBinCount({ bin: pockets[i], qty: num(rows[i].qty), counted: !asEstimate(i), estimate: est(i) });
        if (c.method === 'hand') hand.push({ bin: pockets[i], qty: c.qty, n: boxes[i] ? i + 1 : null });
      }
      let taught = '';
      if (canvas && hand.length) {
        await keepBinExample(markCanvas(canvas, boxes), { label: `Shelf ${shelf}`, quantity: hand.reduce((a, r) => a + r.qty, 0), unit: 'each', note: shelfExampleNote(hand), source: 'bin_count', binId: hand[0].bin.id })
          .then(() => { taught = ' The photo is kept to teach the estimate.'; }, (err) => console.error('The photo could not be kept as an example for this shelf:', err));
      }
      if (canvas) await setPocketRegions(pockets.map((b, i) => ({ id: b.id, region: boxes[i] })));
      navigator.vibrate?.(40);
      onclose(`Saved ${filled} of ${pockets.length} pockets in ${shelf}${below ? `: ${below} below PAR` : ''}.${taught}`);
    } catch (err) {
      error = `Not all saved: ${err.message}`;
    } finally {
      saving = false;
    }
  }
</script>

<form class="card stack" onsubmit={save} aria-label="Count shelf {shelf}">
  <div class="head">
    <div class="grow">
      <h2><span class="mono">{shelf}</span> {pockets.length} pockets</h2>
      {#if place}<div class="muted">{place}</div>{/if}
    </div>
    <button type="button" class="secondary small" onclick={onmore}>Add pockets</button>
  </div>

  {#if preview}
    <p class="chip info status" role="status">{redraw !== null ? `Drag a new box round pocket ${redraw + 1}: ${pockets[redraw].name}.` : missing ? `Drag a box round pocket ${boxes.findIndex((b) => !b) + 1}: ${pockets[boxes.findIndex((b) => !b)].name}.` : 'Check that each box sits on its pocket. Tap “Redraw” on any that is off.'}</p>
    <PocketBoxes src={preview} {boxes} active={redraw ?? (missing ? boxes.findIndex((b) => !b) : null)} ondrawn={drawn} disabled={busy || saving || (redraw === null && !missing)} />
  {/if}
  <PhotoButton label={preview ? 'Take the photo again' : 'Photograph the whole shelf'} quiet={!!preview} hint="The whole shelf or drawer, from above." onphoto={take} disabled={busy || saving} />
  {#if !preview}<p class="muted hint">{canEstimate ? 'One photo from above with every pocket in it. The edges of each pocket are drawn on it, then each pocket gets a count and a range to check. Or skip the photo and type the counts.' : 'To teach the estimate: photograph the shelf, then type what you counted in each pocket. The photo and your counts are kept together.'}</p>{/if}
  {#if busy}<p class="chip info status" role="status">Counting each pocket in the photo…</p>{/if}
  {#if preview && canEstimate && !busy && !estimates}<button type="button" onclick={ask} disabled={!!missing || redraw !== null}>{missing ? `Draw ${missing} more box${missing === 1 ? '' : 'es'} first` : 'Count the pockets in this photo'}</button>{/if}
  {#if other}<p class="chip warn status" role="status">Also in the photo, in no pocket: {other}</p>{/if}

  <ul class="pockets">
    {#each pockets as b, i (b.id)}
      {@const e = est(i)}
      {@const s = status(i)}
      <li class="stack">
        <div class="row top">
          <div class="grow">
            <strong><span class="tag">{i + 1}</span> {b.name}</strong>
            <div class="muted small">{[b.code, b.arrangement, b.par !== null && b.par !== undefined ? `PAR ${b.par}` : 'no PAR'].filter(Boolean).join(' · ')}</div>
          </div>
          <input class="num" type="number" inputmode="decimal" min="0" step="any" bind:value={rows[i].qty} oninput={() => (rows[i].mine = true)} aria-label="How many {b.name}" placeholder="?" enterkeyhint="next" onfocus={(ev) => ev.currentTarget.select()} />
          <span class="unit">{unitWord(b.unit, num(rows[i].qty) ?? 2)}</span>
        </div>
        {#if preview && boxes[i] && !busy}<button type="button" class="secondary small redraw" onclick={() => (redraw = redraw === i ? null : i)}>{redraw === i ? 'Cancel' : 'Redraw its box'}</button>{/if}
        {#if e && !busy}
          <div class="muted small" role="status">
            {#if e.count === null}Not counted from the photo: {e.retake}
            {:else}{e.exact ? `${e.count}, all visible.` : `About ${e.count}${rangeText(e) ? `, could be ${rangeText(e)}` : ''}.`} {e.basis}{/if}
          </div>
        {/if}
        {#if ok(rows[i].qty) && b.per_pack}<div class="muted small">{num(rows[i].qty)} × {b.per_pack} = <strong>{num(rows[i].qty) * b.per_pack}</strong> in all</div>{/if}
        {#if s === 'below'}<span class="chip bad">Below PAR ({b.par}): short by {b.par - num(rows[i].qty)}</span>
        {:else if s === 'unsure'}<span class="chip warn">Too close to PAR ({b.par}) to call from a photo. Count this pocket and type the number.</span>
        {:else if s === 'ok'}<span class="chip ok">At or above PAR ({b.par})</span>{/if}
      </li>
    {/each}
  </ul>

  {#if estimates}<label class="check"><input type="checkbox" bind:checked={all} /> I counted every pocket myself</label>{/if}
  <p class="muted small">A number you type is saved as counted by hand. A number left as the photo gave it is saved as an estimate. A pocket left blank is not saved.</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="row savebar">
    <button type="submit" class="grow save" disabled={!filled || saving || busy}>{saving ? 'Saving…' : filled ? `Save ${filled} pocket${filled === 1 ? '' : 's'}` : 'Save'}</button>
    <button type="button" class="secondary save" onclick={() => onclose('')} disabled={saving}>Back</button>
  </div>
</form>

<style>
  p { margin: 0; }
  .head { display: flex; gap: 10px; align-items: flex-start; }
  .grow { flex: 1; min-width: 0; }
  .small { font-size: 13px; }
  .tag { background: #ff00c8; color: #fff; padding: 1px 6px; border-radius: 4px; font-size: 13px; }
  .redraw { justify-self: start; }
  .hint { font-size: 14px; }
  .status { display: block; justify-self: stretch; padding: 10px 14px; border-radius: 10px; }
  .pockets { list-style: none; margin: 0; padding: 0; }
  .pockets li { border-top: 1px solid var(--line); padding: 10px 0; gap: 6px; }
  .top { align-items: center; }
  .num { width: 4.2em; flex: none; text-align: center; font-size: 20px; font-weight: 700; padding-left: 4px; padding-right: 4px; }
  .unit { color: var(--muted); font-size: 13px; width: 3.2em; flex: none; }
  .chip { justify-self: start; }
  .check { display: flex; align-items: center; gap: 8px; color: var(--ink); font-size: 15px; min-height: 44px; }
  .check input { width: 20px; height: 20px; flex: none; }
  .save { min-height: 52px; }
  .savebar {
    position: sticky; bottom: calc(57px + env(safe-area-inset-bottom)); z-index: 1; margin: 0 -16px -16px; padding: 10px 16px;
    background: var(--panel); border-top: 1px solid var(--line); border-radius: 0 0 var(--radius) var(--radius);
  }
</style>
