<script lang="ts">
  // The narrow column at the right with the log; it can be opened and closed (closed, it is a thin strip that still says whether something is wrong).
  import type { Log } from './log.svelte.js'

  let { log, open = $bindable(true) }: { log: Log; open?: boolean } = $props()

  const time = (at: number) => new Date(at).toLocaleTimeString('de-DE')
  const worst = $derived(log.entries.some((e) => e.level === 'critical') ? 'critical' : log.entries.some((e) => e.level === 'warn') ? 'warn' : undefined)
  const shown = $derived([...log.entries].reverse())
</script>

{#if open}
  <section class="log" aria-label="Log">
    <header>
      <strong>Log</strong>
      <span class="actions">
        {#if log.entries.length > 0}<button type="button" onclick={() => log.clear()}>Leeren</button>{/if}
        <button type="button" title="Schließen" aria-label="Log schließen" onclick={() => (open = false)}>›</button>
      </span>
    </header>
    <ol>
      {#each shown as entry (entry.id)}
        <li class={entry.level}>
          <span class="meta"><span class="level">[{entry.level}]</span> <span class="muted">{time(entry.at)} · {entry.source}</span></span>
          <span class="text">{entry.text}</span>
        </li>
      {:else}
        <li class="empty muted">Noch nichts.</li>
      {/each}
    </ol>
  </section>
{:else}
  <button type="button" class="strip" title="Log öffnen" aria-label="Log öffnen" onclick={() => (open = true)}>
    <span class="word">Log</span>
    {#if worst}<span class="dot {worst}">●</span>{/if}
  </button>
{/if}

<style>
  .log { margin-left: 8px; background: var(--paper); border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; min-height: 0; min-width: 0; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 8px 10px; border-bottom: 1px solid var(--line); font-size: 0.8667rem; }
  .actions { display: flex; align-items: center; gap: 8px; }
  .actions button { color: var(--muted); font-size: 0.8rem; }
  .actions button:last-child { font-size: 1.1rem; line-height: 1; }
  .actions button:hover { color: var(--accent); }
  ol { list-style: none; margin: 0; padding: 4px 0; overflow: auto; flex: 1; min-height: 0; }
  li { display: flex; flex-direction: column; gap: 1px; padding: 5px 10px; font-size: 0.8rem; line-height: 1.35; border-bottom: 1px solid var(--wash); }
  li .meta { font-size: 0.7467rem; }
  li .text { overflow-wrap: anywhere; }
  li.empty { border: 0; }
  .level { font-family: ui-monospace, monospace; color: var(--muted); }
  li.warn .level { color: #a85408; }
  li.critical .level { color: var(--bad); }
  li.critical .text { color: var(--bad); }
  .strip { margin-left: 8px; width: 24px; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 0; border: 1px solid var(--line); border-radius: 8px; background: var(--paper); color: var(--muted); font-size: 0.8rem; }
  .strip:hover { color: var(--accent); }
  .word { writing-mode: vertical-rl; }
  .dot.warn { color: #d98a00; }
  .dot.critical { color: var(--bad); }
</style>
