<script>
  // Camera barcode scanner. Decodes DataMatrix (DSCSA 2D codes), UPC-A/EAN-13 and GS1-128 with zxing-cpp
  // compiled to WebAssembly; the .wasm file ships with the app, so nothing loads from a CDN.
  import { onMount, onDestroy } from 'svelte';
  import { readBarcodes, prepareZXingModule } from 'zxing-wasm/reader';
  import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
  import { openCamera, cameraErrorMessage } from '../lib/image.js';

  // continuous: keep the camera open after a read, for scanning one package after another.
  // what, hint: what the camera is looking for, when it is not a package barcode.
  let { onresult, onclose, continuous = false, what = 'barcode', hint = '' } = $props();
  let flash = $state(false);
  let lastText = '';
  let lastSeen = 0;

  prepareZXingModule({
    overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
  });

  const OPTIONS = {
    formats: ['DataMatrix', 'UPCA', 'EAN13', 'Code128', 'DataBar', 'DataBarExpanded', 'QRCode'],
    tryHarder: true,
    maxNumberOfSymbols: 1,
    textMode: 'HRI', // GS1 codes come back as "(01)...(17)...(10)...", which marks where each field ends
  };

  let video = $state();
  let error = $state('');
  let canRetry = $state(false);
  let torchOn = $state(false);
  let torchAvailable = $state(false);
  let stream = null;
  let timer;
  let busy = false;
  let starting = false;
  let gone = false; // closed, finished or removed: nothing more may be opened or reported
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  async function start() {
    if (gone || stream || starting) return;
    starting = true;
    error = '';
    try {
      const s = await openCamera(1920, 1080);
      // The scanner may have been closed, or the app put in the background, while the phone was asking
      // for permission: the camera must not be left running behind the scenes.
      if (gone || document.hidden) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.srcObject = s;
      await video.play();
      torchAvailable = !!s.getVideoTracks()[0].getCapabilities?.().torch;
      clearInterval(timer);
      timer = setInterval(tick, 150);
    } catch (e) {
      if (gone || document.hidden) return;
      release();
      canRetry = e?.name !== 'NoCameraApi';
      error = cameraErrorMessage(e, 'You can still type the NDC or the drug name.');
    } finally {
      starting = false;
    }
  }

  /** Lets go of the camera (and its light); start() opens it again. */
  function release() {
    clearInterval(timer);
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    torchOn = false;
    torchAvailable = false;
  }

  function stop() {
    gone = true;
    release();
  }

  // A phone put in a pocket or switched to another app must not keep the camera and the light on.
  const visibility = () => (document.hidden ? release() : !error && start());

  onMount(() => {
    document.addEventListener('visibilitychange', visibility);
    start();
  });

  onDestroy(() => {
    document.removeEventListener('visibilitychange', visibility);
    stop();
  });

  async function tick() {
    if (busy || !video?.videoWidth) return;
    busy = true;
    try {
      // Decode the middle of the frame, where the guide box is: faster and fewer stray reads.
      const w = video.videoWidth, h = video.videoHeight;
      const side = Math.round(Math.min(w, h) * 0.8);
      canvas.width = side;
      canvas.height = side;
      ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, side, side);
      const results = await readBarcodes(ctx.getImageData(0, 0, side, side), OPTIONS);
      if (gone) return;
      const hit = results.find((r) => r.isValid && r.text);
      if (hit && continuous) {
        // The same code stays in view for many frames. It counts once, until it has been out of view for
        // a moment; a second identical package is added with the "+1" button instead.
        const now = Date.now();
        const repeat = hit.text === lastText && now - lastSeen < 2500;
        lastText = hit.text;
        lastSeen = now;
        if (!repeat) {
          navigator.vibrate?.(60);
          flash = true;
          setTimeout(() => (flash = false), 250);
          onresult(hit.text, hit.format);
        }
      } else if (hit) {
        navigator.vibrate?.(60);
        stop();
        onresult(hit.text, hit.format);
      }
    } catch (e) {
      canRetry = false;
      error = `The barcode reader could not load (${e.message}). Close the camera and type the NDC or the drug name instead.`;
      release();
    } finally {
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

<div class="scanner" role="group" aria-label="Barcode scanner">
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  <div class="frame" hidden={!!error}>
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} playsinline muted></video>
    <div class={['guide', { flash }]} aria-hidden="true"></div>
    <div class="banner">
      {#if what === 'barcode'}<svg viewBox="0 0 54 22" width="54" height="22" aria-hidden="true">
        <g fill="currentColor">
          <rect x="0" y="1" width="2" height="20" /><rect x="4" y="1" width="1" height="20" /><rect x="7" y="1" width="3" height="20" />
          <rect x="12" y="1" width="1" height="20" /><rect x="15" y="1" width="2" height="20" /><rect x="19" y="1" width="1" height="20" /><rect x="22" y="1" width="3" height="20" />
          <rect x="34" y="1" width="20" height="2" /><rect x="34" y="1" width="2" height="20" /><rect x="34" y="19" width="20" height="2" />
          <rect x="40" y="6" width="4" height="4" /><rect x="48" y="6" width="4" height="4" /><rect x="44" y="10" width="4" height="4" /><rect x="39" y="14" width="4" height="3" /><rect x="50" y="13" width="3" height="4" />
        </g>
      </svg>{/if}
      <span>Find the <strong>{what}</strong></span>
    </div>
  </div>
  {#if !error}
    <p class="hint">{hint || 'Put the barcode in the box: the striped one or the small square one, either works. Small vial codes read best about 10 cm away.'}</p>
  {/if}
  <div class="actions">
    {#if error && canRetry}
      <button type="button" class="secondary" onclick={start}>Try again</button>
    {/if}
    {#if torchAvailable}
      <button type="button" class="secondary" aria-pressed={torchOn} onclick={toggleTorch}>{torchOn ? 'Light off' : 'Light on'}</button>
    {/if}
    <button type="button" onclick={() => { stop(); onclose(); }}>{continuous ? 'Done scanning' : 'Close camera'}</button>
  </div>
</div>

<style>
  .scanner { display: grid; gap: 10px; }
  .frame { position: relative; overflow: hidden; border-radius: 12px; background: #000; aspect-ratio: 4 / 3; }
  video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .guide {
    position: absolute; inset: 0; margin: auto; width: min(60%, 60vh); aspect-ratio: 1;
    border: 3px solid rgba(255, 255, 255, 0.9); border-radius: 12px;
    box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.35);
  }
  .banner {
    position: absolute; top: 8px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 10px;
    padding: 6px 14px; border-radius: 999px; background: rgba(0, 0, 0, 0.72); color: #fff; font-size: 17px; white-space: nowrap;
  }
  .guide.flash { border-color: #4cd964; border-width: 6px; }
  .hint { margin: 0; color: var(--muted); font-size: 14px; }
  .frame[hidden] { display: none; }
  .actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
  .actions button { min-height: 48px; }
  .error { color: var(--bad); margin: 0; }
</style>
