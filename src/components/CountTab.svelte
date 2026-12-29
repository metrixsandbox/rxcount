<script>
  import DrugPicker from './DrugPicker.svelte';
  import EntryForm from './EntryForm.svelte';
  import LocationPicker from './LocationPicker.svelte';
  import { app, addEntry, voidEntry, rememberItem, learnScannedLot } from '../lib/state.svelte.js';
  import { hyphen11 } from '../lib/ndc.js';
  import { expiryFlag } from '../lib/counts.js';

  // The entry being filled in is kept on the phone until it is saved or cancelled, so that a reload, or
  // Android closing the app while it is in the background, does not lose it.
  const DRAFT_KEY = 'rxcount.draft';
  const DRAFT_MAX_AGE = 2 * 60 * 60 * 1000;
  function keptDraft() {
    try {
      const k = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
      if (k?.draft && k.sessionId === app.sessionId && Date.now() - k.at < DRAFT_MAX_AGE) return k;
    } catch { /* unreadable: start clean */ }
    return null;
  }
  const kept = keptDraft();
  // What has been typed into the form for the draft. Not reactive on purpose: the form reads it once, when it opens.
  // svelte-ignore non_reactive_update
  let edits = kept?.edits ?? null;
  let restored = $state(!!kept);

  let draft = $state(kept ? { ...kept.draft, autoRead: false } : null);
  let scanning = $state(false);
  let saved = $state('');
  let error = $state('');
  let savedTimer;

  function keep() {
    try {
      if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), sessionId: app.sessionId, draft: $state.snapshot(draft), edits }));
      else localStorage.removeItem(DRAFT_KEY);
    } catch { /* storage full or blocked: the entry is simply not kept */ }
  }
  $effect(keep);
  function edited(fields) {
    edits = fields;
    keep();
  }
  function open(d) {
    edits = null;
    restored = false;
    error = '';
    draft = d;
  }
  function announce(text) {
    saved = text;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (saved = ''), 4000);
  }
  const amount = (qty, unit) => `${qty} ${unit === 'package' ? (qty === 1 ? 'package' : 'packages') : 'each'}`;

  // Rapid mode: every scan that carries a lot and expiry is saved at once as one package, camera left open.
  let rapid = $state(localStorage.getItem('rapid') === '1');
  $effect(() => localStorage.setItem('rapid', rapid ? '1' : '0'));
  let last = $state(null); // the scan just saved in rapid mode
  let rapidCount = $state(0);

  async function picked(r) {
    if (!(rapid && r.method === 'scan')) return open(r);
    if (!r.item || !r.lot || !r.expiry) {
      // A linear barcode has no lot or expiry: stop for this one so they can be read from the label or typed.
      scanning = false;
      const missing = [!r.lot && 'lot', !r.expiry && 'expiry'].filter(Boolean).join(' or ');
      // The lookup has already said why when the NDC could not be found; do not say it twice.
      const why = r.item ? [`This barcode has no ${missing}. Point the camera at the printed lot and expiry.`] : r.warnings?.length ? [] : ['This NDC could not be looked up.'];
      open({ ...r, autoRead: !!r.item, warnings: [...(r.warnings ?? []), ...why] });
      return;
    }
    error = '';
    try {
      await rememberItem(r.item);
      const e = await addEntry({ ndc11: r.item.ndc11, lot: r.lot, expiry: r.expiry, qty: 1, unit: 'package', method: 'scan' });
      // A barcode lot is certain: it teaches the label reader this manufacturer's lot format.
      learnScannedLot(r.item.ndc11, r.lot).catch((e) => console.error('Could not record the lot format:', e));
      rapidCount++;
      last = { item: r.item, lot: r.lot, expiry: r.expiry, ids: [e.id], flag: expiryFlag(r.expiry), warnings: r.warnings ?? [] };
      if (last.flag === 'expired') navigator.vibrate?.([120, 80, 120, 80, 120]);
    } catch (err) {
      navigator.vibrate?.([200, 100, 200]);
      error = `That scan was NOT saved (${err.message}). Scan it again.`;
    }
  }

  async function oneMore() {
    const of = last;
    try {
      const e = await addEntry({ ndc11: of.item.ndc11, lot: of.lot, expiry: of.expiry, qty: 1, unit: 'package', method: 'scan' });
      of.ids.push(e.id);
      rapidCount++;
      navigator.vibrate?.(30);
    } catch (err) {
      error = `Not saved (${err.message}).`;
    }
  }

  /** Takes back the newest package of the scan on screen: the wrong box was scanned, or +1 was tapped twice. */
  async function undoLast() {
    const of = last;
    const id = of?.ids.at(-1);
    if (!id) return;
    try {
      await voidEntry(id);
      of.ids.pop();
      rapidCount = Math.max(0, rapidCount - 1);
      if (!of.ids.length && last === of) last = null;
      announce('Taken back. It stays in the record as voided.');
    } catch (err) {
      error = `Could not undo (${err.message}).`;
    }
  }

  const here = $derived(app.entries.filter((e) => (e.location_id ?? null) === (app.locationId ?? null)).slice(-20).reverse());
  const label = (e) => (e.ndc11 ? `${app.items[e.ndc11]?.name ?? hyphen11(e.ndc11)} ${app.items[e.ndc11]?.strength ?? ''}` : e.description);

  async function save(fields) {
    const wasScan = draft.method === 'scan';
    if (draft.item) await rememberItem(draft.item);
    await addEntry({ ...fields, method: draft.method });
    if (draft.method === 'scan' && draft.lot && fields.lot === draft.lot) learnScannedLot(draft.item?.ndc11, draft.lot).catch((e) => console.error('Could not record the lot format:', e));
    navigator.vibrate?.(40);
    announce(`Saved ${amount(fields.qty, fields.unit)} of ${draft.item?.name ?? fields.description}`);
    edits = null;
    restored = false;
    draft = null;
    scanning = wasScan; // straight back to the camera for the next package
    last = null;
  }

  function cancel() {
    edits = null;
    restored = false;
    draft = null;
  }
