<script lang="ts">
  import { noNewline } from './text.js'
  import { tick, untrack } from 'svelte'
  import PeriodInput from './PeriodInput.svelte'

  type OtherName = { name: string; period?: string }
  // `count`: how many rows there are (with the new one being filled in): without any, the form shows the "+" beside the name.
  let { value, onchange, count = $bindable() }: { value: OtherName[]; onchange: (names: OtherName[]) => void; count?: number } = $props()

  // The rows are kept here: a new row without a name yet must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<OtherName[]>(value.map((n) => ({ ...n })))
  let box: HTMLElement | undefined
  /** A new row: the cursor goes to its name. */
  export async function add() {
    rows.push({ name: '' })
    await tick()
    const made = box?.querySelectorAll(':scope > .row')
    made?.[made.length - 1]?.querySelector<HTMLElement>('textarea, input')?.focus()
  }
  $effect(() => { count = rows.length })
  const emit = () => onchange(rows.map((r) => ({ ...r })))

  // Changed from outside (the assistant filled it in): what the entry has is shown. Rows without a name are not the entry's, they stay.
  const norm = (names: OtherName[]) => JSON.stringify(names.map((n) => [n.name.trim(), n.period ?? '']))
  $effect(() => {
    const names = value
    untrack(() => {
      const complete = rows.filter((r) => r.name.trim())
      if (norm(names) !== norm(complete)) rows = names.map((n) => ({ ...n }))
    })
  })
</script>

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    <div class="row">
      <textarea class="wrap" rows="1" placeholder="Name" aria-label="Name" bind:value={row.name} onkeydown={noNewline} oninput={emit}></textarea>
      <PeriodInput value={row.period} onchange={(period) => { if (period) row.period = period; else delete row.period; emit() }} />
      <button type="button" title="Entfernen" onclick={() => { rows.splice(i, 1); emit() }}>×</button>
      {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Weiteren Namen hinzufügen">+</button>{/if}
    </div>
  {/each}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .row { display: flex; gap: 6px; align-items: flex-start; }
  .row > textarea { width: 16rem; }
</style>
