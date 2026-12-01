<script lang="ts">
  import type { Workspace } from './workspace.svelte.js'

  let { ws }: { ws: Workspace } = $props()
  let open = $state(false)

  const list = $derived(ws.busy.list)
  const first = $derived(list[0])
  const text = (a: { label: string; done?: number; total?: number }) => `${a.label}${a.total ? ` · ${a.done ?? 0} / ${a.total}` : ' ...'}`
  $effect(() => {
    if (list.length === 0) open = false
  })
</script>

{#if first}
  <div class="activity">
    <button type="button" class="summary" onclick={() => (open = !open)} aria-expanded={open} aria-label="Laufende Vorgänge">
      <span class="spin" role="status"></span>
      <span class="line">{text(first)}</span>
    </button>
    {#if open}
      <div class="list" role="list">
        {#each list as a (a.id)}
          <div class="item" role="listitem">
            <span>{text(a)}</span>
            {#if a.detail}<span class="muted small detail">{a.detail}</span>{/if}
            {#if a.cancel}<button type="button" class="link" onclick={a.cancel}>Abbrechen</button>{/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .activity { position: relative; }
  .summary { display: inline-flex; align-items: center; gap: 8px; border: 0; background: none; padding: 2px 6px; color: var(--muted); font-size: 0.9333rem; }
  .line { max-width: 28rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .spin { flex: none; width: 12px; height: 12px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  .list { position: absolute; z-index: 30; top: 100%; left: 0; min-width: 22rem; margin-top: 4px; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; background: var(--bg, white); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 4px 14px rgb(0 0 0 / 0.1); }
  .item { display: flex; flex-direction: column; gap: 2px; }
  .detail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
