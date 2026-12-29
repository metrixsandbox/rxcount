<script>
  // A sheet of labels to print, cut out and stick on the bins: the 2D code the camera finds the bin by, with
  // the bin's code, contents and PAR in words for people.
  import { app } from '../lib/state.svelte.js';
  import { binLabelText } from '../lib/bins.js';
  import { qrSvg } from '../lib/qr.js';

  let { locationId = '', onclose } = $props();
  const bins = $derived(app.bins.filter((b) => !locationId || b.location_id === locationId));
  const place = (id) => app.locations.find((l) => l.id === id)?.name ?? '';
  let across = $state(3);
  let codes = $state({}); // bin id -> SVG
  let error = $state('');

  $effect(() => {
    const want = bins.filter((b) => !codes[b.id]);
    if (!want.length) return;
    Promise.all(want.map(async (b) => [b.id, await qrSvg(binLabelText(b))])).then(
      (made) => (codes = { ...codes, ...Object.fromEntries(made) }),
      (e) => (error = `The codes could not be drawn (${e.message}).`),
    );
  });
  const ready = $derived(bins.length > 0 && bins.every((b) => codes[b.id]));
</script>

<div class="controls stack">
  <div class="row">
    <button type="button" class="grow" onclick={() => window.print()} disabled={!ready}>Print or save as PDF</button>
    <button type="button" class="secondary" onclick={onclose}>Back</button>
  </div>
  <label>Labels across the page
    <select bind:value={across}>
      <option value={2}>2 (large)</option>
      <option value={3}>3</option>
      <option value={4}>4 (small)</option>
    </select>
  </label>
  <p class="muted">{bins.length} label{bins.length === 1 ? '' : 's'}{locationId ? ` for ${place(locationId)}` : ''}. Print at 100% size on plain paper or label stock, then test one with “Scan a bin to count” before sticking them all on.</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<article class="sheet" style="--across: {across}">
  {#each bins as b (b.id)}
    <div class="label">
      <!-- The picture is drawn by the app's own encoder from the bin's id: nothing typed by anyone is in it. -->
      <div class="qr">{@html codes[b.id] ?? ''}</div>
      <div class="words">
        <div class="code">{b.code}</div>
        <div class="name">{b.name}</div>
        <div class="small">{[place(b.location_id), b.par !== null && b.par !== undefined && `PAR ${b.par}${b.unit === 'each' ? '' : ` ${b.unit}`}`, b.item_no].filter(Boolean).join(' · ')}</div>
      </div>
    </div>
  {/each}
</article>

<style>
  .controls { padding: 16px; max-width: 800px; margin: 0 auto; }
  p { margin: 0; }
  /* Always black on white, on screen and on paper. */
  .sheet { background: #fff; color: #000; max-width: 800px; margin: 0 auto 32px; padding: 12px; display: grid; grid-template-columns: repeat(var(--across), minmax(0, 1fr)); gap: 0; }
  .label { display: flex; align-items: center; gap: 6px; padding: 6px; border: 1px dashed #999; min-width: 0; break-inside: avoid; page-break-inside: avoid; }
  .qr { flex: none; width: 38%; max-width: 1.3in; aspect-ratio: 1; }
  .qr :global(svg) { width: 100%; height: 100%; display: block; }
  .words { min-width: 0; display: grid; gap: 2px; }
  .code { white-space: nowrap; font: 800 15px/1.1 ui-monospace, 'SF Mono', Menlo, Consolas, monospace; }
  .name { font-size: 11px; font-weight: 600; line-height: 1.2; overflow-wrap: break-word; }
  .small { font-size: 9px; line-height: 1.2; }
  @media print {
    @page { size: letter portrait; margin: 0.4in; }
    .controls { display: none; }
    .sheet { max-width: none; margin: 0; padding: 0; }
    .code { font-size: 13pt; }
    .name { font-size: 8.5pt; }
    .small { font-size: 7pt; }
  }
</style>
