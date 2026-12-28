<script>
  // A one-page list for the outside of a crash cart or cabinet: every medication with its lot and expiry,
  // soonest expiry first, and the first date anything expires in large type.
  import { app } from '../lib/state.svelte.js';
  import { summarize, expiryReport, expiryFlag, longDate, isIsoDate } from '../lib/counts.js';
  import { hyphen11 } from '../lib/ndc.js';

  let { locationId = '', onclose } = $props();

  const location = $derived(app.locations.find((l) => l.id === locationId));
  const session = $derived(app.sessions.find((s) => s.id === app.sessionId));
  // One "today" for the whole sheet, so the box at the top and the marks in the table cannot disagree.
  const today = new Date();
  const report = $derived(expiryReport(
    summarize(app.entries, app.items, Object.fromEntries(app.locations.map((l) => [l.id, l.name])))
      .filter((r) => !locationId || r.location_id === locationId),
    today,
  ));

  let title = $state('Medication list');
  // Who and when come from the entries themselves, not from who happens to be printing or on what day.
  let checkedByTyped = $state(null);
  const checkedBy = $derived(checkedByTyped ?? (report.checkedBy.join(', ') || app.counterName || ''));
  const checkedOn = $derived(
    !report.checkedTo ? ''
    : report.checkedFrom === report.checkedTo ? longDate(report.checkedTo)
    : `${longDate(report.checkedFrom, 'short')} to ${longDate(report.checkedTo, 'short')}`,
  );
  let seal = $state('');
  let showNdc = $state(false);
  const printedOn = today.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const drug = (r) => [r.name, r.strength].filter(Boolean).join(' ');
  const flag = (r) => expiryFlag(r.expiry, today);
  const columns = $derived(4 + (locationId ? 0 : 1) + (showNdc ? 1 : 0));
</script>

