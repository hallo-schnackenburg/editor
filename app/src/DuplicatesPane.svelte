<script lang="ts">
  import { MODEL } from '@editor/core'
  import { idOf, titleOf } from './logic.js'
  import type { Workspace } from './workspace.svelte.js'

  let { ws, onopen }: { ws: Workspace; onopen: (path: string) => void } = $props()

  const groups = $derived(ws.duplicateGroups)
  /** What tells the group apart from others of the same name: the type, and for a place the one above it. */
  function sub(group: typeof groups[number]): string {
    const first = group[0]
    const type = String(first.data?.type ?? '').split(':')[0]
    const label = (MODEL.types as Record<string, { label: string }>)[type]?.label ?? type
    const above = first.data?.parent ? ws.entries.find((e) => idOf(e) === first.data!.parent) : undefined
    return above ? `${label} · ${titleOf(above)}` : label
  }
</script>

<aside>
  <ul>
    {#each groups as group (group[0].path)}
      <li>
        <button class="card" onclick={() => onopen(group[0].path)}>
          <span class="name">{titleOf(group[0])}</span>
          <span class="meta muted">{sub(group)}</span>
        </button>
        <span class="count">{group.length}×</span>
        <div class="actions">
          <button class="primary" disabled={!ws.editable} onclick={() => void ws.mergeInto(group[0].path, group.slice(1).map((e) => e.path))}>Zusammenführen</button>
        </div>
      </li>
    {/each}
  </ul>
</aside>

<style>
  aside { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; min-height: 0; flex: 1; }
  ul { list-style: none; margin: 0; padding: 6px; overflow: auto; display: grid; gap: 6px; align-content: start; }
  li { position: relative; border: 1px solid var(--line); border-radius: 6px; }
  .card { display: grid; gap: 2px; width: 100%; text-align: left; border: 0; padding: 7px 8px; border-radius: 6px 6px 0 0; background: none; }
  :global(html:not(.keys)) .card:hover { background: var(--wash); }
  .card:focus, .card:focus-visible { outline: none; box-shadow: none; }
  .name { font-weight: 600; overflow-wrap: anywhere; padding-right: 3rem; }
  .meta { font-size: 0.8667rem; }
  .count { position: absolute; top: 7px; right: 8px; padding: 0 8px; line-height: 1.5; font-size: 0.8rem; border-radius: 999px; background: var(--wash); color: var(--muted); }
  .actions { display: flex; gap: 8px; padding: 8px; border-top: 1px solid var(--line); }
</style>
