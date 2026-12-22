<script lang="ts">
  import { periodText, sourcesIn, type SeenRelation } from '@editor/core'
  import { sourceText, titleOf, titleOfId, type Entry } from './logic.js'
  import Linked from './Linked.svelte'
  import type { Workspace } from './workspace.svelte.js'

  // What other entries say of the open one, as it reads here ("Sohn von Anna", "Einwohnerin: Anna"). It is written there: the name leads to it.
  let { ws, rows }: { ws: Workspace; rows: { from: Entry; relation?: SeenRelation }[] } = $props()

  // An entry known from the index only stands here by its name until it is read.
  $effect(() => {
    const missing = rows.filter((row) => row.from.unloaded).map((row) => row.from.path)
    if (missing.length > 0) void ws.ensure(missing)
  })
  const about = ({ from, relation }: { from: Entry; relation?: SeenRelation }): string => {
    const sources = sourcesIn(from.data)
    return [periodText(relation?.period), relation?.note, ...(relation?.sources ?? []).flatMap((key) => (sources[key] ? [sourceText(sources[key], (id) => titleOfId(id, ws.entries))] : []))].filter(Boolean).join(' · ')
  }
</script>

{#each rows as row, i (row.from.path + i)}
  <div class="seen">
    {#if row.relation}{row.relation.label}{row.relation.colon ? ':' : ''}{/if}
    <button type="button" class="ref" onclick={() => ws.select(row.from.path)}>{titleOf(row.from)}</button>
    {#if about(row)}<span class="muted small"><Linked text={about(row)} /></span>{/if}
  </div>
{/each}

<style>
  .seen { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0 0 6px; }
  .ref { display: inline-flex; border: 0; border-radius: 999px; padding: 2px 10px; font: inherit; font-size: 0.8667rem; color: inherit; background: var(--wash); cursor: pointer; text-align: left; }
</style>
