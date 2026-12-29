<script>
  // Confirms one thing to be counted: what it is, lot and expiry, how many.
  import { untrack } from 'svelte';
  import { hyphen11 } from '../lib/ndc.js';
  import { expiryFlag } from '../lib/counts.js';
  import LabelScanner from './LabelScanner.svelte';
  import { app, profileFor, learnLabelRead } from '../lib/state.svelte.js';

  // restore: what the person had typed into this form before the page was reloaded or closed in the background.
  // onedit: told what is in the form whenever it changes, so that it can be kept for such a restore.
  let { draft, onsave, oncancel, saveLabel = 'Save', restore = null, onedit = null } = $props();
  // The form starts from the draft and is then the person's to edit; a new draft gets a new form.
  const start = untrack(() => ({ ...draft, ...(restore ?? {}) }));
  let qty = $state(start.qty ?? 1);
  let unit = $state(start.unit ?? 'package');
  let lot = $state(start.lot ?? '');
  let expiry = $state(start.expiry ?? '');
  let description = $state(start.description ?? (start.unresolved ? `NDC digits ${start.unresolved} (not looked up)` : ''));
  let note = $state(start.note ?? '');
  let saving = $state(false);
  let error = $state('');
  let monthOnly = $state(false); // the label prints only a month and year
  let formEl = $state();
  let reading = $state(!!start.autoRead); // the live label reader is open
  let read = $state(null); // what the camera read, shown until the person has checked it

  const ndc11 = start.item?.ndc11 ?? null;
  const profile = $derived(profileFor(ndc11));
  const known = $derived(app.profiles[ndc11 ? `l:${ndc11.slice(0, 5)}` : '']);
  const lotsKnown = $derived(Object.values(known?.masks ?? {}).reduce((a, b) => a + b, 0));

  $effect(() => {
    const fields = { qty, unit, lot, expiry, description, note };
    untrack(() => onedit?.(fields));
  });

  // Opening the form moves the reader's place (and the screen) to it, without calling up the keyboard.
  $effect(() => {
    formEl?.focus({ preventScroll: true });
    formEl?.scrollIntoView({ block: 'nearest' });
  });

  /** "2027-06" to the last day of that month, the convention for a date printed without a day. */
  function endOfMonth(ym) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return '';
    const [y, m] = ym.split('-').map(Number);
    return `${ym}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`;
  }

  // Enter on the phone keyboard closes the keyboard; it must not save the entry with the quantity unchecked.
  function noSubmit(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.currentTarget.blur();
  }

  function labelRead(r) {
    reading = false;
    if (r.lot) lot = r.lot;
    if (r.expiry) expiry = r.expiry;
    read = r;
  }

  const flag = $derived(expiryFlag(expiry));
  const valid = $derived(Number.isFinite(Number(qty)) && qty !== '' && qty !== null && Number(qty) >= 0 && (draft.item || description.trim()));

  async function save(e) {
    e.preventDefault();
    if (!valid || saving) return;
    saving = true;
    error = '';
    try {
      // What the person keeps or corrects is what the reader learns from.
      if (read) await learnLabelRead(ndc11, { text: read.text, filled: { lot: read.lot, expiry: read.expiry }, lot: lot.trim().toUpperCase() || null, expiry: expiry || null }).catch((e) => console.error('The label reader could not record what it learned:', e));
      await onsave({ ndc11: draft.item?.ndc11 ?? null, description: draft.item ? null : description.trim(), lot: lot.trim(), expiry, qty: Number(qty), unit, note: note.trim() });
    } catch (err) {
      error = `Not saved: ${err.message}`;
    } finally {
      saving = false;
    }
  }
  const step = (d) => (qty = Math.max(0, (Number(qty) || 0) + d));
</script>

