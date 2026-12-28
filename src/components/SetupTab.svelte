<script>
  import { app, addSession, selectSession, closeSession, signIn, signOut, setCounterName } from '../lib/state.svelte.js';
  import { accuracy, trustedMasks, learnedOrder } from '../lib/labelprofile.js';

  const score = $derived(accuracy(app.profiles['g:all']?.outcomes));
  const makers = $derived(Object.entries(app.profiles).filter(([k]) => k.startsWith('l:')).map(([, p]) => p));
  const lots = $derived(makers.reduce((n, p) => n + Object.values(p.masks ?? {}).reduce((a, b) => a + b, 0), 0));

  const today = new Date().toLocaleDateString('en-CA');
  let sessionName = $state(`Count ${today}`);
  let email = $state('');
  let password = $state('');
  let authError = $state('');
  let busy = $state(false);

  async function login(e) {
    e.preventDefault();
    busy = true;
    authError = '';
    try {
      await signIn(email, password);
      password = '';
    } catch (err) {
      authError = err.message;
    } finally {
      busy = false;
    }
  }
  async function start(e) {
    e.preventDefault();
    if (!sessionName.trim()) return;
    // Starting a count also switches to it, so everything scanned afterwards lands in the new one.
    const open = app.sessions.find((s) => s.id === app.sessionId && !s.closed_at);
    if (open && !confirm(`Start “${sessionName.trim()}” and switch to it?\n\n“${open.name}” stays open. To go back to it, pick it under Current count.`)) return;
    await addSession(sessionName);
    sessionName = `Count ${today}`;
  }
  function leave() {
    if (app.pending && !confirm(`${app.pending} ${app.pending === 1 ? 'entry has' : 'entries have'} not been sent yet. They stay on this phone and are sent when you sign in again.\n\nSign out?`)) return;
    signOut();
  }
</script>

<div class="stack">
  <section class="card stack">
    <h2>Count</h2>
    {#if app.sessions.length}
      <label>Current count
        <select value={app.sessionId ?? ''} onchange={(e) => selectSession(e.currentTarget.value)}>
          {#each app.sessions as s (s.id)}
            <option value={s.id}>{s.name}{s.closed_at ? ' (closed)' : ''}</option>
          {/each}
        </select>
      </label>
      {#if app.sessionId && !app.sessions.find((s) => s.id === app.sessionId)?.closed_at}
        <button type="button" class="secondary" onclick={() => confirm('Close this count? It can still be viewed and exported.') && closeSession(app.sessionId)}>Close this count</button>
      {/if}
    {/if}
    <form class="row" onsubmit={start}>
      <input class="grow" type="text" bind:value={sessionName} aria-label="Name for a new count" autocomplete="off" enterkeyhint="done" />
      <button type="submit" disabled={!sessionName.trim()}>Start new</button>
    </form>
  </section>

  <section class="card stack">
    <h2>Who is counting</h2>
    <label>Your name or initials (saved with each entry)
      <input type="text" value={app.counterName} onchange={(e) => setCounterName(e.currentTarget.value)} autocomplete="name" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="done" />
    </label>
  </section>

  <section class="card stack">
    <h2>Shared database</h2>
    {#if !app.configured}
      <p class="muted">Not connected. Counts stay on this device and can be exported as CSV from Review. To share one database across phones, follow “Connect Supabase” in the README and rebuild.</p>
    {:else if app.user}
      <p>Signed in as <strong>{app.user.email}</strong></p>
      <button type="button" class="secondary" onclick={leave}>Sign out</button>
    {:else}
      <form class="stack" onsubmit={login}>
        <label>Email <input type="email" bind:value={email} autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required /></label>
        <label>Password <input type="password" bind:value={password} autocomplete="current-password" required /></label>
        {#if authError}<p class="error" role="alert">{authError}</p>{/if}
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    {/if}
  </section>

  <section class="card stack">
    <h2>What the label reader has learned</h2>
    {#if !makers.length}
      <p class="muted">Nothing yet. It learns lot formats from every 2D barcode you scan, and date styles and corrections from every label you read with the camera and save.</p>
    {:else}
      <p><strong class="num">{lots}</strong> confirmed lot{lots === 1 ? '' : 's'} from <strong class="num">{makers.length}</strong> manufacturer{makers.length === 1 ? '' : 's'}.
        Lot format known for {makers.filter((p) => trustedMasks(p).length).length}; date order settled for {makers.filter((p) => learnedOrder(p)).length}.</p>
      {#if score.total}
        <p><strong class="num">{score.total}</strong> label{score.total === 1 ? '' : 's'} read with the camera.
          Of the last {score.window}, <strong class="num">{score.recent}%</strong> needed no correction{score.first !== null ? ` (it was ${score.first}% for the first ${score.window})` : ''}.</p>
      {:else}
        <p class="muted">No labels read with the camera yet, so there is no score.</p>
      {/if}
    {/if}
  </section>

  <p class="muted small">A counting aid. Counts from photos are estimates until a person confirms them, and controlled-substance counts still need whatever your policy requires (double count, witness, perpetual log).</p>
</div>

<style>
  p { margin: 0; }
  .small { font-size: 13px; }
</style>
