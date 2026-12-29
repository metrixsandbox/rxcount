<script>
  // The bin list: every place stock is kept, what belongs in it and its PAR. Bins are added one at a time or
  // pasted in from a spreadsheet, and each gets a printed 2D label that the camera can find it by.
  import Scanner from './Scanner.svelte';
  import BinCount from './BinCount.svelte';
  import { app, saveBin, retireBin, importBins, addLocation } from '../lib/state.svelte.js';
  import { parseBinRows, parseBinLabel, UNIT_CHOICES } from '../lib/bins.js';
  import { parStatus, rangeText } from '../lib/bincount.js';

  let { onlabels } = $props();

  let where = $state(app.locationId ?? ''); // the place whose bins are listed; '' for all
  let filter = $state('');
  let mode = $state('list'); // 'list', 'count' (one bin), 'edit' (one bin), 'import', 'scan'
  let counting = $state(null); // the bin being counted
  let editing = $state(null); // the bin being changed, or null for a new one
  let form = $state({});
  let pasted = $state('');
  let busy = $state(false);
  let error = $state('');
  let said = $state('');
  let newPlace = $state('');

  const placeName = (id) => app.locations.find((l) => l.id === id)?.name ?? 'No location';
  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    return app.bins.filter((b) => (!where || b.location_id === where) && (!q || `${b.code} ${b.name} ${b.item_no ?? ''} ${b.note ?? ''}`.toLowerCase().includes(q)));
  });
  const noPar = $derived(shown.filter((b) => b.par === null || b.par === undefined).length);
  const parsed = $derived(parseBinRows(pasted));
  // Where each bin stands: its newest count against its PAR.
  const standing = (b) => {
    const c = app.onHand[b.id];
    return { c, status: c ? parStatus(b.par, c) : 'none' };
  };
  const tally = $derived.by(() => {
    const t = { below: 0, unsure: 0, uncounted: 0 };
    for (const b of shown) {
      const s = standing(b);
      if (!s.c) t.uncounted++;
      else if (s.status === 'below') t.below++;
      else if (s.status === 'unsure') t.unsure++;
    }
    return t;
  });
  function count(bin) {
    counting = bin;
    error = '';
    said = '';
    mode = 'count';
  }
  const parText = (b) => (b.par === null || b.par === undefined ? null : `PAR ${b.par} ${b.unit === 'each' ? '' : b.unit}`.trim());

  function open(bin = null) {
    editing = bin;
    form = bin ? { code: bin.code, name: bin.name, par: bin.par ?? '', unit: bin.unit, item_no: bin.item_no ?? '', note: bin.note ?? '', location_id: bin.location_id ?? '' }
      : { code: '', name: '', par: '', unit: 'each', item_no: '', note: '', location_id: where };
    error = '';
    said = '';
    mode = 'edit';
  }
  const back = () => { mode = 'list'; error = ''; };

  async function act(fn) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await fn();
    } catch (e) {
      error = e.message;
    } finally {
      busy = false;
    }
  }

  const save = (e) => {
    e.preventDefault();
    return act(async () => {
      const b = await saveBin(form, editing?.id ?? null);
      said = `${editing ? 'Changed' : 'Added'} ${b.code}.`;
      mode = 'list';
    });
  };

  const retire = () => {
    if (!confirm(`Take ${editing.code} (${editing.name}) off the list? Its printed label will stop working.`)) return;
    return act(async () => {
      await retireBin(editing.id);
      said = `${editing.code} is off the list.`;
      mode = 'list';
    });
  };

  const bringIn = () => act(async () => {
    const r = await importBins(parsed.rows, where || null);
    said = `${r.added} added${r.updated ? `, ${r.updated} updated` : ''}.`;
    pasted = '';
    mode = 'list';
  });

  const addPlace = (e) => {
    e.preventDefault();
    return act(async () => {
      await addLocation(newPlace);
      where = app.locationId ?? '';
      newPlace = '';
    });
  };

  function scanned(text) {
    mode = 'list';
    const id = parseBinLabel(text);
    const bin = id && app.bins.find((b) => b.id === id);
    if (bin) return count(bin);
    error = id ? 'That bin label is not on this list. It may have been taken off, or this phone has not synced yet.' : 'That is not a bin label. Bin labels are the square codes printed from this page.';
  }
