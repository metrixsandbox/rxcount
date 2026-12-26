<script>
  import { app, addSession, selectSession, closeSession, signIn, signOut, setCounterName } from '../lib/state.svelte.js';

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
    await addSession(sessionName);
    sessionName = `Count ${today}`;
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
      <input class="grow" type="text" bind:value={sessionName} aria-label="Name for a new count" />
      <button type="submit" disabled={!sessionName.trim()}>Start new</button>
    </form>
  </section>

  <section class="card stack">
    <h2>Who is counting</h2>
    <label>Your name or initials (saved with each entry)
      <input type="text" value={app.counterName} onchange={(e) => setCounterName(e.currentTarget.value)} autocomplete="name" />
    </label>
  </section>

  <section class="card stack">
    <h2>Shared database</h2>
    {#if !app.configured}
      <p class="muted">Not connected. Counts stay on this device and can be exported as CSV from Review. To share one database across phones, follow “Connect Supabase” in the README and rebuild.</p>
    {:else if app.user}
      <p>Signed in as <strong>{app.user.email}</strong></p>
      <button type="button" class="secondary" onclick={signOut}>Sign out</button>
    {:else}
      <form class="stack" onsubmit={login}>
        <label>Email <input type="email" bind:value={email} autocomplete="username" required /></label>
        <label>Password <input type="password" bind:value={password} autocomplete="current-password" required /></label>
        {#if authError}<p class="error" role="alert">{authError}</p>{/if}
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    {/if}
  </section>

  <p class="muted small">A counting aid. Counts from photos are estimates until a person confirms them, and controlled-substance counts still need whatever your policy requires (double count, witness, perpetual log).</p>
</div>

<style>
  p { margin: 0; }
  .small { font-size: 13px; }
</style>