<form class="card stack" onsubmit={save} bind:this={formEl} tabindex="-1" aria-label="Entry to save">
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
      <input type="text" bind:value={description} placeholder="Name, strength, form" autocomplete="off" enterkeyhint="done" onkeydown={noSubmit} />
    </label>
  {/if}
  {#each draft.warnings ?? [] as w}<p class="chip warn">{w}</p>{/each}

  <div class="row">
    <label class="grow">Lot <input type="text" bind:value={lot} autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" onkeydown={noSubmit} /></label>
    <label class="grow">{monthOnly ? 'Expiry (month and year)' : 'Expiry'}
      {#if monthOnly}
        <input type="month" placeholder="YYYY-MM" value={expiry.slice(0, 7)} onchange={(e) => (expiry = endOfMonth(e.currentTarget.value))} />
      {:else}
        <input type="date" bind:value={expiry} />
      {/if}
    </label>
  </div>
  <label class="check"><input type="checkbox" bind:checked={monthOnly} /> Only a month and year are printed{monthOnly && expiry ? ` (saved as ${expiry}, the last day of the month)` : ''}</label>
  {#if reading}
    <LabelScanner {profile} onresult={labelRead} onclose={() => (reading = false)} />
  {:else}
    <button type="button" class="secondary" onclick={() => (reading = true)}>{read ? 'Read lot and expiry again' : 'Read lot and expiry with the camera'}</button>
    {#if known?.reads || lotsKnown}
      <p class="muted learned">Learned for this manufacturer: {lotsKnown} confirmed lot{lotsKnown === 1 ? '' : 's'}, {known.reads} label{known.reads === 1 ? '' : 's'} read{known.reads ? ` (${known.clean} needed no correction)` : ''}.</p>
    {/if}
  {/if}
  {#if read && (read.lot || read.expiry || read.expiry_as_printed)}
    <p class="chip {read.learned ? 'ok' : read.confidence === 'high' ? 'info' : 'warn'}">
      {read.lot && read.expiry ? 'Lot and expiry' : read.lot ? 'Lot only' : read.expiry ? 'Expiry only' : 'Nothing'} filled in from the label{read.expiry_as_printed ? `; date printed as “${read.expiry_as_printed}”` : ''}. Check against the package.
    </p>
    {#if !read.day_was_printed && read.expiry}<p class="muted">Only a month and year are printed, so the last day of the month was used.</p>{/if}
    {#if read.note}<p class="muted">{read.note}</p>{/if}
    <p class="muted">If either is wrong, correct it before saving: the reader learns from what you save.</p>
  {/if}
  {#if flag === 'expired'}<p class="chip bad" role="status">Expired</p>{:else if flag === 'soon'}<p class="chip warn" role="status">Expires within 90 days</p>{/if}

  <div class="row qty">
    <button type="button" class="secondary" onclick={() => step(-1)} aria-label="One fewer">−</button>
    <input class="num" type="number" inputmode="decimal" min="0" step="any" bind:value={qty} aria-label="Quantity" enterkeyhint="done" onfocus={(e) => e.currentTarget.select()} />
    <button type="button" class="secondary" onclick={() => step(1)} aria-label="One more">+</button>
    <select bind:value={unit} aria-label="Unit">
      <option value="package">packages</option>
      <option value="each">each (tablets, vials, mL)</option>
    </select>
  </div>
  {#if Number(qty) === 0 && qty !== '' && qty !== null}<p class="chip warn">Quantity is 0. Saving records that none were found.</p>{/if}
  <label>Note <input type="text" bind:value={note} placeholder="optional" enterkeyhint="done" onkeydown={noSubmit} /></label>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="row">
    <button type="submit" class="grow save" disabled={!valid || saving}>{saving ? 'Saving…' : saveLabel}</button>
    <button type="button" class="secondary save" onclick={oncancel} disabled={saving}>Cancel</button>
  </div>
</form>

<style>
  .strength { font-weight: 500; }
  .qty input { width: 6.5em; text-align: center; font-size: 22px; font-weight: 700; }
  .qty button { font-size: 22px; width: 56px; min-height: 52px; padding: 8px 0; }
  .save { min-height: 52px; }
  .check { display: flex; align-items: center; gap: 8px; min-height: 36px; }
  .check input { width: 20px; height: 20px; flex: none; }
  form:focus { outline: none; }
  .qty select { flex: 1; min-width: 8em; width: auto; }
  p { margin: 0; justify-self: start; }
  .learned { font-size: 13px; }
</style>
