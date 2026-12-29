<script>
  // A button that opens the in-app camera and hands back the photo. A saved photo can be chosen instead.
  import CameraCapture from './CameraCapture.svelte';

  let { label, onphoto, hint = '', quiet = false, disabled = false } = $props();
  let open = $state(false);

  function pick(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file) onphoto(file);
  }
</script>

{#if open}
  <CameraCapture {hint} onphoto={(blob) => { open = false; onphoto(blob); }} onclose={() => (open = false)} />
{:else}
  <div class="stack">
    <button type="button" class={quiet ? 'secondary' : 'big'} onclick={() => (open = true)} {disabled}>{label}</button>
    {#if !quiet}
      <label class="saved">
        <input type="file" accept="image/*" onchange={pick} {disabled} />
        <span>or use a saved photo</span>
      </label>
    {/if}
  </div>
{/if}

<style>
  .stack { gap: 6px; }
  .big { padding: 18px; font-size: 18px; }
  .saved { display: block; justify-self: center; padding: 12px 16px; } /* a full-size touch target */
  .saved input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .saved span { color: var(--accent); text-decoration: underline; cursor: pointer; font-size: 14px; }
  .saved input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
