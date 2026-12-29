<script>
  // The reorder list: every bin below PAR with what is on hand and how many bring it back to PAR, then the
  // bins a photo could not settle, then the ones not counted. For the screen, the printer and a spreadsheet.
  import { app } from '../lib/state.svelte.js';
  import { reorderList, reorderRows, rangeText, unitWord } from '../lib/bincount.js';
  import { csvCell } from '../lib/counts.js';

  let { locationId = '', onclose } = $props();
  let where = $state(locationId);
  let maxAge = $state('7'); // days; '' for any age
  const now = new Date();
  const placeName = (id) => app.locations.find((l) => l.id === id)?.name ?? '';
  const list = $derived(reorderList(app.bins, app.onHand, { locationId: where, maxAgeDays: maxAge === '' ? null : Number(maxAge), now }));
  const considered = $derived(list.reorder.length + list.check.length + list.uncounted.length + list.ok);
  const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const u = (b, n) => unitWord(b.unit, n);
  const printedOn = now.toLocaleString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function exportCsv() {
    const csv = reorderRows(list, placeName).map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }); // the mark at the start makes Excel read accents and symbols correctly
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `reorder_${(placeName(where) || 'all').replace(/[^\w-]+/g, '_')}_${now.toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
</script>

<div class="controls stack">
  <div class="row">
    <button type="button" class="grow" onclick={() => window.print()} disabled={!considered}>Print or save as PDF</button>
    <button type="button" class="secondary" onclick={exportCsv} disabled={!considered} aria-label="Export the reorder list as a CSV file">CSV</button>
    <button type="button" class="secondary" onclick={onclose}>Back</button>
  </div>
  <div class="row">
    <label class="grow">Location
      <select bind:value={where}>
        <option value="">All locations</option>
        {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
      </select>
    </label>
    <label class="grow">Use counts from
      <select bind:value={maxAge}>
        <option value="1">the last day</option>
        <option value="7">the last 7 days</option>
        <option value="30">the last 30 days</option>
        <option value="">any time</option>
      </select>
    </label>
  </div>
</div>

<article class="sheet">
  <header>
    <div>
      <h1>Reorder list</h1>
      <div class="where">{placeName(where) || 'All locations'}</div>
    </div>
    <div class="sum">
      <div class="n">{list.reorder.length}</div>
      <div>to reorder</div>
    </div>
  </header>
  <p class="line">
    {plural(considered, 'bin')} with a PAR: {list.reorder.length} below PAR, {list.ok} at or above{list.check.length ? `, ${list.check.length} to count by hand` : ''}{list.uncounted.length ? `, ${list.uncounted.length} not counted${maxAge ? ` in ${maxAge === '1' ? 'the last day' : `the last ${maxAge} days`}` : ''}` : ''}.
  </p>

  {#if list.reorder.length}
    <table>
      <thead><tr><th>Bin</th><th>Contents</th><th class="q">On hand</th><th class="q">PAR</th><th class="q">Order</th></tr></thead>
      <tbody>
        {#each list.reorder as r (r.bin.id)}
          <tr>
            <td class="mono">{r.bin.code}{#if !where && placeName(r.bin.location_id)}<div class="sub">{placeName(r.bin.location_id)}</div>{/if}</td>
            <td>{r.bin.name}<div class="sub">{[r.bin.item_no && `item ${r.bin.item_no}`, r.count.method === 'photo' ? `photo estimate${rangeText(r.count) ? `, ${rangeText(r.count)}` : ''}` : 'counted by hand', day(r.count.counted_at), r.count.note].filter(Boolean).join(' · ')}</div></td>
            <td class="q">{r.count.method === 'photo' && rangeText(r.count) ? '~' : ''}{r.count.qty}</td>
            <td class="q">{r.bin.par}</td>
            <td class="q order">{r.order} <span class="sub">{u(r.bin, r.order)}</span></td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else if considered}
    <p class="notice">Nothing counted is below PAR.</p>
  {:else}
    <p class="notice">No bins with a PAR {where ? 'in this location' : 'yet'}. Add bins and their PAR under Bins.</p>
  {/if}

  {#if list.check.length}
    <h2>Count by hand: the photo could not settle these</h2>
    <table>
      <thead><tr><th>Bin</th><th>Contents</th><th class="q">Could be</th><th class="q">PAR</th><th class="q">Order</th></tr></thead>
      <tbody>
        {#each list.check as r (r.bin.id)}
          <tr>
            <td class="mono">{r.bin.code}{#if !where && placeName(r.bin.location_id)}<div class="sub">{placeName(r.bin.location_id)}</div>{/if}</td>
            <td>{r.bin.name}<div class="sub">{[r.bin.item_no && `item ${r.bin.item_no}`, `photo estimate ${r.count.qty}`, day(r.count.counted_at)].filter(Boolean).join(' · ')}</div></td>
            <td class="q">{rangeText(r.count)}</td>
            <td class="q">{r.bin.par}</td>
            <td class="q">0 to {r.orderMost}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}

  {#if list.uncounted.length}
    <h2>Not counted{maxAge ? ` in ${maxAge === '1' ? 'the last day' : `the last ${maxAge} days`}` : ''}</h2>
    <table>
      <thead><tr><th>Bin</th><th>Contents</th><th class="q">Last count</th><th class="q">PAR</th></tr></thead>
      <tbody>
        {#each list.uncounted as r (r.bin.id)}
          <tr>
            <td class="mono">{r.bin.code}{#if !where && placeName(r.bin.location_id)}<div class="sub">{placeName(r.bin.location_id)}</div>{/if}</td>
            <td>{r.bin.name}{#if r.bin.item_no}<div class="sub">item {r.bin.item_no}</div>{/if}</td>
            <td class="q">{r.count ? `${r.count.qty} on ${day(r.count.counted_at)}` : 'never'}</td>
            <td class="q">{r.bin.par}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}

  <p class="fine">
    Printed {printedOn} · “Order” brings the bin back up to PAR, in the unit PAR is counted in · A bin is below PAR when fewer than PAR are on hand ·
    “~” marks a photo estimate{list.noPar.length ? ` · ${plural(list.noPar.length, 'bin has', 'bins have')} no PAR and ${list.noPar.length === 1 ? 'is' : 'are'} not on this list` : ''}
  </p>
</article>

<style>
  .controls { padding: 16px; max-width: 800px; margin: 0 auto; }
  p { margin: 0; }
  /* The sheet is always black on white, on screen and on paper. */
  .sheet { background: #fff; color: #000; max-width: 800px; margin: 0 auto 32px; padding: 24px; font-size: 14px; }
  header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; border-bottom: 3px solid #000; padding-bottom: 12px; }
  h1 { font-size: 24px; }
  h2 { font-size: 15px; margin-top: 22px; border-bottom: 2px solid #000; padding-bottom: 4px; }
  .where { font-size: 18px; margin-top: 4px; }
  .sum { border: 3px solid #000; padding: 6px 14px; text-align: center; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; }
  .sum .n { font-size: 28px; font-weight: 800; line-height: 1.1; }
  .line { margin-top: 10px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #999; vertical-align: top; }
  th { border-bottom: 2px solid #000; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
  .q { text-align: right; white-space: nowrap; }
  td.mono { white-space: nowrap; font-weight: 700; }
  .order { font-weight: 800; font-size: 16px; }
  .sub { font-size: 11px; font-weight: 400; font-family: system-ui, sans-serif; color: #333; }
  span.sub { font-weight: 600; }
  .notice { border: 2px solid #000; padding: 6px 10px; margin-top: 12px; }
  .fine { font-size: 11px; margin-top: 16px; }
  @media (max-width: 560px) {
    .sheet { padding: 12px; font-size: 13px; }
    th, td { padding: 6px 4px; }
    th { font-size: 10px; letter-spacing: 0; }
  }
  @media print {
    @page { size: letter portrait; margin: 0.5in; }
    .controls { display: none; }
    .sheet { max-width: none; margin: 0; padding: 0; font-size: 11pt; }
    thead { display: table-header-group; }
    tr, .notice, .fine { break-inside: avoid; page-break-inside: avoid; }
    h2 { break-after: avoid; }
  }
</style>
