<script lang="ts">
  import { tick, untrack } from 'svelte'
  import PeriodInput from './PeriodInput.svelte'
  import RefField from './RefField.svelte'
  import type { Entry } from './logic.js'

  type Former = { with?: string; period?: string }
  let { value, entries, self, targets, placeholder = '', onchange, count = $bindable() }: { value: Former[]; entries: Entry[]; self: string; targets: readonly string[]; placeholder?: string; onchange: (list: Former[]) => void; count?: number } = $props()

  // The rows are kept here: a new row without a counterpart yet must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<Former[]>(value.map((r) => ({ ...r })))
  let box: HTMLElement | undefined
  /** A new row: the cursor goes to its counterpart. */
  export async function add() {
    rows.push({})
    await tick()
    const made = box?.querySelectorAll(':scope > .row')
    made?.[made.length - 1]?.querySelector('input')?.focus()
  }
  /** After the counterpart is chosen, the cursor goes to the period. */
  async function advance(i: number) {
    await tick()
    const inputs = [...(box?.querySelectorAll(':scope > .row')[i]?.querySelectorAll<HTMLInputElement>('input') ?? [])]
    inputs.find((f) => f.value === '')?.focus()
  }
  // How many rows there are: without any, the form shows the "+" beside the field above.
  $effect(() => { count = rows.length })
  const emit = () => onchange(rows.filter((r) => r.with).map((r) => ({ with: r.with, ...(r.period ? { period: r.period } : {}) })))

  // Changed from outside (the assistant filled it in): what the entry has is shown. Rows without a counterpart are not the entry's, they stay.
  const norm = (list: Former[]) => JSON.stringify(list.map((r) => [r.with ?? '', r.period ?? '']))
  $effect(() => {
    const list = value
    untrack(() => {
      if (norm(list) !== norm(rows.filter((r) => r.with))) rows = list.map((r) => ({ ...r }))
    })
  })
</script>

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    <div class="row">
      <RefField value={row.with ? [row.with] : []} {targets} max={1} {entries} exclude={[self]} {placeholder} onchange={(ids) => { if (ids[0]) row.with = ids[0]; else delete row.with; emit(); if (ids[0]) void advance(i) }} />
      <PeriodInput value={row.period} onchange={(period) => { if (period) row.period = period; else delete row.period; emit() }} />
      <button type="button" title="Entfernen" onclick={() => { rows.splice(i, 1); emit() }}>×</button>
      {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Frühere Einträge hinzufügen">+</button>{/if}
    </div>
  {/each}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .row { display: flex; gap: 6px; align-items: center; }
</style>
