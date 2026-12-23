<script lang="ts">
  import { cleanStatement, type Source, type Sources, type Statement } from '@editor/core'
  import { tick, untrack } from 'svelte'
  import type { Entry } from './logic.js'
  import { noNewline } from './text.js'
  import PeriodInput from './PeriodInput.svelte'
  import Extra, { ONE_LINE } from './Extra.svelte'
  import SuggestField from './SuggestField.svelte'

  // What is known of an entry and has no field of its own: what it is about (texts used so far are offered), the value and the period.
  // The sources and the note are behind "…". `id` is the id of the first field.
  let { width, value, id, labels, sources, entries, make, onchange }: { width: number; value: Statement[]; id: string; labels: readonly string[]; sources: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (list: Partial<Statement>[]) => void } = $props()

  // The rows are kept here: an empty row must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<Partial<Statement>[]>(value.map((s) => ({ ...s })))
  let more = $state<Record<number, boolean>>({})
  let box: HTMLElement | undefined

  const hasMore = (row: Partial<Statement>) => Boolean(row.sources?.length || row.note)
  const emit = () => onchange($state.snapshot(rows))

  async function add() {
    rows.push({})
    await tick()
    const made = box?.querySelectorAll(':scope > .row')
    made?.[made.length - 1]?.querySelector<HTMLElement>('input, textarea')?.focus()
  }
  /** The cursor goes to the next field of the row that is still empty. */
  async function advance(i: number) {
    await tick()
    const fields = [...(box?.querySelectorAll(':scope > .row')[i]?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.line:first-child input, .line:first-child textarea') ?? [])]
    fields.find((f) => f.value === '')?.focus()
  }
  function set<K extends keyof Statement>(row: Partial<Statement>, part: K, now: Statement[K] | undefined) {
    if (now === undefined || now.length === 0) delete row[part]
    else row[part] = now
    emit()
  }
  function remove(i: number) {
    rows.splice(i, 1)
    more = {}
    emit()
  }

  // Changed from outside (an undo, the assistant): what the entry has is shown. Empty rows are not the entry's, they stay.
  const norm = (list: Partial<Statement>[]) => JSON.stringify(list.flatMap((s) => cleanStatement($state.snapshot(s)) ?? []))
  $effect(() => {
    const list = value
    untrack(() => {
      if (norm(list) === norm(rows)) return
      rows = list.map((s) => ({ ...s }))
      more = {}
    })
  })

  const inline = $derived(width >= ONE_LINE)
</script>

{#snippet extra(row: Partial<Statement>)}
  <Extra keys={row.sources ?? []} note={row.note ?? ''} {sources} {entries} {inline} {make} onkeys={(keys) => set(row, 'sources', keys)} onnote={(note) => set(row, 'note', note)} />
{/snippet}

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    <div class="row">
      <div class="line" class:inline>
        <div class="label"><SuggestField id={i === 0 ? id : undefined} label="Bezeichnung" text={row.label ?? ''} suggestions={labels} ontext={(text) => set(row, 'label', text)} onpicked={() => void advance(i)} /></div>
        <textarea class="value wrap" rows="1" autocomplete="off" aria-label="Wert" placeholder="Wert" value={row.value ?? ''} onkeydown={noNewline} oninput={(event) => set(row, 'value', event.currentTarget.value)}></textarea>
        <!-- The period and the buttons of a row stay together: the "+" never stands alone on a line. -->
        <span class="tail">
          <PeriodInput value={row.period} onchange={(period) => set(row, 'period', period)} />
          {#if inline && (more[i] || hasMore(row))}{@render extra(row)}{/if}
          <button type="button" class="more" class:on={more[i] || hasMore(row)} title="Quellen und Notiz" aria-label="Quellen und Notiz" aria-expanded={more[i] || hasMore(row)} onclick={() => (more[i] = !more[i])}>…</button>
          <button type="button" class="remove" title="Entfernen" aria-label="Angabe entfernen" onclick={() => remove(i)}>×</button>
          {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Weitere Angabe hinzufügen">+</button>{:else}<button type="button" class="blank" disabled aria-hidden="true">+</button>{/if}
        </span>
      </div>
      {#if !inline && (more[i] || hasMore(row))}{@render extra(row)}{/if}
    </div>
  {/each}
  {#if rows.length === 0}<button type="button" {id} class="first" onclick={add} title="Hinzufügen" aria-label="Weitere Angabe hinzufügen">+</button>{/if}
</div>

<style>
  /* More space between two statements than inside one that takes several lines. */
  .rows { display: flex; flex-direction: column; gap: 12px; }
  .first { align-self: flex-start; }
  .row { display: flex; flex-direction: column; gap: 6px; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; }
  .label { flex: 0 1 13rem; min-width: 8rem; }
  .value { flex: 1 1 14rem; width: auto; min-width: 0; }
  .line.inline { flex-wrap: nowrap; }
  .tail { display: flex; max-width: 100%; gap: 6px; align-items: center; min-width: 0; }
  .tail :global(.period) { flex: 0 1 9rem; min-width: 5rem; }
  .more, .remove { border: 0; background: none; line-height: 1; padding: 2px 6px; min-height: 2.25rem; color: var(--muted); }
  .more.on { color: var(--accent); }
  /* The place of the "+" in the rows above the last one: the fields stand below each other. */
  .blank { visibility: hidden; }
  .remove { font-size: 1.2rem; }
</style>
