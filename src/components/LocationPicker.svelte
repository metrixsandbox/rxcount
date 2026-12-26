<script>
  import { app, addLocation, selectLocation } from '../lib/state.svelte.js';
  let adding = $state(false);
  let name = $state('');

  async function add(e) {
    e.preventDefault();
    await addLocation(name);
    name = '';
    adding = false;
  }
</script>

{#if adding || !app.locations.length}
  <form class="row" onsubmit={add}>
    <input class="grow" type="text" bind:value={name} placeholder="New location, e.g. Fridge 2, shelf B" aria-label="New location name" />
    <button type="submit" disabled={!name.trim()}>Add</button>
    {#if app.locations.length}<button type="button" class="secondary" onclick={() => (adding = false)}>Cancel</button>{/if}
  </form>
{:else}
  <div class="row">
    <label class="grow">Counting in
      <select value={app.locationId ?? ''} onchange={(e) => selectLocation(e.currentTarget.value)}>
        <option value="">No location</option>
        {#each app.locations as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
      </select>
    </label>
    <button type="button" class="secondary" style="align-self:end" onclick={() => (adding = true)}>New</button>
  </div>
{/if}
