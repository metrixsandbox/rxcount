<script>
  // Camera barcode scanner. Decodes DataMatrix (DSCSA 2D codes), UPC-A/EAN-13 and GS1-128 with zxing-cpp
  // compiled to WebAssembly; the .wasm file ships with the app, so nothing loads from a CDN.
  import { onMount, onDestroy } from 'svelte';
  import { readBarcodes, prepareZXingModule } from 'zxing-wasm/reader';
  import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

  // continuous: keep the camera open after a read, for scanning one package after another.
  let { onresult, onclose, continuous = false } = $props();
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
  let torchOn = $state(false);
  let torchAvailable = $state(false);
  let stream;
  let timer;
  let busy = false;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  onMount(async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
      const track = stream.getVideoTracks()[0];
      torchAvailable = !!track.getCapabilities?.().torch;
      timer = setInterval(tick, 150);
    } catch (e) {
      error =
        e.name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow the camera for this site, or type or scan into the box instead.'
          : `The camera could not start (${e.name || e.message}).`;
    }
  });

  onDestroy(stop);

  function stop() {
    clearInterval(timer);
    stream?.getTracks().forEach((t) => t.stop());
  }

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
      error = `Barcode reader failed to load (${e.message}).`;
      stop();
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

<div class="scanner" role="dialog" aria-label="Scan a barcode">
  {#if error}
    <p class="error">{error}</p>
  {:else}
    <div class="frame">
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline muted></video>
      <div class={['guide', { flash }]} aria-hidden="true"></div>
    </div>
    <p class="hint">Hold the 2D code or the barcode inside the box. Small vial codes read best about 10 cm away.</p>
  {/if}
  <div class="actions">
    {#if torchAvailable}
      <button type="button" class="secondary" onclick={toggleTorch}>{torchOn ? 'Light off' : 'Light on'}</button>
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
  .guide.flash { border-color: #4cd964; border-width: 6px; }
  .hint { margin: 0; color: var(--muted); font-size: 14px; }
  .actions { display: flex; gap: 8px; justify-content: flex-end; }
  .error { color: var(--bad); margin: 0; }
</style>
