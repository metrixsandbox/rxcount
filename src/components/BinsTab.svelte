<script>
  // The bin list: every place stock is kept, what belongs in it and its PAR. Bins are added one at a time or
  // pasted in from a spreadsheet, and each gets a printed 2D label that the camera can find it by.
  import BinFinder from './BinFinder.svelte';
  import DrugPicker from './DrugPicker.svelte';
  import LabelScanner from './LabelScanner.svelte';
  import { emptyProfile } from '../lib/labelprofile.js';
  import { expiryFlag } from '../lib/counts.js';
  import BinCount from './BinCount.svelte';
  import ShelfSetup from './ShelfSetup.svelte';
  import ShelfCount from './ShelfCount.svelte';
  import { app, saveBin, retireBin, importBins, addLocation } from '../lib/state.svelte.js';
  import { parseBinRows, suggestCode, UNIT_CHOICES, shelfOf, pocketsOf } from '../lib/bins.js';
  import { parStatus, rangeText } from '../lib/bincount.js';

  let { onlabels, onreorder, onstock } = $props();

  let where = $state(app.locationId ?? ''); // the place whose bins are listed; '' for all
  let filter = $state('');
  let mode = $state('list'); // 'list', 'count' (one bin), 'edit' (one bin), 'import', 'scan', 'read' (a new bin's label), 'drug' (what the new bin holds)
  let reading = $state(false);
  let lotRead = $state(false); // the camera is reading the lot and expiry printed on a package
  const profile = emptyProfile(); // bins are being added one after another from their labels
  let counting = $state(null); // the bin being counted
  let shelf = $state(null); // {code, location_id}: the shelf being counted or given more pockets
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
  // The first pocket of each shelf in the list carries the shelf's heading and its one-photo count.
  const heads = $derived.by(() => {
    const seen = new Set(), out = {};
    for (const b of shown) {
      const code = shelfOf(b);
      const key = `${b.location_id ?? ''}|${code}`;
      if (!code || seen.has(key)) continue;
      seen.add(key);
      out[b.id] = { code, location_id: b.location_id ?? null, n: pocketsOf(app.bins, code, b.location_id).length };
    }
    return out;
  });
  function countShelf(s, to = 'shelf') {
    shelf = { code: s.code, location_id: s.location_id };
    error = '';
    said = '';
    mode = to;
  }
  function count(bin) {
    counting = bin;
    error = '';
    said = '';
    mode = 'count';
  }
  const parText = (b) => (b.par === null || b.par === undefined ? null : `PAR ${b.par} ${b.unit === 'each' ? '' : b.unit}`.trim());

  function open(bin = null) {
    editing = bin;
    form = bin ? { code: bin.code, name: bin.name, par: bin.par ?? '', unit: bin.unit, item_no: bin.item_no ?? '', note: bin.note ?? '', location_id: bin.location_id ?? '', lot: bin.lot ?? '', expiry: bin.expiry ?? '', per_pack: bin.per_pack ?? '', arrangement: bin.arrangement ?? '' }
      : { code: '', name: '', par: '', unit: 'each', item_no: '', note: '', location_id: where, lot: '', expiry: '', per_pack: '', arrangement: '' };
    lotRead = false;
    error = '';
    said = '';
    mode = 'edit';
  }
  const back = () => { mode = 'list'; reading = false; error = ''; };
  /** A label was read: the new bin's form opens with what it said, to be checked and given a PAR. */
  function fromLabel(read) {
    open();
    reading = true;
    form = { ...form, name: read.name, item_no: read.item_no, par: read.par ?? '', unit: read.unit ?? 'each', code: suggestCode(app.bins, { code: read.code, item_no: read.item_no, location_id: where || null }) };
    // A label that only says where the bin is: what is kept in it comes from the package, next.
    if (read.code && !read.name) mode = 'drug';
  }
  /** The medication for the bin whose place was just read: from its barcode, its NDC or its name. */
  function fromDrug(picked) {
    const item = picked.item;
    const ndc = item?.ndc10 ?? picked.unresolved ?? '';
    form = { ...form, name: item ? [item.name, item.strength].filter(Boolean).join(' ') : picked.description ?? '', note: ndc ? `NDC ${ndc}` : form.note, lot: picked.lot ?? form.lot, expiry: picked.expiry ?? form.expiry };
    mode = 'edit';
  }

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
      said = `${editing ? 'Changed' : 'Added'} ${b.code}${reading ? `: ${b.name}` : ''}.`;
      mode = reading ? 'read' : 'list';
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

