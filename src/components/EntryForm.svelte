<script>
  // Confirms one thing to be counted: what it is, lot and expiry, how many.
  import { untrack } from 'svelte';
  import { hyphen11 } from '../lib/ndc.js';
  import { expiryFlag } from '../lib/counts.js';
  import { readLotExpiry } from '../lib/ocr.js';

  let { draft, onsave, oncancel, saveLabel = 'Save' } = $props();
  // The form starts from the draft and is then the person's to edit; a new draft gets a new form.
  const start = untrack(() => draft);
  let qty = $state(start.qty ?? 1);
  let unit = $state(start.unit ?? 'package');
  let lot = $state(start.lot ?? '');
  let expiry = $state(start.expiry ?? '');
  let description = $state(start.description ?? (start.unresolved ? `NDC digits ${start.unresolved} (not looked up)` : ''));
  let note = $state(start.note ?? '');
  let saving = $state(false);
  let reading = $state(false);
  let read = $state(null); // what the camera read, shown until the person has checked it
  let readError = $state('');

  async function readLabel(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    reading = true;
    readError = '';
    read = null;
    try {
      const r = await readLotExpiry(file);
      if (r.lot) lot = r.lot;
      if (r.expiry) expiry = r.expiry;
      read = r;
      if (!r.lot && !r.expiry && !r.expiry_as_printed) readError = 'No lot or expiry could be read. Move closer so the print fills the frame, avoid glare, or type them in.';
    } catch (err) {
      readError = `The label reader could not start (${err.message}). It needs a connection the first time it is used.`;
    } finally {
      reading = false;
    }
  }

  const flag = $derived(expiryFlag(expiry));
  const valid = $derived(Number.isFinite(Number(qty)) && qty !== '' && qty !== null && Number(qty) >= 0 && (draft.item || description.trim()));

  async function save(e) {
    e.preventDefault();
    if (!valid || saving) return;
    saving = true;
    try {
      await onsave({ ndc11: draft.item?.ndc11 ?? null, description: draft.item ? null : description.trim(), lot: lot.trim(), expiry, qty: Number(qty), unit, note: note.trim() });
    } finally {
      saving = false;
    }
  }
  const step = (d) => (qty = Math.max(0, (Number(qty) || 0) + d));
</script>

<form class="card stack" onsubmit={save}>
  {#if draft.item}
    <div>
      <h2>{draft.item.name} <span class="strength">{draft.item.strength}</span></h2>
      <div class="muted">
        <span class="mono">{hyphen11(draft.item.ndc11)}</span>{draft.item.form ? ` · ${draft.item.form}` : ''}{draft.item.labeler ? ` · ${draft.item.labeler}` : ''}
      </div>
      {#if draft.item.package_description}<div class="muted">{draft.item.package_description.toLowerCase()}</div>{/if}
    </div>
  {:else}
    <label>What is it?
      <input type="text" bind:value={description} placeholder="Name, strength, form" />
    </label>
  {/if}
  {#each draft.warnings ?? [] as w}<p class="chip warn">{w}</p>{/each}

  <div class="row">
    <label class="grow">Lot <input type="text" bind:value={lot} autocapitalize="characters" autocomplete="off" /></label>
    <label class="grow">Expiry
      <input type="date" bind:value={expiry} />
    </label>
  </div>
    <label class="readlabel">
      <input type="file" accept="image/*" capture="environment" onchange={readLabel} disabled={reading} />
      <span>{reading ? 'Reading the label…' : read ? 'Read lot and expiry again' : 'Read lot and expiry with the camera'}</span>
    </label>
  {#if read && (read.lot || read.expiry || read.expiry_as_printed)}
    <p class="chip {read.confidence === 'high' ? 'info' : 'warn'}">
      {read.lot && read.expiry ? 'Lot and expiry' : read.lot ? 'Lot only' : read.expiry ? 'Expiry only' : 'Nothing'} filled in from the photo{read.expiry_as_printed ? `; date printed as “${read.expiry_as_printed}”` : ''}. Check against the package.
    </p>
    {#if !read.day_was_printed && read.expiry}<p class="muted">Only a month and year are printed, so the last day of the month was used.</p>{/if}
    {#if read.note}<p class="muted">{read.note}</p>{/if}
    {#if read.confidence === 'low'}<p class="muted">The print was hard to read. A closer, sharper photo will do better.</p>{/if}
  {/if}
  {#if readError}<p class="error" role="alert">{readError}</p>{/if}
  {#if flag === 'expired'}<p class="chip bad">Expired</p>{:else if flag === 'soon'}<p class="chip warn">Expires within 90 days</p>{/if}

  <div class="row qty">
    <button type="button" class="secondary" onclick={() => step(-1)} aria-label="One fewer">−</button>
    <input class="num" type="number" inputmode="decimal" min="0" step="any" bind:value={qty} aria-label="Quantity" />
    <button type="button" class="secondary" onclick={() => step(1)} aria-label="One more">+</button>
    <select bind:value={unit} aria-label="Unit">
      <option value="package">packages</option>
      <option value="each">each (tablets, vials, mL)</option>
    </select>
  </div>
  <label>Note <input type="text" bind:value={note} placeholder="optional" /></label>

  <div class="row">
    <button type="submit" class="grow" disabled={!valid || saving}>{saveLabel}</button>
    <button type="button" class="secondary" onclick={oncancel}>Cancel</button>
  </div>
</form>

<style>
  .strength { font-weight: 500; }
  .qty input { width: 6.5em; text-align: center; font-size: 22px; font-weight: 700; }
  .qty button { font-size: 22px; width: 52px; padding: 8px 0; }
  .qty select { flex: 1; min-width: 8em; width: auto; }
  p { margin: 0; justify-self: start; }
  .readlabel { display: block; }
  .readlabel input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .readlabel span {
    display: block; text-align: center; padding: 10px 16px; font-weight: 600; border-radius: 10px;
    background: var(--raised); color: var(--ink); cursor: pointer; font-size: 16px;
  }
  .readlabel input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
