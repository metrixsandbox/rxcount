<script>
  // Reads the lot and expiry by pointing the camera at the label: no shutter. Each frame is read on the
  // phone, and a value is accepted once enough frames agree on it and nothing else is close behind,
  // which filters out one-off misreads.
  import { onMount, onDestroy, tick } from 'svelte';
  import { readCanvas, ready, resetReader, frameDifference, LOOKS, ENGINES } from '../lib/reader.js';
  import { newVotes, castVote, winner } from '../lib/lotexpiry.js';
  import { describeProfile, foldLookalikes } from '../lib/labelprofile.js';

  // cancelLabel: what the button that closes the camera without a reading says.
  let { profile, onresult, onclose, cancelLabel = 'Cancel' } = $props();
  let video = $state();
  let frameEl = $state();
  let error = $state('');
  let status = $state('Starting the camera…');
  let lot = $state(null);
  let expiry = $state(null);
  // Green highlights over the lot and the expiry in the picture. One follows its text from frame to
  // frame; when the value is accepted it lifts off the label and fades, showing what was taken.
  let marks = $state({ lot: null, expiry: null }); // {x, y, w, h, done, value}
  let torchOn = $state(false);
  let torchAvailable = $state(false);
  const learned = $derived(describeProfile(profile));
  let stream;
  let running = true;
  let closed = false; // cancelled or removed: a pending result must not be delivered
  const votes = { lot: newVotes(), expiry: newVotes() };
  // What came with each value that was read: the frame that agrees with the final answer supplies the
  // notes and the date as printed, not whichever frame happened to be last.
  const seen = { lot: new Map(), expiry: new Map(), pair: new Map(), texts: [], unread: null };
  const canvas = document.createElement('canvas');
  const small = document.createElement('canvas');
  small.width = 48;
  small.height = 27;
  const FLOAT_MS = matchMedia('(prefers-reduced-motion: reduce)').matches ? 150 : 750;
  const AIM = 'Put the printed LOT and EXP inside the box and hold steady.';
  // The aiming box, as fractions of the view. Reading only this part is about two and a half times quicker
  // than reading everything in view, and keeps the rest of the label (other dates, other codes) out of it.
  const BOX = { x: 0.06, y: 0.27, w: 0.88, h: 0.46 };
  const UNSURE = 0.67; // a frame the reader was unsure of counts for two thirds: three must agree, not two
  const MOVING = 10; // difference between two glances 70 ms apart that means the camera is still moving
  const sentencesOf = (note) => (note ? note.split(/(?<=[.!?])\s+(?=[A-Z“])/) : []);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sameValue = (field, a, b) => !!a && !!b && (field === 'lot' ? foldLookalikes(a) === foldLookalikes(b) : a === b);

  onMount(start);
  onDestroy(stop);
  onDestroy(() => (closed = true));

  function fail(message) {
    stop();
    error = message;
  }

  async function start() {
    error = '';
    running = true;
    status = 'Starting the camera…';
    ready().catch(() => {}); // start loading the reader while the camera opens
    await tick(); // the video element exists again after an error was cleared
    if (!navigator.mediaDevices?.getUserMedia) return fail('This browser cannot use the camera on this page. Type the lot and expiry instead.');
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if (closed || !video) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.srcObject = stream;
      await video.play();
      const track = stream.getVideoTracks()[0];
      const caps = track.getCapabilities?.() ?? {};
      torchAvailable = !!caps.torch;
      // Small print needs the camera to keep refocusing as the phone moves closer.
      if (caps.focusMode?.includes?.('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      track.addEventListener('ended', () => running && fail('The camera stopped. Try again, or type the lot and expiry.'));
      loop();
    } catch (e) {
      fail(
        e.name === 'NotAllowedError' || e.name === 'SecurityError'
          ? 'The camera is blocked for this site. Allow the camera in the browser’s site settings and try again, or type the lot and expiry.'
          : e.name === 'NotFoundError' || e.name === 'OverconstrainedError'
            ? 'No camera was found on this device. Type the lot and expiry instead.'
            : e.name === 'NotReadableError' || e.name === 'AbortError'
              ? 'The camera is being used by another app. Close that app and try again, or type the lot and expiry.'
              : 'The camera could not start. Try again, or type the lot and expiry.',
      );
    }
  }

  function stop() {
    running = false;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    torchOn = false;
  }

  /** The part of the video that is on screen: {sx, sy, sw, sh} in video pixels. */
  function visible() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const box = frameEl.getBoundingClientRect();
    const scale = Math.max(box.width / vw, box.height / vh); // object-fit: cover
    const sw = box.width / scale, sh = box.height / scale;
    return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh };
  }

  /**
   * The picture to read: all of what is on screen, about 1600 pixels wide, or only the band `roi`
   * ({x, y, w, h} as fractions of what is on screen) at the camera's full detail.
   */
  function grab(roi) {
    const v = visible();
    const r = roi ?? { x: 0, y: 0, w: 1, h: 1 };
    const cw = v.sw * r.w, ch = v.sh * r.h;
    const zoom = Math.min(2, (roi === BOX ? 1600 * BOX.w : roi ? 2000 : 1600) / cw);
    canvas.width = Math.round(cw * zoom);
    canvas.height = Math.round(ch * zoom);
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, v.sx + v.sw * r.x, v.sy + v.sh * r.y, cw, ch, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** A tiny grey copy of what is on screen, for telling whether the camera is moving. */
  function glance() {
    const v = visible();
    const ctx = small.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, v.sx, v.sy, v.sw, v.sh, 0, 0, small.width, small.height);
    const d = ctx.getImageData(0, 0, small.width, small.height).data;
    const grey = new Uint8Array(d.length / 4);
    for (let i = 0; i < grey.length; i++) grey[i] = d[i * 4 + 1];
    return grey;
  }

  /** Waits, briefly, for the camera to stop moving: a blurred frame costs a second or more to read for nothing. */
  async function steady() {
    let last = glance();
    for (let i = 0; i < 4 && running; i++) {
      await sleep(70);
      const now = glance();
      const moving = frameDifference(last, now) > MOVING;
      last = now;
      if (!moving) return;
    }
  }

  /**
   * Where to look next: once the values still wanted have been found in the picture, only the band of the
   * label around them is read, which is several times quicker than reading everything in view.
   */
  function bandAround(boxes) {
    if (!boxes.length || boxes.some((b) => !b)) return null;
    const top = Math.min(...boxes.map((b) => b.y)), bottom = Math.max(...boxes.map((b) => b.y + b.h));
    const pad = Math.max(0.06, 2.2 * Math.max(...boxes.map((b) => b.h))); // room for "LOT" / "EXP" printed above the value
    const y = Math.max(0, top - pad), y1 = Math.min(1, bottom + pad * 0.7);
    return y1 - y > 0.6 ? null : { x: 0, y, w: 1, h: y1 - y };
  }

  function withTimeout(promise, ms) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('timed out')), ms)))]).finally(() => clearTimeout(timer));
  }

  async function loop() {
    status = 'Getting the reader ready…';
    try {
      await ready();
    } catch {
      if (!running) return;
      return fail('The label reader could not load. It needs an internet connection the first time it is used. Try again, or type the lot and expiry.');
    }
    if (!running) return;
    status = AIM;
    const began = performance.now();
    let failures = 0;
    let roi = BOX; // what is read: the aiming box, a band around what was found, or null for everything in view
    let empties = 0; // reads in a row that found nothing
    let bandMisses = 0;
    // One way of looking per frame, so an empty frame costs one read, not three. The way that last found
    // something is kept; when a frame shows nothing, the next frame tries the next way (turned, then thorough).
    let look = 0;
    let hit = false; // whether `look` has found something
    // Two frames are read side by side where the phone has two engines. Until something is found the two
    // lanes look in different ways; after that both use the way that worked.
    const lane = async (n) => {
    if (n) await sleep(200);
    while (running) {
      if (!video?.videoWidth || document.hidden) {
        await sleep(150);
        continue;
      }
      await steady();
      if (!running) return;
      let r;
      const read = roi;
      const mine = hit ? look : (look + n) % LOOKS.length;
      try {
        r = await withTimeout(readCanvas(grab(read), profile, { looks: [LOOKS[mine]], max: 30, live: true }), 20000);
        failures = 0;
      } catch {
        if (!running) return;
        await resetReader();
        if (++failures >= 3) return fail('The label reader stopped working. Try again, or type the lot and expiry.');
        continue;
      }
      if (!running) return;
      // A way of looking is kept while it finds something still wanted.
      if ((!lot && r.lot) || (!expiry && (r.expiry || r.expiry_as_printed))) (look = mine), (hit = true);
      else if ((!read || read === BOX) && (!hit || mine === look)) (hit = false), (look = (look + 1) % LOOKS.length);
      empties = r.lot || r.expiry || r.expiry_as_printed ? 0 : empties + 1;

      // Boxes come back as fractions of the picture that was read; the highlights need fractions of the view.
      const inView = (b) => (b && read ? { x: read.x + b.x * read.w, y: read.y + b.y * read.h, w: b.w * read.w, h: b.h * read.h } : b);
      const where = { lot: inView(r.where?.lot), expiry: inView(r.where?.expiry) };

      if (r.lot || r.expiry || r.expiry_as_printed) seen.texts = [...seen.texts.slice(-2), r.text];
      const about = { note: r.note, learned: r.learned, confidence: r.confidence, printed: r.expiry_as_printed, dayPrinted: r.day_was_printed };
      if (r.lot) seen.lot.set(r.lot, about);
      if (r.expiry) seen.expiry.set(r.expiry, about);
      if (r.lot && r.expiry) seen.pair.set(`${r.lot}|${r.expiry}`, about);
      seen.unread = !r.expiry && r.expiry_as_printed ? about : r.expiry ? null : seen.unread;

      castVote(votes.lot, r.lot, { weight: r.sure?.lot ? 1 : UNSURE, key: r.lot && foldLookalikes(r.lot) });
      castVote(votes.expiry, r.expiry, { weight: r.sure?.expiry ? 1 : UNSURE });
      lot ??= winner(votes.lot);
      expiry ??= winner(votes.expiry);

      for (const field of ['lot', 'expiry']) {
        if (marks[field]?.done) continue; // already lifting off
        const accepted = field === 'lot' ? lot : expiry;
        const here = sameValue(field, r[field], accepted) || !accepted ? where[field] : null; // not where a misread was
        if (accepted) marks[field] = here || marks[field] ? { ...(here ?? marks[field]), done: true, value: accepted } : null;
        else marks[field] = here ? { ...here, done: false, value: '' } : null;
      }
      if (lot && expiry) {
        running = false;
        status = 'Got both.';
        return setTimeout(finish, FLOAT_MS); // let the highlights lift off before closing
      }

      // Next, read only around what is still wanted, if this frame showed where it is.
      const wanted = [!lot && where.lot, !expiry && where.expiry].filter((b) => b !== false);
      const next = bandMisses < 2 ? bandAround(wanted) : null;
      if (read && read !== BOX && !next) bandMisses++;
      // Mostly the box; now and then everything in view, in case the label is not in the box.
      roi = next ?? (empties % 5 === 4 ? null : BOX);

      const waited = (performance.now() - began) / 1000;
      const trouble = !expiry && sentencesOf(seen.unread?.note).filter((n) => !n.startsWith('Check look-alike') && !n.startsWith('Check the lot')).join(' ');
      if (trouble) status = trouble;
      else if (!lot && !expiry) status = waited > 8 ? 'Nothing read yet. Move closer so the lot and expiry fill the box and are sharp, try the light, or type them in.' : AIM;
      else status = waited > 12 ? `Still looking for the ${lot ? 'expiry' : 'lot'}. If it will not read, tap “Use what was read” and type it.` : `Got the ${lot ? 'lot' : 'expiry'}. Keep holding steady for the ${lot ? 'expiry' : 'lot'}.`;
      await sleep(30);
    }
    };
    await Promise.all(Array.from({ length: ENGINES }, (_, n) => lane(n)));
  }

  function finish() {
    if (closed) return;
    closed = true;
    navigator.vibrate?.(60);
    stop();
    const forLot = seen.lot.get(lot) ?? [...seen.lot].find(([v]) => sameValue('lot', v, lot))?.[1];
    const forExpiry = seen.expiry.get(expiry);
    const both = seen.pair.get(`${lot}|${expiry}`);
    const notes = both ? [both.note] : [forLot?.note, forExpiry?.note ?? seen.unread?.note];
    const sentences = [...new Set(notes.flatMap(sentencesOf))];
    const order = ['low', 'medium', 'high'];
    const parts = [forLot, forExpiry].filter(Boolean);
    onresult({
      lot,
      expiry,
      expiry_as_printed: forExpiry?.printed ?? seen.unread?.printed ?? null,
      day_was_printed: forExpiry?.dayPrinted ?? false,
      note: sentences.join(' ') || null,
      confidence: parts.length ? order[Math.min(...parts.map((p) => order.indexOf(p.confidence)))] : 'low',
      learned: parts.some((p) => p.learned),
      text: seen.texts.join('\n'),
    });
  }

  async function retry() {
    stop();
    await resetReader();
    start();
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
    {#if lot || expiry}
      <div class="found">
        <span class={{ ok: lot }}>Lot: <strong>{lot ?? '…'}</strong></span>
        <span class={{ ok: expiry }}>Expiry: <strong>{expiry ?? '…'}</strong></span>
      </div>
    {/if}
  {:else}
    <div class="frame" bind:this={frameEl}>
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline muted></video>
      <div class="aim" style="left:{BOX.x * 100}%; top:{BOX.y * 100}%; width:{BOX.w * 100}%; height:{BOX.h * 100}%" aria-hidden="true"></div>
      <div class="banner">Find the printed <strong>LOT</strong> and <strong>EXP</strong></div>
      {#each ['lot', 'expiry'] as field (field)}
        {#if marks[field]}
          <div
            class={['mark', { done: marks[field].done }]}
            style="left:{marks[field].x * 100}%; top:{marks[field].y * 100}%; width:{marks[field].w * 100}%; height:{marks[field].h * 100}%"
            aria-hidden="true"
          >
            {#if marks[field].done}<span>{field === 'lot' ? 'Lot' : 'Exp'} {marks[field].value} ✓</span>{/if}
          </div>
        {/if}
      {/each}
    </div>
    <div class="found" role="status">
      <span class={{ ok: lot }}>Lot: <strong>{lot ?? '…'}</strong></span>
      <span class={{ ok: expiry }}>Expiry: <strong>{expiry ?? '…'}</strong></span>
    </div>
    <p class="muted">{status}</p>
    {#if learned}<p class="muted learned">{learned}</p>{/if}
  {/if}
  <div class="row">
    {#if lot || expiry}<button type="button" class="grow" onclick={finish}>Use what was read</button>{/if}
    {#if error}<button type="button" class={{ grow: !(lot || expiry), secondary: !!(lot || expiry) }} onclick={retry}>Try again</button>{/if}
    {#if torchAvailable}<button type="button" class="secondary" onclick={toggleTorch}>{torchOn ? 'Light off' : 'Light on'}</button>{/if}
    <button type="button" class="secondary" onclick={() => { closed = true; stop(); onclose(); }}>{cancelLabel}</button>
  </div>
</div>

<style>
  .scanner { display: grid; gap: 10px; }
  .frame { position: relative; overflow: hidden; border-radius: 12px; background: #000; aspect-ratio: 16 / 9; border: 3px solid var(--accent); }
  .aim {
    position: absolute; box-sizing: border-box; border: 2px solid rgba(255, 255, 255, 0.9); border-radius: 10px;
    box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.38); pointer-events: none;
  }
  .banner {
    position: absolute; top: 6px; left: 50%; transform: translateX(-50%); padding: 4px 14px; border-radius: 999px;
    background: rgba(0, 0, 0, 0.72); color: #fff; font-size: 16px; white-space: nowrap; pointer-events: none;
  }
  .mark {
    position: absolute; box-sizing: content-box; padding: 4px 6px; margin: -4px -6px; border-radius: 6px;
    background: rgba(52, 199, 89, 0.38); border: 2px solid #34c759; pointer-events: none;
    transition: left 0.18s, top 0.18s, width 0.18s, height 0.18s;
  }
  .mark span {
    position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); white-space: nowrap;
    background: #34c759; color: #04210d; font-weight: 700; font-size: 15px; padding: 3px 10px; border-radius: 999px;
  }
  .mark.done { animation: lift 0.75s ease-in forwards; background: rgba(52, 199, 89, 0.6); }
  @keyframes lift {
    0% { transform: translateY(0) scale(1); opacity: 1; }
    25% { transform: translateY(-6px) scale(1.12); opacity: 1; }
    100% { transform: translateY(-110px) scale(1.05); opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .mark { transition: none; }
    .mark.done { animation: none; opacity: 0.9; }
  }
  video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .found { display: flex; gap: 16px; flex-wrap: wrap; font-size: 18px; }
  .found span { color: var(--muted); }
  .found span.ok { color: var(--accent); }
  p { margin: 0; }
  .learned { font-size: 13px; }
</style>