</script>

<div class="stack">
  <LocationPicker />
  {#if draft}
    {#if restored}<p class="muted" role="status">This entry was open when the app was last closed. Check it, then save or cancel.</p>{/if}
    <EntryForm {draft} restore={edits} onedit={edited} onsave={save} oncancel={cancel} saveLabel={draft.method === 'scan' ? 'Save and scan next' : 'Save'} />
  {:else}
    <label class="check"><input type="checkbox" bind:checked={rapid} /> Rapid scan: save each 2D barcode at once (lot and expiry included, quantity 1)</label>
    <DrugPicker bind:scanning continuous={rapid} onpick={picked} />
    {#if rapid && last}
      <div class={['card', 'lastscan', last.flag]} role="status">
        <div class="grow">
          <div><strong>{last.item.name}</strong> {last.item.strength}</div>
          <div class="num">Lot <strong>{last.lot}</strong> · Exp <strong>{last.expiry}</strong> · <strong>{last.ids.length}</strong> saved</div>
          {#if last.flag === 'expired'}<div class="chip bad">EXPIRED</div>{:else if last.flag === 'soon'}<div class="chip warn">Expires within 90 days</div>{/if}
          {#each last.warnings as w}<div class="chip warn">{w}</div>{/each}
        </div>
        <div class="lastbuttons">
          <button type="button" class="secondary plus" onclick={oneMore} aria-label="Add one more package of the same">+1</button>
          <button type="button" class="secondary small" onclick={undoLast} aria-label="Undo: take back the last package saved">Undo</button>
        </div>
      </div>
      <p class="muted">{rapidCount} saved this run. Use +1 for another package with the same barcode.</p>
    {/if}
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <p class="chip ok" role="status" hidden={!saved}>{saved}</p>

  {#if here.length}
    <section class="stack">
      <h2>Counted here</h2>
      <ul>
        {#each here as e (e.id)}
          <li class={{ voided: e.voided_at }}>
            <div class="grow">
              <div><strong class="num">{e.qty}</strong> {e.unit === 'package' ? 'pkg' : 'ea'} · {label(e)}</div>
              <div class="muted small">
                {e.lot ? `lot ${e.lot} · ` : ''}{e.expiry ? `exp ${e.expiry} · ` : ''}{new Date(e.counted_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{e.counted_by_name ? ` · ${e.counted_by_name}` : ''}{app.configured && e._dirty ? ' · not sent yet' : ''}
              </div>
            </div>
            {#if e.voided_at}<span class="muted small">voided</span>
            {:else}<button type="button" class="danger small" onclick={() => confirm('Void this entry? It stays in the record, crossed out.') && voidEntry(e.id)}>Void</button>{/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 8px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--line); }
  li.voided .grow { text-decoration: line-through; opacity: 0.55; }
  .grow { flex: 1; min-width: 0; }
  .small { font-size: 13px; }
  .check { display: flex; align-items: center; gap: 8px; color: var(--ink); font-size: 15px; min-height: 44px; }
  .check input { width: 20px; height: 20px; flex: none; }
  .lastscan { display: flex; gap: 10px; align-items: center; border-left: 6px solid var(--accent); }
  .lastscan.expired { border-left-color: var(--bad); }
  .lastscan.soon { border-left-color: var(--warn); }
  .lastbuttons { display: grid; gap: 14px; }
  .lastscan .plus { font-size: 20px; padding: 14px 18px; min-height: 56px; }
  .lastscan .small { min-height: 40px; }
  p[hidden] { display: none; }
  .lastscan .chip { margin-top: 4px; }
  p { margin: 0; justify-self: start; }
</style>
