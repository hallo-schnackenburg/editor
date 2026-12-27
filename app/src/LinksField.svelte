<script lang="ts">
  import { noNewline } from './text.js'
  import { tick, untrack } from 'svelte'

  type Link = { label: string; url: string }
  let { value, onchange }: { value: Link[]; onchange: (links: Link[]) => void } = $props()

  // The rows are kept here: a new empty row (or one with only a label so far) must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<Link[]>(value.map((l) => ({ ...l })))
  let box: HTMLElement | undefined
  /** A new row: the cursor goes to its first field. */
  async function add() {
    rows.push({ label: '', url: '' })
    await tick()
    const made = box?.querySelectorAll(':scope > .row')
    made?.[made.length - 1]?.querySelector<HTMLElement>('textarea, input')?.focus()
  }
  const emit = () => onchange(rows.map((r) => ({ ...r })))

  // Changed from outside (the assistant filled it in): what the entry has is shown. Rows that are not complete yet are not the entry's, they stay.
  const norm = (links: Link[]) => JSON.stringify(links.map((l) => [l.label.trim(), l.url.trim()]))
  $effect(() => {
    const links = value
    untrack(() => {
      const complete = rows.filter((r) => r.label.trim() && r.url.trim())
      if (norm(links) !== norm(complete)) rows = links.map((l) => ({ ...l }))
    })
  })
</script>

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    <div class="row">
      <textarea class="wrap" rows="1" placeholder="Bezeichnung" bind:value={row.label} onkeydown={noNewline} oninput={emit}></textarea>
      <!-- The address and the buttons stay together when the row wraps: the "+" never stands alone. -->
      <span class="end">
      <textarea class="wrap" rows="1" placeholder="https://..." bind:value={row.url} onkeydown={noNewline} oninput={emit}></textarea>
      <button type="button" class="remove" title="Entfernen" aria-label="Link entfernen" onclick={() => { rows.splice(i, 1); emit() }}>×</button>
      <!-- The "+" ends the last row; the rows above keep its room, so that their fields are as wide. -->
      <button type="button" class:keep={i !== rows.length - 1} onclick={add} title="Hinzufügen" aria-label="Link hinzufügen" aria-hidden={i !== rows.length - 1} tabindex={i !== rows.length - 1 ? -1 : undefined}>+</button>
      </span>
    </div>
  {/each}
  {#if rows.length === 0}<button type="button" onclick={add} title="Hinzufügen" aria-label="Link hinzufügen">+</button>{/if}
</div>

<style>
  .keep { visibility: hidden; }
  .remove { border: 0; background: none; font-size: 1.2rem; line-height: 1; padding: 2px 6px; min-height: 2.25rem; color: var(--muted); }
  .rows { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .row { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; align-items: start; }
  .row > textarea { flex: 1 1 8rem; min-width: 0; }
  .end { flex: 2 1 16rem; display: flex; gap: 6px; align-items: start; min-width: 0; }
  .end > textarea { flex: 1; min-width: 0; }
</style>
