<script>
  // Finds a bin by pointing the camera at it: the square code printed by the app, or the bin's own label,
  // read on the phone and matched against the bin list by item number, bin code or the name of what it holds.
  // With `adding` it reads a label that is not on the list yet into the fields of a new bin instead.
  import { onMount, onDestroy } from 'svelte';
  import { readBarcodes, prepareZXingModule } from 'zxing-wasm/reader';
  import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
  import { openCamera, cameraErrorMessage } from '../lib/image.js';
  import { readCanvas, ready, resetReader } from '../lib/reader.js';
  import { emptyProfile } from '../lib/labelprofile.js';
  import { parseBinLabel, matchBins, clearMatch, binFromLabel } from '../lib/bins.js';

  // bins: the ones to look among. onfound(bin); onclose(). adding: read a new bin's label; onread(fields).
  let { bins, onfound, onclose, adding = false, onread = null } = $props();

  prepareZXingModule({ overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });

  let video = $state();
  let error = $state('');
  let status = $state('Starting the camera…');
  let maybe = $state([]); // bins the label could belong to, when it is not clear which
  let draft = $state(null); // adding: what the label in the box says, as the fields of a new bin
  let frameEl = $state();
  // adding: only what is inside this box is read, so that the next bin's label does not get mixed in.
  const BOX = { x: 0.05, y: 0.22, w: 0.9, h: 0.56 };
  let torchOn = $state(false);
  let torchAvailable = $state(false);
  let stream = null;
  let gone = false;
  let reader = false; // the text reader is loaded
  let lastByName = null; // a bin found by name alone is taken when two readings in a row agree
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  onMount(start);
  onDestroy(stop);

  function stop() {
    gone = true;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  function found(bin) {
    if (gone) return;
    navigator.vibrate?.(60);
    stop();
    onfound(bin);
  }

  async function start() {
    try {
      const s = await openCamera(1920, 1080);
      if (gone) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.srcObject = s;
      await video.play();
      const track = s.getVideoTracks()[0];
      const caps = track.getCapabilities?.() ?? {};
      torchAvailable = !!caps.torch;
      if (caps.focusMode?.includes?.('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    } catch (e) {
      if (gone) return;
      error = cameraErrorMessage(e, 'You can still pick the bin from the list.');
      return;
    }
    status = 'Point at the label on the bin.';
    // The square code is read at once; reading words needs the text reader, which takes a moment to load.
    ready().then(() => (reader = true), () => (status = 'The text reader could not load, so only the printed square codes can be read. Or pick the bin from the list.'));
    loop();
  }

  /** The picture at up to `width` pixels across; with `box`, only that part of what is on the screen. */
  function grab(width, box = null) {
    const vw = video.videoWidth, vh = video.videoHeight;
    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (box) {
      // What is on the screen is the middle of the picture (object-fit: cover).
      const r = frameEl.getBoundingClientRect();
      const k = Math.max(r.width / vw, r.height / vh);
      const seenW = r.width / k, seenH = r.height / k;
      sx = (vw - seenW) / 2 + seenW * box.x;
      sy = (vh - seenH) / 2 + seenH * box.y;
      sw = seenW * box.w;
      sh = seenH * box.h;
    }
    const scale = Math.min(2, width / sw);
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function loop() {
    let failures = 0;
    while (!gone) {
      if (!video?.videoWidth || document.hidden) {
        await sleep(150);
        continue;
      }
      try {
        const c = grab(1280);
        const codes = await readBarcodes(ctx.getImageData(0, 0, c.width, c.height), { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4 });
        if (gone) return;
        const ids = codes.map((r) => r.isValid && parseBinLabel(r.text)).filter(Boolean);
        const byCode = bins.filter((b) => ids.includes(b.id));
        if (byCode.length === 1) return found(byCode[0]);
        if (ids.length && !byCode.length) status = 'That bin label is not on this list. It may have been taken off, or this phone has not synced yet.';
      } catch { /* the code reader is a convenience here: the words are still read */ }

      if (!reader) {
        await sleep(200);
        continue;
      }
      let text = '';
      try {
        text = (await readCanvas(grab(1600, adding ? BOX : null), emptyProfile(), { max: 40, live: true })).text ?? '';
        failures = 0;
      } catch {
        if (gone) return;
        await resetReader();
        if (++failures >= 3) return void (status = 'The text reader stopped working. Pick the bin from the list.');
        continue;
      }
      if (gone) return;
      const matches = matchBins(text, bins);
      if (adding) {
        // Nothing is taken without a tap: the person sees what was read and uses it, or holds the label better.
        const read = binFromLabel(text);
        if (read.code || read.name || read.item_no) draft = read;
        maybe = matches.filter((m) => m.score >= 1).slice(0, 2).map((m) => m.bin);
        status = maybe.length ? 'This label looks like a bin already on the list.' : draft ? 'Check what was read. Hold the label flat and closer if it is wrong.' : 'Put one bin’s label inside the box.';
        await sleep(60);
        continue;
      }
      const clear = clearMatch(matches);
      if (clear?.by === 'name') {
        if (lastByName === clear.bin.id) return found(clear.bin);
        lastByName = clear.bin.id;
      } else {
        lastByName = null;
        if (clear) return found(clear.bin);
      }
      // What it could be stays on the screen until a reading says otherwise, so that it can be tapped.
      if (matches.length) maybe = matches.slice(0, 4).map((m) => m.bin);
      status = matches.length > 1 && !clear ? 'More than one bin fits. Move closer to one label, or tap the bin.' : matches.length ? 'Hold steady…' : 'Point at the label on the bin: its number or its name. Move closer if nothing is found.';
      await sleep(60);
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

<div class="finder" role="group" aria-label="Find a bin with the camera">
  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else}
    <div class="frame" bind:this={frameEl}>
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline muted></video>
      {#if adding}<div class="aim" style="left:{BOX.x * 100}%; top:{BOX.y * 100}%; width:{BOX.w * 100}%; height:{BOX.h * 100}%" aria-hidden="true"></div>{/if}
      <div class="banner">{adding ? 'Read a' : 'Find the'} <strong>bin’s label</strong></div>
    </div>
    <p class="muted" role="status">{status}</p>
    {#if adding && draft}
      <div class="read">
        {#if draft.code}<div><span>Bin code</span><strong>{draft.code}</strong></div>{/if}
        {#if draft.name || !draft.code}<div><span>Contents</span><strong>{draft.name || '(not read)'}</strong></div>{/if}
        {#if draft.item_no || !draft.code}<div><span>Item number</span><strong>{draft.item_no || 'none'}</strong></div>{/if}
        {#if draft.par !== null || !draft.code}<div><span>PAR</span><strong>{draft.par ?? 'none'}{draft.par !== null && draft.unit ? ` ${draft.unit}` : ''}</strong></div>{/if}
      </div>
      <button type="button" onclick={() => { const d = $state.snapshot(draft); stop(); onread(d); }}>{draft.code && !draft.name ? `Use ${draft.code}, then add the medication` : 'Use this label'}</button>
    {/if}
    {#if maybe.length}
      <div class="stack maybe">
        {#each maybe as b (b.id)}
          <button type="button" class="secondary pick" onclick={() => found(b)}><span class="mono">{b.code}</span> {b.name}</button>
        {/each}
      </div>
    {/if}
  {/if}
  <div class="actions">
    {#if torchAvailable}<button type="button" class="secondary" aria-pressed={torchOn} onclick={toggleTorch}>{torchOn ? 'Light off' : 'Light on'}</button>{/if}
    <button type="button" onclick={() => { stop(); onclose(); }}>Close camera</button>
  </div>
</div>

<style>
  .finder { display: grid; gap: 10px; }
  .frame { position: relative; overflow: hidden; border-radius: 12px; background: #000; aspect-ratio: 4 / 3; }
  video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .aim {
    position: absolute; box-sizing: border-box; border: 2px solid rgba(255, 255, 255, 0.9); border-radius: 10px;
    box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.38); pointer-events: none;
  }
  .read { display: grid; gap: 4px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; }
  .read div { display: flex; gap: 10px; align-items: baseline; }
  .read span { flex: none; width: 6.5em; color: var(--muted); font-size: 13px; }
  .read strong { min-width: 0; overflow-wrap: anywhere; }
  .banner {
    position: absolute; top: 8px; left: 50%; transform: translateX(-50%); padding: 6px 14px; border-radius: 999px;
    background: rgba(0, 0, 0, 0.72); color: #fff; font-size: 17px; white-space: nowrap;
  }
  p { margin: 0; }
  .maybe { gap: 6px; }
  .pick { text-align: left; min-height: 48px; font-weight: 500; }
  .pick .mono { font-weight: 700; margin-right: 6px; }
  .actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
  .actions button { min-height: 48px; }
</style>
