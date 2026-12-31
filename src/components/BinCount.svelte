<script>
  // Counting one bin against its PAR: photograph it for an estimate with a range, or type the count. An
  // estimate is only ever a starting point: the person accepts it, or counts and corrects it, and a corrected
  // photo teaches the next estimate of the same bin.
  import PhotoButton from './PhotoButton.svelte';
  import { fileToCanvas, canvasToBase64 } from '../lib/image.js';
  import { supabase } from '../lib/supabase.js';
  import { app, addBinCount, keepBinExample } from '../lib/state.svelte.js';
  import { expiryFlag } from '../lib/counts.js';
  import { readEstimate, parStatus, rangeText, unitWord, binHint } from '../lib/bincount.js';

  let { bin, onclose, onedit } = $props();

  let canvas = null;
  let preview = $state('');
  let estimate = $state(null);
  let qty = $state('');
  let counted = $state(false); // the person counted the bin themselves (or changed the number)
  let note = $state('');
  let busy = $state(false);
  let saving = $state(false);
  let error = $state('');

  const canEstimate = $derived(app.configured && !!app.user);
  const place = $derived(app.locations.find((l) => l.id === bin.location_id)?.name ?? '');
  const last = $derived(app.onHand[bin.id]);
  const hasPar = $derived(bin.par !== null && bin.par !== undefined);
  const n = $derived(qty === '' || qty === null ? null : Number(qty));
  const valid = $derived(n !== null && Number.isFinite(n) && n >= 0);
  const asEstimate = $derived(!counted && !!estimate && estimate.count !== null && n === estimate.count);
  const status = $derived(!valid ? 'none' : parStatus(bin.par, asEstimate ? { qty: n, low: estimate.low, high: estimate.high, method: 'photo' } : { qty: n }));
  const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const units = (k) => unitWord(bin.unit, k);
  const inAll = $derived(valid && bin.per_pack ? n * bin.per_pack : null);
  const flag = $derived(expiryFlag(bin.expiry));

  async function take(file) {
    error = '';
    estimate = null;
    try {
      canvas = await fileToCanvas(file, 1568);
      preview = canvas.toDataURL('image/jpeg', 0.7);
    } catch (e) {
      error = `Could not read that photo (${e.message}).`;
      return;
    }
    if (canEstimate) ask();
  }

  async function ask() {
    if (busy || !canvas) return;
    if (!navigator.onLine) {
      error = 'No connection, so no estimate. Count the bin and type the number.';
      return;
    }
    busy = true;
    error = '';
    try {
      const { data, error: fnError } = await supabase.functions.invoke('identify', {
        body: { image: canvasToBase64(canvas), media_type: 'image/jpeg', hint: binHint(bin), bin: { id: bin.id, code: bin.code, name: bin.name, unit: bin.unit, par: bin.par ?? null, full_qty: bin.full_qty ?? null, note: [bin.arrangement, bin.note].filter(Boolean).join('; ') || null } },
      });
      if (fnError) {
        let detail = fnError.message;
        try { detail = (await fnError.context.json()).error ?? detail; } catch { /* keep the general message */ }
        throw new Error(detail);
      }
      estimate = readEstimate(data);
      if (estimate.count !== null && !counted) qty = estimate.count;
    } catch (e) {
      error = `No estimate: ${e.message} You can still count the bin and type the number.`;
    } finally {
      busy = false;
    }
  }

  function typed() {
    counted = true;
  }
  const step = (d) => {
    qty = Math.max(0, (Number(qty) || 0) + d);
    counted = true;
  };

  async function save(e) {
    e.preventDefault();
    if (!valid || saving) return;
    saving = true;
    error = '';
    try {
      const c = await addBinCount({ bin, qty: n, counted: !asEstimate, estimate, note });
      // A photo with a person's own count is what the next estimate of this bin learns from. It is sent in
      // the background: the count itself is already saved.
      let taught = '';
      if (c.method === 'hand' && canvas) {
        const each = bin.per_pack ? `${bin.per_pack} in each ${bin.unit}` : '';
        await keepBinExample(canvas, { label: `Bin ${bin.code}: ${bin.name}`, quantity: n, unit: bin.unit || 'each', note: [note, each].filter(Boolean).join('; '), source: 'bin_count', aiQuantity: estimate?.count ?? null, binId: bin.id })
          .then(() => { taught = ' The photo is kept to teach the estimate.'; }, (err) => console.error('The photo could not be kept as an example for this bin:', err));
      }
      navigator.vibrate?.(40);
      onclose(`Saved ${c.qty} ${units(c.qty)} in ${bin.code}${status === 'below' ? ': below PAR' : ''}.${taught}`);
    } catch (err) {
      error = `Not saved: ${err.message}`;
    } finally {
      saving = false;
    }
  }
</script>

