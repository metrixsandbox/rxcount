<script>
  // Reads the lot and expiry by pointing the camera at the label: no shutter. Each frame is read on the
  // phone, and a value is accepted once two frames agree on it, which filters out one-off misreads.
  import { onMount, onDestroy } from 'svelte';
  import { readCanvas, warmUp } from '../lib/ocr.js';

  let { profile, onresult, onclose } = $props();
  let video = $state();
  let frameEl = $state();
  let error = $state('');
  let status = $state('Starting the camera…');
  let lot = $state(null);
  let expiry = $state(null);
  let torchOn = $state(false);
  let torchAvailable = $state(false);
  let stream;
  let running = true;
  const votes = { lot: new Map(), expiry: new Map() };
  const seen = { printed: null, dayPrinted: false, notes: new Set(), texts: [], confidence: 'low', learned: false };
  const canvas = document.createElement('canvas');

  onMount(async () => {
    warmUp();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
      torchAvailable = !!stream.getVideoTracks()[0].getCapabilities?.().torch;
      loop();
    } catch (e) {
      error =
        e.name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow the camera for this site, or type the lot and expiry.'
          : `The camera could not start (${e.name || e.message}).`;
    }
  });

  onDestroy(stop);

  function stop() {
    running = false;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  /** The part of the video that is on screen, drawn about 1600 pixels wide. */
  function grab() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const box = frameEl.getBoundingClientRect();
    const scale = Math.max(box.width / vw, box.height / vh); // object-fit: cover
    const sw = box.width / scale, sh = box.height / scale;
    const zoom = Math.min(2, 1600 / sw);
    canvas.width = Math.round(sw * zoom);
    canvas.height = Math.round(sh * zoom);
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  const vote = (field, value) => {
    if (!value) return null;
    const n = (votes[field].get(value) ?? 0) + 1;
    votes[field].set(value, n);
    return n >= 2 ? value : null;
  };

  async function loop() {
    status = 'Loading the reader…';
    while (running) {
      if (!video?.videoWidth) {
        await new Promise((r) => setTimeout(r, 100));
        continue;
      }
      try {
        const r = await readCanvas(grab(), profile);
        if (!running) return;
        status = 'Reading… hold the label steady and fill the frame with it';
        if (r.lot || r.expiry || r.expiry_as_printed) {
          seen.texts = [...seen.texts.slice(-2), r.text];
          if (r.note) seen.notes.add(r.note);
          if (r.expiry_as_printed) seen.printed = r.expiry_as_printed;
          if (r.expiry) seen.dayPrinted = r.day_was_printed;
          seen.confidence = r.confidence;
          seen.learned ||= r.learned;
        }
        lot ??= vote('lot', r.lot);
        expiry ??= vote('expiry', r.expiry);
        if (lot && expiry) return finish();
      } catch (e) {
        error = `The label reader could not start (${e.message}). It needs a connection the first time it is used.`;
        return stop();
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  function finish() {
    navigator.vibrate?.(60);
    stop();
    onresult({
      lot,
      expiry,
      expiry_as_printed: seen.printed,
      day_was_printed: seen.dayPrinted,
      note: [...seen.notes].join(' ') || null,
      confidence: seen.confidence,
      learned: seen.learned,
      text: seen.texts.join('\n'),
    });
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

<div class="scanner" role="dialog" aria-label="Read lot and expiry from the label">
  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else}
    <div class="frame" bind:this={frameEl}>
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline muted></video>
    </div>
    <div class="found" role="status">
      <span class={{ ok: lot }}>Lot: <strong>{lot ?? '…'}</strong></span>
      <span class={{ ok: expiry }}>Expiry: <strong>{expiry ?? '…'}</strong></span>
    </div>
    <p class="muted">{status}</p>
  {/if}
  <div class="row">
    {#if (lot || expiry) && !error}<button type="button" class="grow" onclick={finish}>Use what was read</button>{/if}
    {#if torchAvailable}<button type="button" class="secondary" onclick={toggleTorch}>{torchOn ? 'Light off' : 'Light on'}</button>{/if}
    <button type="button" class="secondary" onclick={() => { stop(); onclose(); }}>Cancel</button>
  </div>
</div>

<style>
  .scanner { display: grid; gap: 10px; }
  .frame { overflow: hidden; border-radius: 12px; background: #000; aspect-ratio: 16 / 9; border: 3px solid var(--accent); }
  video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .found { display: flex; gap: 16px; flex-wrap: wrap; font-size: 18px; }
  .found span { color: var(--muted); }
  .found span.ok { color: var(--accent); }
  p { margin: 0; }
</style>
