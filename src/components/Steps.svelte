<script>
  // The three steps of counting one package, with the one in hand marked: barcode, lot and expiry, save.
  // at: 1, 2 or 3. Steps before it show as done.
  let { at = 1 } = $props();
  const STEPS = ['Barcode', 'Lot and expiry', 'Save'];
</script>

<ol aria-label="Steps">
  {#each STEPS as name, i (name)}
    <li class={{ on: at === i + 1, done: at > i + 1 }} aria-current={at === i + 1 ? 'step' : undefined}>
      <span class="n" aria-hidden="true">{at > i + 1 ? '✓' : i + 1}</span>{name}
    </li>
  {/each}
</ol>

<style>
  ol { list-style: none; margin: 0; padding: 0; display: flex; gap: 6px; }
  li {
    flex: 1 1 auto; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 4px;
    border-radius: 999px; font-size: 13px; font-weight: 600; color: var(--muted); background: var(--raised); white-space: nowrap;
  }
  .n {
    display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; font-size: 12px;
    background: var(--line); color: var(--ink); flex: none;
  }
  li.on { background: var(--accent); color: #fff; }
  li.on .n { background: #fff; color: var(--accent); }
  li.done { color: var(--accent); background: var(--accent-soft); }
  li.done .n { background: var(--accent); color: #fff; }
  @media (prefers-color-scheme: dark) {
    li.on, li.done .n { color: #06231d; }
    li.on .n { background: #06231d; color: var(--accent); }
  }
</style>
