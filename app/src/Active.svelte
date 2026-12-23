<script lang="ts">
  import { authorLabel } from '@editor/core'
  import type { SubmissionState } from './api.js'
  import type { Workspace } from './workspace.svelte.js'

  // The active submission: its name, how it stands and whose it is. Without one the base version is shown.
  let { ws }: { ws: Workspace } = $props()

  const STATE: Record<SubmissionState, string> = { draft: 'Entwurf', submitted: 'Eingereicht', merged: 'Übernommen', closed: 'Geschlossen' }
  const active = $derived(ws.active)
</script>

<span class="chip" class:main={!active && !ws.straight && !ws.planned} class:straight={ws.straight} class:done={active?.state === 'merged' || active?.state === 'closed'}>
  {#if active}
    <strong>{active.name}</strong>
    <span class="state">{STATE[active.state]}</span>
    <span class="owner">{authorLabel(active.author)}</span>
  {:else if ws.planned && ws.user}
    <strong>{ws.planned}</strong>
    <span class="state">{STATE.draft}</span>
    <span class="owner">{authorLabel(ws.user.login)}</span>
  {:else}
    <strong>Hauptfassung</strong>
    {#if ws.straight}<span class="state">direkt</span>{/if}
  {/if}
</span>

<style>
  .chip { display: inline-flex; align-items: center; gap: 8px; padding: 2px 10px; border: 1px solid var(--accent, #36c); border-radius: 12px; font-size: 0.8667rem; }
  .chip.main, .chip.done { border-color: var(--line); color: var(--muted); }
  .chip.straight { border-color: var(--direct); background: var(--direct-wash); }
  .state, .owner { color: var(--muted); }
  .chip.straight .state { color: var(--direct-ink); }
  .owner::before { content: '·'; margin-right: 8px; }
</style>
