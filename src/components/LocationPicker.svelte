<script>
  import { app, addLocation, selectLocation } from '../lib/state.svelte.js';
  let adding = $state(false);
  let name = $state('');
  let busy = $state(false);
  let error = $state('');

  async function add(e) {
    e.preventDefault();
    if (busy || !name.trim()) return;
    busy = true;
    error = '';
    try {
      await addLocation(name);
      name = '';
      adding = false;
    } catch (err) {
      error = `The location could not be saved (${err.message}).`;
    } finally {
      busy = false;
    }
  }

  // "New" was tapped to type a name: put the cursor there. Not on first use, where the form is simply
  // part of the page and a keyboard popping up unasked would hide it.
  const focusIfAsked = (node) => {
    if (adding) node.focus();
  };
</script>

{#if adding || !app.locations.length}
  <form class="stack" onsubmit={add}>
    <label>{app.locations.length ? 'New location' : 'Where are you counting? (optional)'}
      <input type="text" bind:value={name} placeholder="e.g. Fridge 2, shelf B" autocomplete="off" enterkeyhint="done" {@attach focusIfAsked} />
    </label>
    <div class="row">
      <button type="submit" class="grow" disabled={busy || !name.trim()}>Add location</button>
      {#if app.locations.length}<button type="button" class="secondary" onclick={() => { adding = false; name = ''; }}>Cancel</button>{/if}
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </form>
{:else}
  <div class="stack">
    <div class="row">
      <label class="grow">Counting in
        <select value={app.locationId ?? ''} onchange={(e) => selectLocation(e.currentTarget.value)}>
          <option value="">No location</option>
          {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </label>
      <button type="button" class="secondary new" onclick={() => (adding = true)} aria-label="Add a new location">New</button>
    </div>
    {#if !app.locationId}<p class="chip warn">No location chosen. Entries will be saved without one.</p>{/if}
  </div>
{/if}

<style>
  .stack { gap: 6px; }
  .new { align-self: end; min-height: 48px; }
  p { margin: 0; justify-self: start; }
</style>