</script>

<div class="stack">
  {#if mode === 'scan'}
    <BinFinder bins={where ? app.bins.filter((b) => b.location_id === where) : app.bins} onfound={count} onclose={back} />
  {:else if mode === 'read'}
    {#if said}<p class="chip ok" role="status">{said} Now the next bin’s label.</p>{/if}
    <BinFinder adding bins={where ? app.bins.filter((b) => b.location_id === where) : app.bins} onread={fromLabel} onfound={(b) => { reading = false; open(b); }} onclose={back} />
  {:else if mode === 'drug'}
    <div class="card stack">
      <h2>Bin {form.code}</h2>
      <p class="muted">Now the medication kept in it.</p>
      <DrugPicker onpick={fromDrug} describeLabel="Use" hint="Scan the barcode on one package from this bin, or type its NDC or name." />
      <div class="row">
        <button type="button" class="secondary grow" onclick={() => (mode = 'edit')}>Type it instead</button>
        <button type="button" class="secondary grow" onclick={() => (mode = 'read')}>Read the label again</button>
      </div>
    </div>
  {:else if mode === 'newshelf'}
    <ShelfSetup locationId={where} onclose={(text) => { said = text; mode = 'list'; }} />
  {:else if mode === 'pockets'}
    <ShelfSetup locationId={shelf.location_id ?? ''} shelf={shelf.code} onclose={(text) => { said = text; mode = text ? 'list' : 'shelf'; }} />
  {:else if mode === 'shelf'}
    {#key `${shelf.location_id}|${shelf.code}`}
      <ShelfCount shelf={shelf.code} pockets={pocketsOf(app.bins, shelf.code, shelf.location_id)} onclose={(text) => { said = text; mode = 'list'; }} onmore={() => (mode = 'pockets')} />
    {/key}
  {:else if mode === 'count'}
    {#key counting.id}
      <BinCount bin={counting} onclose={(text) => { said = text; mode = 'list'; }} onedit={() => open(counting)} />
    {/key}
  {:else if mode === 'edit'}
    <form class="card stack" onsubmit={save}>
      <h2>{editing ? `Bin ${editing.code}` : 'New bin'}</h2>
      {#if reading}<p class="chip info read" role="status">Read from the label. Check each line against the bin, and set the PAR if the label has none.</p>{/if}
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
      {#if form.unit !== 'each'}
        <label>How many are in each {form.unit} <input type="number" inputmode="decimal" min="0" step="any" bind:value={form.per_pack} placeholder="optional, such as 10" /></label>
      {/if}
      {#if lotRead}
        <LabelScanner {profile} onresult={(r) => { lotRead = false; if (r.lot) form.lot = r.lot; if (r.expiry) form.expiry = r.expiry; }} onclose={() => (lotRead = false)} cancelLabel="Type them instead" />
      {:else}
        <div class="row">
          <label class="grow">Lot <input type="text" bind:value={form.lot} placeholder="optional" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" /></label>
          <label class="grow">Expiry <input type="date" bind:value={form.expiry} /></label>
        </div>
        {#if expiryFlag(form.expiry)}<p class="chip {expiryFlag(form.expiry) === 'expired' ? 'bad' : 'warn'}">{expiryFlag(form.expiry) === 'expired' ? 'That date has passed.' : 'That expires within 90 days.'}</p>{/if}
        <button type="button" class="secondary" onclick={() => (lotRead = true)}>Read lot and expiry with the camera</button>
      {/if}
      <label>Where it is and how it sits <input type="text" bind:value={form.arrangement} placeholder="optional, such as: back left, cartons on end, one layer" autocomplete="off" /></label>
      <label>Note <input type="text" bind:value={form.note} placeholder="optional" autocomplete="off" /></label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="row">
        <button type="submit" class="grow" disabled={busy}>{busy ? 'Saving…' : reading ? 'Save and read the next label' : 'Save bin'}</button>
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
    <button type="button" onclick={() => { error = ''; said = ''; reading = true; mode = 'read'; }}>Add bins from their labels</button>
    <button type="button" class="secondary" onclick={() => { error = ''; said = ''; mode = 'newshelf'; }}>Add a shelf with several pockets</button>
    <div class="row">
      <button type="button" class="secondary grow" onclick={() => open()}>Type one in</button>
      <button type="button" class="secondary grow" onclick={() => { error = ''; said = ''; mode = 'import'; }}>Paste a list</button>
    </div>
    {#if app.bins.length}
      <div class="row">
        <button type="button" class="secondary grow" onclick={() => { error = ''; mode = 'scan'; }}>Scan a bin to count</button>
        <button type="button" class="secondary grow" onclick={() => onlabels(where)} disabled={!shown.length}>Print labels</button>
      </div>
      <input type="text" bind:value={filter} placeholder="Filter by code, name or item number" aria-label="Filter" autocomplete="off" autocapitalize="off" spellcheck="false" />
    {/if}
    {#if app.bins.length}
      <button type="button" class="secondary grow" onclick={() => onstock(where)}>In stock</button>
      <button type="button" class={tally.below ? 'grow' : 'secondary grow'} onclick={() => onreorder(where)}>Reorder list{tally.below ? ` (${tally.below} below PAR)` : ''}</button>
    {/if}
    {#if said}<p class="chip ok" role="status">{said}</p>{/if}
    {#if app.keptExamples}<p class="muted" role="status">{app.keptExamples} teaching photo{app.keptExamples === 1 ? ' is' : 's are'} kept on this phone, waiting to be sent to the database.</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if !app.bins.length}
      <p class="muted">No bins yet. A bin is one labelled place for one product: a pocket in a fridge, a bin on a cart. Each gets a PAR, the amount to keep on hand, and a printed label the camera can find it by.</p>
    {:else}
      <p class="muted">{shown.length} bin{shown.length === 1 ? '' : 's'}{tally.below ? ` · ${tally.below} below PAR` : ''}{tally.unsure ? ` · ${tally.unsure} to count by hand` : ''}{tally.uncounted ? ` · ${tally.uncounted} not counted` : ''}{noPar ? ` · ${noPar} with no PAR yet` : ''}. Tap a bin to count it.</p>
      <ul class="bins">
        {#each shown as b (b.id)}
          {@const s = standing(b)}
          {#if heads[b.id]}
            <li class="shelf">
              <span class="grow"><span class="mono">{heads[b.id].code}</span> · {heads[b.id].n} pocket{heads[b.id].n === 1 ? '' : 's'}{!where ? ` · ${placeName(heads[b.id].location_id)}` : ''}</span>
              <button type="button" class="small" onclick={() => countShelf(heads[b.id])} aria-label="Count shelf {heads[b.id].code}">Count from one photo</button>
            </li>
          {/if}
          <li>
            <button type="button" class="bin" onclick={() => count(b)} aria-label="Count bin {b.code}">
              <span class="mono code">{b.code}</span>
              <span class="what">
                <strong>{b.name}</strong>
                <span class="muted">{[!where && placeName(b.location_id), b.item_no && `item ${b.item_no}`, b.arrangement, b.note].filter(Boolean).join(' · ')}</span>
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
  .read { display: block; justify-self: stretch; padding: 8px 12px; border-radius: 10px; }
  .bins { list-style: none; margin: 0; padding: 0; }
  .bins li { border-bottom: 1px solid var(--line); }
  .bins li.shelf { display: flex; align-items: center; gap: 10px; padding: 10px 2px 8px; margin-top: 8px; font-weight: 700; border-bottom: 2px solid var(--line); }
  .grow { flex: 1; min-width: 0; }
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
