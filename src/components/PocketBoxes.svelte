<script>
  // A photo of a shelf with the edges of its pockets drawn on it. Dragging on the photo draws a box:
  // ondrawn gets {x, y, w, h} as fractions of the picture. boxes[i] is numbered i + 1; `active` is the one
  // being drawn again, shown brighter.
  let { src, boxes = [], active = null, ondrawn, disabled = false } = $props();
  let el = $state();
  let drag = $state(null);
  let from = null;

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const at = (e) => {
    const r = el.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const between = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  const style = (b) => `left:${b.x * 100}%;top:${b.y * 100}%;width:${b.w * 100}%;height:${b.h * 100}%`;

  function down(e) {
    if (disabled) return;
    el.setPointerCapture?.(e.pointerId);
    from = at(e);
    drag = { ...from, w: 0, h: 0 };
  }
  function move(e) {
    if (from) drag = between(from, at(e));
  }
  function up() {
    // A tap, or a slip of the finger, is not a box.
    if (drag && drag.w >= 0.03 && drag.h >= 0.03) ondrawn(drag);
    from = drag = null;
  }
</script>

<div class={["wrap", { disabled }]} bind:this={el} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (from = drag = null)} role="application" aria-label="The photo. Drag a box round a pocket.">
  <img {src} alt="The shelf as photographed" draggable="false" />
  {#each boxes as b, i (i)}
    {#if b}<div class={["box", { on: i === active }]} style={style(b)}><span>{i + 1}</span></div>{/if}
  {/each}
  {#if drag}<div class="box new" style={style(drag)}></div>{/if}
</div>

<style>
  .wrap { position: relative; touch-action: none; user-select: none; -webkit-user-select: none; cursor: crosshair; border-radius: 10px; overflow: hidden; line-height: 0; }
  .wrap.disabled { cursor: default; touch-action: auto; }
  img { width: 100%; height: auto; display: block; pointer-events: none; }
  .box { position: absolute; border: 2px solid #ff00c8; box-sizing: border-box; pointer-events: none; }
  .box.on { border-width: 3px; background: rgba(255, 0, 200, 0.18); }
  .box.new { border-style: dashed; background: rgba(255, 0, 200, 0.12); }
  .box span { position: absolute; left: 0; top: 0; background: #ff00c8; color: #fff; font: 700 13px/1 sans-serif; padding: 3px 5px; }
</style>
