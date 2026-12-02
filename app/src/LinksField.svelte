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
      <textarea class="wrap" rows="1" placeholder="https://..." bind:value={row.url} onkeydown={noNewline} oninput={emit}></textarea>
      <button type="button" title="Entfernen" onclick={() => { rows.splice(i, 1); emit() }}>×</button>
    </div>
  {/each}
  <button type="button" onclick={add} title="Hinzufügen" aria-label="Link hinzufügen">+</button>
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .row { display: grid; grid-template-columns: 1fr 2fr auto; gap: 6px; width: 100%; align-items: start; }
</style>
