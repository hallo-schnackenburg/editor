<script lang="ts">
  import type { Workspace } from './workspace.svelte.js'
  import type { Activity } from './activity.svelte.js'

  let { ws }: { ws: Workspace } = $props()
  let open = $state(false)

  // The clock the header goes by: a work shows once it has run long enough (`visible`), so the time is looked at while something runs.
  let now = $state(Date.now())
  $effect(() => {
    if (ws.busy.list.length === 0) return
    now = Date.now()
    const tick = setInterval(() => (now = Date.now()), 250)
    return () => clearInterval(tick)
  })

  const list = $derived(ws.busy.visible(now))
  const failed = $derived(list.filter((a) => a.error !== undefined))
  const running = $derived(list.filter((a) => a.error === undefined))
  const first = $derived(failed[0] ?? running[0])
  const step = (a: Activity) => (a.steps && a.step !== undefined ? a.steps[a.step] : undefined)
  // The header says only the step a work is at (the thing itself shows which one it is); the whole of it is in the list.
  const name = (a: Activity) => (a.error === undefined ? step(a) : undefined) ?? a.label
  // What follows the name is not cut off, the name gives way.
  const progress = (a: Activity) => (a.error !== undefined ? ' · fehlgeschlagen' : a.total ? ` · ${a.done ?? 0} von ${a.total}` : '')
  $effect(() => {
    if (list.length === 0) open = false
  })
  // A failure is shown open: it is what the person has to read.
  let seen = new Set<number>()
  $effect(() => {
    const fresh = failed.filter((a) => !seen.has(a.id))
    if (fresh.length === 0) return
    for (const a of fresh) seen.add(a.id)
    open = true
  })
</script>

<!-- Always there: it takes the free room of the header, so that nothing moves when a work shows. -->
<div class="activity">
  {#if first}
    <button type="button" class="summary" class:bad={first.error !== undefined} onclick={() => (open = !open)} aria-expanded={open} aria-label="Laufende Vorgänge" title={first.label}>
      {#if first.error === undefined}<span class="spin" role="status"></span>{:else}<span class="mark" aria-hidden="true">!</span>{/if}
      <span class="line">{name(first)}</span><span class="state">{progress(first)}</span>
      {#if list.length > 1}<span class="more">+{list.length - 1}</span>{/if}
    </button>
    {#if open}
      <div class="list" role="list">
        {#each [...failed, ...running] as a (a.id)}
          <div class="item" class:bad={a.error !== undefined} role="listitem">
            <span class="label">{a.label}{a.total ? ` · ${a.done ?? 0} von ${a.total}` : ''}</span>
            {#if a.total}<progress class="bar" max={a.total} value={a.done ?? 0}></progress>{/if}
            {#if a.steps && a.error === undefined}
              <ol class="steps">
                {#each a.steps as name, i (name)}
                  <li class:done={i < (a.step ?? 0)} class:now={i === a.step}>{name}</li>
                {/each}
              </ol>
            {/if}
            {#if a.detail && a.error === undefined}<span class="muted small detail">{a.detail}</span>{/if}
            {#if a.error !== undefined}<span class="error">{a.error}</span>{/if}
            <span class="buttons">
              {#if a.error !== undefined && a.retry}<button type="button" class="link" onclick={() => ws.busy.again(a.id)}>Nochmal</button>{/if}
              {#if a.error !== undefined}<button type="button" class="link" onclick={() => ws.busy.dismiss(a.id)}>Schließen</button>{/if}
              {#if a.cancel && a.error === undefined}<button type="button" class="link" onclick={a.cancel}>Abbrechen</button>{/if}
            </span>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .activity { position: relative; flex: 1 1 0; min-width: 28px; display: flex; justify-content: flex-end; }
  .summary { display: flex; align-items: center; min-width: 0; border: 0; background: none; padding: 2px 6px; color: var(--muted); font-size: 0.9333rem; }
  .summary.bad { color: var(--bad); }
  .line { flex: 0 1000 auto; margin-left: 8px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
  .more { margin-left: 8px; font-size: 0.8rem; }
  .spin { flex: none; width: 12px; height: 12px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  .mark { flex: none; display: grid; place-items: center; width: 14px; height: 14px; border-radius: 50%; background: var(--bad); color: #fff; font-size: 0.7rem; font-weight: 700; }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  .list { position: absolute; z-index: 30; top: 100%; right: 0; width: 22rem; max-width: calc(100vw - 32px); margin-top: 4px; padding: 10px 12px; display: flex; flex-direction: column; gap: 12px; background: var(--paper); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 4px 14px rgb(0 0 0 / 0.1); }
  @media (max-width: 700px) { .activity { position: static; } .list { right: 16px; } }
  .item { display: flex; flex-direction: column; gap: 4px; }
  .item + .item { border-top: 1px solid var(--line); padding-top: 12px; }
  .item.bad .label { color: var(--bad); }
  .label { overflow-wrap: anywhere; }
  .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: 0.8667rem; color: var(--muted); }
  .steps li::before { content: ''; display: inline-block; width: 1.1em; }
  .steps li.done::before { content: '✓'; color: var(--ok); }
  .steps li.now { color: var(--ink); }
  .steps li.now::before { content: '…'; }
  .detail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.8667rem; }
  .error { color: var(--bad); font-size: 0.8667rem; overflow-wrap: anywhere; }
  .buttons { display: flex; gap: 14px; }
  .buttons:empty { display: none; }
</style>