<form class="card stack" onsubmit={save} aria-label="Count bin {bin.code}">
  <div class="head">
    <div class="grow">
      <h2><span class="mono">{bin.code}</span> {bin.name}</h2>
      <div class="muted">{[place, hasPar ? `PAR ${bin.par} ${units(bin.par)}` : 'no PAR set', bin.item_no && `item ${bin.item_no}`].filter(Boolean).join(' · ')}</div>
      {#if bin.lot || bin.expiry || bin.per_pack}<div class="muted">{[bin.lot && `Lot ${bin.lot}`, bin.expiry && `exp ${bin.expiry}${flag === 'expired' ? ' (EXPIRED)' : flag === 'soon' ? ' (expires soon)' : ''}`, bin.per_pack && `${bin.per_pack} in each ${bin.unit === 'each' ? 'one' : bin.unit}`].filter(Boolean).join(' · ')}</div>{/if}
      {#if last}<div class="muted">Last count: {last.qty} {units(last.qty)}{last.method === 'photo' && rangeText(last) ? ` (estimate, ${rangeText(last)})` : last.method === 'photo' ? ' (estimate)' : ''}, {when(last.counted_at)}</div>{/if}
    </div>
    <button type="button" class="secondary small" onclick={onedit}>Edit bin</button>
  </div>

  {#if preview}<img src={preview} alt="The bin as photographed" />{/if}
  <PhotoButton label={preview ? 'Take the photo again' : 'Photograph the bin'} quiet={!!preview} hint="One bin, from above, filling the picture." onphoto={take} disabled={busy || saving} />
  {#if !preview}
    <p class="muted hint">{canEstimate ? 'One bin, from above, filling the picture. You get a count and a range to check. Or skip the photo and type the count.' : 'To teach the estimate: photograph the bin, then type the number you counted. The photo and your count are kept together.'}</p>
  {/if}

  {#if busy}<p class="chip info status" role="status">Estimating from the photo…</p>{/if}
  {#if estimate && !busy}
    {#if estimate.count === null}
      <p class="chip warn status" role="status">{estimate.retake}</p>
    {:else}
      <div class="estimate" role="status">
        <div class="big">{estimate.exact ? '' : 'About '}{estimate.count} <span>{units(estimate.count)}</span></div>
        <div>{estimate.exact ? 'Every one is visible in the photo.' : rangeText(estimate) ? `Could be ${rangeText(estimate)}.` : ''} {estimate.basis}</div>
      </div>
    {/if}
  {/if}
  {#if preview && canEstimate && !busy && !estimate}<button type="button" class="secondary" onclick={ask}>Estimate from this photo</button>{/if}

  <div class="row qty">
    <button type="button" class="secondary" onclick={() => step(-1)} aria-label="One fewer">−</button>
    <input class="num" type="number" inputmode="decimal" min="0" step="any" bind:value={qty} oninput={typed} aria-label="How many are in the bin" placeholder="?" enterkeyhint="done" onfocus={(e) => e.currentTarget.select()} />
    <button type="button" class="secondary" onclick={() => step(1)} aria-label="One more">+</button>
    <span class="grow unit">{units(n ?? 2)} in the bin</span>
  </div>
  {#if inAll !== null}<p class="muted" role="status">{n} {units(n)} × {bin.per_pack} = <strong>{inAll}</strong> in all</p>{/if}
  {#if estimate && estimate.count !== null}
    <label class="check"><input type="checkbox" bind:checked={counted} /> I counted them myself</label>
  {/if}

  {#if valid}
    {#if status === 'below'}<p class="chip bad status" role="status">Below PAR ({bin.par}): reorder. Short by {bin.par - n}.</p>
    {:else if status === 'ok'}<p class="chip ok status" role="status">At or above PAR ({bin.par}).</p>
    {:else if status === 'unsure'}<p class="chip warn status" role="status">Too close to PAR ({bin.par}) to call from a photo: it could be {rangeText(estimate)}. Count this bin by hand, type the number, and tick “I counted them myself”.</p>
    {:else if !hasPar}<p class="muted">No PAR is set for this bin, so there is nothing to compare with.</p>{/if}
  {/if}

  <label>Note <input type="text" bind:value={note} placeholder="optional" autocomplete="off" enterkeyhint="done" /></label>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="row savebar">
    <button type="submit" class="grow save" disabled={!valid || saving || busy}>{saving ? 'Saving…' : !valid ? 'Save' : `Save ${n} (${asEstimate ? 'estimate' : 'counted'})`}</button>
    <button type="button" class="secondary save" onclick={() => onclose('')} disabled={saving}>Back</button>
  </div>
</form>

<style>
  p { margin: 0; }
  .head { display: flex; gap: 10px; align-items: flex-start; }
  .grow { flex: 1; min-width: 0; }
  .head .muted { font-size: 14px; }
  img { width: 100%; max-height: 170px; object-fit: contain; border-radius: 10px; background: #000; }
  .hint { font-size: 14px; }
  .status { display: block; justify-self: stretch; padding: 10px 14px; border-radius: 10px; font-size: 16px; }
  .estimate { background: var(--accent-soft); border-radius: 10px; padding: 10px 14px; }
  .estimate .big { font-size: 26px; font-weight: 800; line-height: 1.2; color: var(--accent); }
  .estimate .big span { font-size: 16px; font-weight: 600; }
  .qty input { width: 4.5em; text-align: center; font-size: 22px; font-weight: 700; padding-left: 6px; padding-right: 6px; }
  .qty button { font-size: 22px; width: 48px; min-height: 52px; padding: 8px 0; }
  .unit { color: var(--muted); }
  .check { display: flex; align-items: center; gap: 8px; color: var(--ink); font-size: 15px; min-height: 44px; }
  .check input { width: 20px; height: 20px; flex: none; }
  .save { min-height: 52px; }
  /* Save stays in reach at the bottom of the screen, just above the tabs. */
  .savebar {
    position: sticky; bottom: calc(57px + env(safe-area-inset-bottom)); z-index: 1; margin: 0 -16px -16px; padding: 10px 16px;
    background: var(--panel); border-top: 1px solid var(--line); border-radius: 0 0 var(--radius) var(--radius);
  }
</style>
