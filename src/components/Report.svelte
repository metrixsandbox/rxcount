<script>
  // A one-page list for the outside of a crash cart or cabinet: every medication with its lot and expiry,
  // soonest expiry first, and the first date anything expires in large type.
  import { app } from '../lib/state.svelte.js';
  import { summarize, expiryReport, expiryFlag, longDate } from '../lib/counts.js';
  import { hyphen11 } from '../lib/ndc.js';

  let { locationId = '', onclose } = $props();

  const location = $derived(app.locations.find((l) => l.id === locationId));
  const session = $derived(app.sessions.find((s) => s.id === app.sessionId));
  const report = $derived(expiryReport(
    summarize(app.entries, app.items, Object.fromEntries(app.locations.map((l) => [l.id, l.name])))
      .filter((r) => !locationId || r.location_id === locationId),
  ));

  let title = $state('Medication list');
  let checkedBy = $state(app.counterName || '');
  let seal = $state('');
  let showNdc = $state(false);
  const today = new Date();
  const checkedOn = today.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
</script>

<div class="controls stack">
  <div class="row">
    <button type="button" class="grow" onclick={() => window.print()} disabled={!report.rows.length}>Print or save as PDF</button>
    <button type="button" class="secondary" onclick={onclose}>Back</button>
  </div>
  <div class="row">
    <label class="grow">Title <input type="text" bind:value={title} /></label>
    <label class="grow">Checked by <input type="text" bind:value={checkedBy} /></label>
  </div>
  <div class="row">
    <label class="grow">Lock or seal number <input type="text" bind:value={seal} placeholder="optional" /></label>
    <label class="check"><input type="checkbox" bind:checked={showNdc} /> Show NDC</label>
  </div>
  {#if report.expired}<p class="chip bad">{report.expired} expired item{report.expired === 1 ? '' : 's'} on this list. Replace before posting.</p>{/if}
  {#if report.missing}<p class="chip warn">{report.missing} line{report.missing === 1 ? ' has' : 's have'} no lot or no expiry.</p>{/if}
</div>

<article class="sheet">
  <header>
    <div>
      <h1>{title}</h1>
      <div class="where">{location?.name ?? 'All locations'}</div>
    </div>
    <div class="first">
      <div class="label">First to expire</div>
      {#if report.first}
        <div class="date">{longDate(report.first.expiry)}</div>
        <div class="what">{report.first.name} {report.first.strength}</div>
      {:else}
        <div class="date">—</div>
      {/if}
    </div>
  </header>

  <table>
    <thead>
      <tr>
        <th>Medication</th>
        {#if !locationId}<th>Location</th>{/if}
        {#if showNdc}<th>NDC</th>{/if}
        <th>Lot</th>
        <th>Expires</th>
        <th class="qty">Qty</th>
      </tr>
    </thead>
    <tbody>
      {#each report.rows as r (r.key)}
        <tr class={{ expired: expiryFlag(r.expiry) === 'expired' }}>
          <td class="drug"><strong>{r.name}</strong> {r.strength}{r.form ? `, ${r.form}` : ''}</td>
          {#if !locationId}<td data-label="Location">{r.location}</td>{/if}
          {#if showNdc}<td class="mono" data-label="NDC">{r.ndc11 ? hyphen11(r.ndc11) : ''}</td>{/if}
          <td class="mono" data-label="Lot">{r.lot ?? ''}</td>
          <td class="num" data-label="Expires">{r.expiry ?? ''}{expiryFlag(r.expiry) === 'expired' ? ' EXPIRED' : ''}</td>
          <td class="qty num" data-label="Qty">{r.qty}{r.unit === 'each' ? ' ea' : ''}</td>
        </tr>
      {/each}
      {#if !report.rows.length}<tr><td colspan="6">Nothing has been scanned for this location in the current count.</td></tr>{/if}
    </tbody>
  </table>

  <footer>
    <div><span>Checked by</span><b>{checkedBy}</b></div>
    <div><span>Date checked</span><b>{checkedOn}</b></div>
    <div><span>Lock / seal no.</span><b>{seal}</b></div>
    <div><span>Signature</span><b></b></div>
  </footer>
  <p class="fine">{report.rows.length} line{report.rows.length === 1 ? '' : 's'}{session ? ` · ${session.name}` : ''} · Lot and expiry as scanned from each package</p>
</article>

<style>
  .controls { padding: 16px; max-width: 800px; margin: 0 auto; }
  .check { display: flex; align-items: center; gap: 6px; color: var(--ink); font-size: 16px; align-self: end; padding-bottom: 12px; }
  p { margin: 0; }
  p.chip { justify-self: start; }

  /* The sheet is always black on white, on screen and on paper. */
  .sheet { background: #fff; color: #000; max-width: 800px; margin: 0 auto 32px; padding: 24px; font-size: 14px; }
  header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; border-bottom: 3px solid #000; padding-bottom: 12px; }
  h1 { font-size: 24px; }
  .where { font-size: 18px; margin-top: 4px; }
  .first { border: 3px solid #000; padding: 8px 14px; text-align: center; min-width: 220px; }
  .first .label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; }
  .first .date { font-size: 24px; font-weight: 800; line-height: 1.2; }
  .first .what { font-size: 13px; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #999; vertical-align: top; }
  th { border-bottom: 2px solid #000; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
  .qty { text-align: right; white-space: nowrap; }
  td.num, td.mono { white-space: nowrap; }
  tr.expired td { font-weight: 700; text-decoration: underline; }
  footer { display: grid; grid-template-columns: 1fr 1fr; gap: 18px 32px; margin-top: 28px; }
  footer div { display: flex; gap: 8px; align-items: flex-end; }
  footer span { font-size: 12px; white-space: nowrap; }
  footer b { flex: 1; border-bottom: 1px solid #000; min-height: 22px; font-weight: 600; padding: 0 4px; }
  .fine { font-size: 11px; color: #444; margin-top: 16px; }

  /* On a phone screen each line becomes a small block, so nothing runs off the side. Paper keeps the table. */
  @media screen and (max-width: 600px) {
    .sheet { padding: 16px; }
    header { flex-direction: column; align-items: stretch; }
    .first { min-width: 0; }
    h1, .where, .first, td { overflow-wrap: anywhere; }
    table, tbody { display: block; }
    thead { display: none; }
    tr { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 10px 0; border-bottom: 1px solid #999; }
    td { padding: 0; border: 0; min-width: 0; }
    td.drug { flex: 0 0 100%; }
    td.num, td.mono { white-space: normal; }
    td[data-label]::before { content: attr(data-label) ' '; font: 12px system-ui, sans-serif; color: #444; }
    td.qty { margin-left: auto; }
    footer { grid-template-columns: 1fr; }
  }

  @media print {
    .controls { display: none; }
    .sheet { max-width: none; margin: 0; padding: 0; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    footer { break-inside: avoid; }
  }
</style>
