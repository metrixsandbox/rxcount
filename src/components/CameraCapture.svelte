<script>
  // Takes a photo inside the app. Handing off to the phone's own camera app (a file input with `capture`)
  // lets Android close this page while it is in the background, which loses the count in progress.
  import { onMount, onDestroy } from 'svelte';
  import { openCamera, cameraErrorMessage } from '../lib/image.js';

  let { onphoto, onclose, hint = '' } = $props();
  let video = $state();
  let error = $state('');
  let ready = $state(false);
  let busy = $state(false);
  let torchOn = $state(false);
  let torchAvailable = $state(false);
  let canRetry = $state(false);
  let stream = null;
  let starting = false;
  let gone = false; // closed, photo taken or removed: the camera must not be opened again

  async function start() {
    if (gone || stream || starting) return;
    starting = true;
    error = '';
    try {
      const s = await openCamera(3840, 2160);
      // Closed or put in the background while the phone was asking for permission: let go of it at once.
      if (gone || document.hidden) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.srcObject = s;
      await video.play();
      torchAvailable = !!s.getVideoTracks()[0].getCapabilities?.().torch;
      ready = true;
    } catch (e) {
      if (gone || document.hidden) return;
      release();
      canRetry = e?.name !== 'NoCameraApi';
      error = cameraErrorMessage(e, 'You can cancel and use a saved photo instead.');
    } finally {
      starting = false;
    }
  }

  /** Lets go of the camera (and its light); start() opens it again. */
  function release() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    ready = false;
    torchOn = false;
    torchAvailable = false;
  }

  function stop() {
    gone = true;
    release();
  }

  // A phone put down or switched to another app must not keep the camera and the light on.
  const visibility = () => (document.hidden ? !busy && release() : !error && start());

  onMount(() => {
    document.addEventListener('visibilitychange', visibility);
    start();
  });

  onDestroy(() => {
    document.removeEventListener('visibilitychange', visibility);
    stop();
  });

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
      canRetry = true;
      error = `The photo could not be taken (${e.message}).`;
      busy = false;
      release();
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

<div class="camera" role="group" aria-label="Camera">
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  <div class="frame" hidden={!!error}>
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} playsinline muted></video>
  </div>
  {#if hint && !error}<p class="muted">{hint}</p>{/if}
  <div class="row">
    {#if !error}<button type="button" class="grow shutter" onclick={shoot} disabled={!ready || busy}>{busy ? 'Taking…' : ready ? 'Take photo' : 'Starting the camera…'}</button>{/if}
    {#if error && canRetry}<button type="button" class="grow" onclick={start}>Try again</button>{/if}
    {#if torchAvailable}<button type="button" class="secondary" aria-pressed={torchOn} onclick={toggleTorch}>{torchOn ? 'Light off' : 'Light on'}</button>{/if}
    <button type="button" class="secondary" onclick={() => { stop(); onclose(); }}>Cancel</button>
  </div>
</div>

<style>
  .camera { display: grid; gap: 10px; }
  .frame { overflow: hidden; border-radius: 12px; background: #000; aspect-ratio: 3 / 4; max-height: 62vh; width: 100%; }
  video { width: 100%; height: 100%; object-fit: contain; display: block; }
  .frame[hidden] { display: none; }
  .shutter { padding: 16px; font-size: 18px; }
  .row button { min-height: 48px; }
  p { margin: 0; }
</style>