</script>

<div class="stack">
  {#if mode === 'scan'}
    <Scanner what="bin label" hint="Hold the square code on the bin's label inside the box." onresult={scanned} onclose={back} />
  {:else if mode === 'count'}
    {#key counting.id}
      <BinCount bin={counting} onclose={(text) => { said = text; mode = 'list'; }} onedit={() => open(counting)} />
    {/key}
  {:else if mode === 'edit'}
    <form class="card stack" onsubmit={save}>
      <h2>{editing ? `Bin ${editing.code}` : 'New bin'}</h2>
      <label>Where
        <select bind:value={form.location_id}>
          <option value="">No location</option>
          {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </label>
      <div class="row">
        <label class="code">Bin code <input type="text" bind:value={form.code} placeholder="03-04-02" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" /></label>
        <label class="grow">Item number <input type="text" bind:value={form.item_no} placeholder="optional" autocomplete="off" autocorrect="off" spellcheck="false" /></label>
      </div>
      <label>What is kept in it <input type="text" bind:value={form.name} placeholder="Norepinephrine 4 mg/250 mL" autocomplete="off" /></label>
      <div class="row">
        <label class="code">PAR <input type="number" inputmode="decimal" min="0" step="any" bind:value={form.par} placeholder="none" /></label>
        <label class="grow">Counted in
          <select bind:value={form.unit}>
            {#each [...new Set([...UNIT_CHOICES, form.unit])] as u (u)}<option value={u}>{u}</option>{/each}
          </select>
        </label>
      </div>
      <label>Note <input type="text" bind:value={form.note} placeholder="optional" autocomplete="off" /></label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="row">
        <button type="submit" class="grow" disabled={busy}>{busy ? 'Saving…' : 'Save bin'}</button>
        <button type="button" class="secondary" onclick={back} disabled={busy}>Cancel</button>
      </div>
      {#if editing}<button type="button" class="danger" onclick={retire} disabled={busy}>Take this bin off the list</button>{/if}
    </form>
  {:else if mode === 'import'}
    <div class="card stack">
      <h2>Paste a list{where ? ` for ${placeName(where)}` : ''}</h2>
      <p class="muted">Copy the rows from a spreadsheet and paste them here, one bin per line: <strong>code, what is in it, PAR, unit, item number</strong>. Only the first two are needed. With a heading row the columns can be in any order. A code already on the list is updated, and keeps its label.</p>
      <textarea rows="8" bind:value={pasted} placeholder={'03-04-01\tInsulin regular human 100 U/mL\t6\tvial\n03-04-02\tFosphenytoin 100 mg/2 mL\t4'} autocapitalize="off" autocorrect="off" spellcheck="false"></textarea>
      {#if pasted.trim()}
        <p role="status"><strong>{parsed.rows.length}</strong> bin{parsed.rows.length === 1 ? '' : 's'} read{parsed.rows.length ? `: ${parsed.rows[0].code} ${parsed.rows[0].name}${parsed.rows[0].par !== null ? `, PAR ${parsed.rows[0].par} ${parsed.rows[0].unit}` : ''}${parsed.rows.length > 1 ? ', …' : ''}` : ''}</p>
        {#if parsed.problems.length}
          <ul class="problems">
            {#each parsed.problems.slice(0, 8) as p (p.line)}<li>Line {p.line} left out ({p.why}): <span class="muted">{p.text}</span></li>{/each}
            {#if parsed.problems.length > 8}<li>…and {parsed.problems.length - 8} more</li>{/if}
          </ul>
        {/if}
      {/if}
      {#if !where}<p class="chip warn">No location is chosen: these bins will be added without one.</p>{/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="row">
        <button type="button" class="grow" onclick={bringIn} disabled={busy || !parsed.rows.length}>{busy ? 'Adding…' : `Add ${parsed.rows.length || ''} to the list`}</button>
        <button type="button" class="secondary" onclick={back} disabled={busy}>Cancel</button>
      </div>
    </div>
  {:else}
    <div class="row">
      <label class="grow">Bins in
        <select bind:value={where}>
          <option value="">All locations</option>
          {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </label>
    </div>
    {#if !app.locations.length}
      <form class="row" onsubmit={addPlace}>
        <input class="grow" type="text" bind:value={newPlace} placeholder="First, name a place: Fridge 1, IV room cart" aria-label="New location" autocomplete="off" />
        <button type="submit" class="secondary" disabled={busy || !newPlace.trim()}>Add</button>
      </form>
    {/if}
    <div class="row">
      <button type="button" class="grow" onclick={() => open()}>Add a bin</button>
      <button type="button" class="secondary grow" onclick={() => { error = ''; said = ''; mode = 'import'; }}>Paste a list</button>
    </div>
    {#if app.bins.length}
      <div class="row">
        <button type="button" class="secondary grow" onclick={() => { error = ''; mode = 'scan'; }}>Scan a bin to count</button>
        <button type="button" class="secondary grow" onclick={() => onlabels(where)} disabled={!shown.length}>Print labels</button>
      </div>
      <input type="text" bind:value={filter} placeholder="Filter by code, name or item number" aria-label="Filter" autocomplete="off" autocapitalize="off" spellcheck="false" />
    {/if}
    {#if said}<p class="chip ok" role="status">{said}</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if !app.bins.length}
      <p class="muted">No bins yet. A bin is one labelled place for one product: a pocket in a fridge, a bin on a cart. Each gets a PAR, the amount to keep on hand, and a printed label the camera can find it by.</p>
    {:else}
      <p class="muted">{shown.length} bin{shown.length === 1 ? '' : 's'}{tally.below ? ` · ${tally.below} below PAR` : ''}{tally.unsure ? ` · ${tally.unsure} to count by hand` : ''}{tally.uncounted ? ` · ${tally.uncounted} not counted` : ''}{noPar ? ` · ${noPar} with no PAR yet` : ''}. Tap a bin to count it.</p>
      <ul class="bins">
        {#each shown as b (b.id)}
          {@const s = standing(b)}
          <li>
            <button type="button" class="bin" onclick={() => count(b)} aria-label="Count bin {b.code}">
              <span class="mono code">{b.code}</span>
              <span class="what">
                <strong>{b.name}</strong>
                <span class="muted">{[!where && placeName(b.location_id), b.item_no && `item ${b.item_no}`, b.note].filter(Boolean).join(' · ')}</span>
              </span>
              <span class="right">
                {#if s.c}<span class={['have', s.status]}>{s.c.method === 'photo' && rangeText(s.c) ? '~' : ''}{s.c.qty} on hand{s.status === 'below' ? ' · reorder' : s.status === 'unsure' ? ' · check' : ''}</span>{/if}
                <span class={['par', { none: !parText(b) }]}>{parText(b) ?? 'no PAR'}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>

<style>
  p { margin: 0; }
  p.chip { justify-self: start; }
  .code { width: 8.5em; flex: none; }
  .bins { list-style: none; margin: 0; padding: 0; }
  .bins li { border-bottom: 1px solid var(--line); }
  .bin {
    display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; background: none; color: var(--ink);
    border-radius: 0; padding: 10px 2px; font-weight: 400; min-height: 56px;
  }
  .bin .code { width: auto; min-width: 5.2em; font-weight: 700; font-size: 15px; }
  .what { flex: 1; min-width: 0; display: grid; }
  .what .muted { font-size: 13px; }
  .right { flex: none; display: grid; justify-items: end; gap: 2px; }
  .have { font-weight: 700; font-size: 14px; white-space: nowrap; color: var(--accent); }
  .have.below { color: var(--bad); }
  .have.unsure { color: var(--warn); }
  .par { font-weight: 600; font-size: 13px; white-space: nowrap; color: var(--muted); }
  .par.none { color: var(--warn); font-weight: 600; }
  .problems { margin: 0; padding-left: 18px; font-size: 14px; color: var(--warn); }
  textarea { font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; font-size: 13px; white-space: pre; overflow-x: auto; }
</style>