<div class="controls stack">
  <div class="row">
    <button type="button" class="grow" onclick={() => window.print()} disabled={!report.rows.length}>Print or save as PDF</button>
    <button type="button" class="secondary" onclick={onclose}>Back</button>
  </div>
  <div class="row">
    <label class="grow">Title <input type="text" bind:value={title} /></label>
    <label class="grow">Checked by <input type="text" value={checkedBy} oninput={(e) => (checkedByTyped = e.currentTarget.value)} /></label>
  </div>
  <div class="row">
    <label class="grow">Lock or seal number <input type="text" bind:value={seal} placeholder="optional" /></label>
    <label class="check"><input type="checkbox" bind:checked={showNdc} /> Show NDC</label>
  </div>
  {#if !locationId && app.locations.length > 1}<p class="chip warn">This list covers every location. To print one cart, go back and choose it first.</p>{/if}
  {#if report.expired}<p class="chip bad" role="alert">{plural(report.expired, 'expired line')} on this list. Replace before posting.</p>{/if}
  {#if report.noExpiry}<p class="chip warn">{plural(report.noExpiry, 'line has', 'lines have')} no expiry date. Check the package and scan it again.</p>{/if}
  {#if report.noLot}<p class="chip warn">{plural(report.noLot, 'line has', 'lines have')} no lot number.</p>{/if}
</div>

<article class="sheet">
  <header>
    <div>
      <h1>{title}</h1>
      <div class="where">{location?.name ?? 'All locations'}</div>
    </div>
    <div class="first">
      <div class="label">First to expire</div>
      {#if report.next}
        <div class="date">{longDate(report.next.expiry)}</div>
        <div class="what">
          {drug(report.next)}{report.next.lot ? `, lot ${report.next.lot}` : ''}{#if report.nextRows.length > 1}<br />and {plural(report.nextRows.length - 1, 'other line')} with the same date{/if}
        </div>
      {:else}
        <div class="date">—</div>
        {#if report.rows.length}<div class="what">No date to show. See the notes below.</div>{/if}
      {/if}
    </div>
  </header>

  {#if report.expired}
    <p class="notice"><b>EXPIRED:</b> {plural(report.expired, 'line')} on this list had already passed {report.expired === 1 ? 'its' : 'the'} expiry date when the list was printed. {report.expired === 1 ? 'It is' : 'They are'} marked EXPIRED below.</p>
  {/if}
  {#if report.noExpiry}
    <p class="notice"><b>NO EXPIRY DATE:</b> {plural(report.noExpiry, 'line has', 'lines have')} no expiry date recorded and {report.noExpiry === 1 ? 'is' : 'are'} not counted in “First to expire”. Check the package.</p>
  {/if}

  <table>
    <thead>
      <tr>
        <th>Medication</th>
        {#if !locationId}<th>Location</th>{/if}
        {#if showNdc}<th>NDC</th>{/if}
        <th>Lot</th>
        <th>Expires</th>
        <th class="qty">Quantity</th>
      </tr>
    </thead>
    <tbody>
      {#each report.rows as r (r.key)}
        <tr class={{ expired: flag(r) === 'expired' }}>
          <td><strong>{r.name}</strong> {r.strength}{r.form ? `${r.strength ? ',' : ''} ${r.form}` : ''}</td>
          {#if !locationId}<td>{r.location || 'No location'}</td>{/if}
          {#if showNdc}<td class="mono">{r.ndc11 ? hyphen11(r.ndc11) : ''}</td>{/if}
          <td class="mono">{#if r.lot}{r.lot}{:else}<span class="gap">Not recorded</span>{/if}</td>
          <td class="num">
            {#if isIsoDate(r.expiry)}{longDate(r.expiry, 'short')}{:else}<span class="gap">{r.expiry ? `${r.expiry} (check date)` : 'Not recorded'}</span>{/if}
            {#if flag(r) === 'expired'}<span class="tag">EXPIRED</span>{:else if report.next && r.expiry === report.next.expiry}<span class="tag light">First to expire</span>{/if}
          </td>
          <td class="qty num">{r.qty}{r.unit === 'each' ? ' each' : ''}</td>
        </tr>
      {/each}
      {#if !report.rows.length}<tr><td colspan={columns}>Nothing has been scanned for this location in the current count.</td></tr>{/if}
    </tbody>
  </table>

  <footer>
    <div><span>Checked by</span><b>{checkedBy}</b></div>
    <div><span>Date checked</span><b>{checkedOn}</b></div>
    <div><span>Lock / seal no.</span><b>{seal}</b></div>
    <div><span>Signature</span><b></b></div>
  </footer>
  <p class="fine">
    {plural(report.rows.length, 'line')}{session ? ` · ${session.name}` : ''} · Printed {printedOn} · Quantity is in packages unless marked “each” ·
    Lot and expiry as scanned or typed from each package. Where only a month and year are printed, the last day of that month is shown.
  </p>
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
  /* Marks that survive a black-and-white printer: words, weight and borders, never colour. */
  tr.expired td { font-weight: 700; }
  tr.expired td:first-child { border-left: 5px solid #000; }
  .tag { display: inline-block; margin-left: 6px; padding: 0 5px; border: 2px solid #000; font-size: 11px; font-weight: 800; letter-spacing: 0.04em; }
  .tag.light { border-width: 1px; font-weight: 600; letter-spacing: 0; }
  .gap { font-style: italic; font-weight: 700; }
  .notice { border: 2px solid #000; padding: 6px 10px; margin-top: 12px; font-size: 14px; }
  footer { display: grid; grid-template-columns: 1fr 1fr; gap: 18px 32px; margin-top: 28px; }
  footer div { display: flex; gap: 8px; align-items: flex-end; }
  footer span { font-size: 12px; white-space: nowrap; }
  footer b { flex: 1; border-bottom: 1px solid #000; min-height: 26px; font-weight: 600; padding: 0 4px; }
  .fine { font-size: 11px; color: #000; margin-top: 16px; }

  @media (max-width: 560px) {
    /* On the phone the sheet is only a preview: let the table shrink rather than run off the side. */
    .sheet { padding: 12px; font-size: 12px; }
    header { flex-direction: column; }
    .first { align-self: stretch; }
    th, td { padding: 6px 4px; }
    td.num { white-space: normal; }
    .tag { display: block; width: fit-content; margin: 2px 0 0; }
  }

  @media print {
    @page { size: letter portrait; margin: 0.5in; }
    .controls { display: none; }
    .sheet { max-width: none; margin: 0; padding: 0; font-size: 11pt; }
    header { flex-direction: row; break-inside: avoid; break-after: avoid; }
    .first { align-self: auto; }
    thead { display: table-header-group; } /* the column headings repeat at the top of every page */
    tr { break-inside: avoid; page-break-inside: avoid; }
    .notice, footer, .fine { break-inside: avoid; page-break-inside: avoid; }
    footer { break-before: avoid; }
  }
</style>
