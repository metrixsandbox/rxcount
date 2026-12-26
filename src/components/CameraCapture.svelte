<script>
  // Takes a photo inside the app. Handing off to the phone's own camera app (a file input with `capture`)
  // lets Android close this page while it is in the background, which loses the count in progress.
  import { onMount, onDestroy } from 'svelte';

  let { onphoto, onclose, hint = '' } = $props();
  let video = $state();
  let error = $state('');
  let ready = $state(false);
  let busy = $state(false);
  let torchOn = $state(false);
  let torchAvailable = $state(false);
  let stream;

  onMount(async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
      torchAvailable = !!stream.getVideoTracks()[0].getCapabilities?.().torch;
      ready = true;
    } catch (e) {
      error =
        e.name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow the camera for this site, or use a saved photo instead.'
          : `The camera could not start (${e.name || e.message}).`;
    }
  });

  onDestroy(stop);

  function stop() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  /** The frame on screen, as a JPEG. */
  function frame() {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no image'))), 'image/jpeg', 0.92));
  }

  async function shoot() {
    if (busy || !ready) return;
    busy = true;
    try {
      let blob = null;
      // A still from the sensor is sharper than a video frame, where the phone offers it. With the light on
      // some phones flash and drop it mid-shot, so then the video frame is used.
      if ('ImageCapture' in window && !torchOn) {
        try {
          blob = await Promise.race([
            new ImageCapture(stream.getVideoTracks()[0]).takePhoto(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), 4000)),
          ]);
        } catch { /* fall back to the video frame */ }
      }
      blob ??= await frame();
      navigator.vibrate?.(40);
      stop();
      onphoto(blob);
    } catch (e) {
      error = `The photo could not be taken (${e.message}).`;
      busy = false;
    }
  }

  async function toggleTorch() {
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    torchOn = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: torchOn }] });
    } catch {
      torchOn = false;
    }
  }
</script>

<div class="camera" role="dialog" aria-label="Take a photo">
  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else}
    <div class="frame">
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline muted></video>
    </div>
    {#if hint}<p class="muted">{hint}</p>{/if}
  {/if}
  <div class="row">
    {#if !error}<button type="button" class="grow shutter" onclick={shoot} disabled={!ready || busy}>{busy ? 'Taking…' : 'Take photo'}</button>{/if}
    {#if torchAvailable}<button type="button" class="secondary" onclick={toggleTorch}>{torchOn ? 'Light off' : 'Light on'}</button>{/if}
    <button type="button" class="secondary" onclick={() => { stop(); onclose(); }}>Cancel</button>
  </div>
</div>

<style>
  .camera { display: grid; gap: 10px; }
  .frame { overflow: hidden; border-radius: 12px; background: #000; aspect-ratio: 3 / 4; max-height: 62vh; width: 100%; }
  video { width: 100%; height: 100%; object-fit: contain; display: block; }
  .shutter { padding: 16px; font-size: 18px; }
  p { margin: 0; }
</style>
