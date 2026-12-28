<script lang="ts">
  import { type EventDate, type Rule, type Source, type Sources } from '@editor/core'
  import { tick, untrack } from 'svelte'
  import { dateOf, emptyRow, rowOf, takesTime, type DateRow } from './dates.js'
  import { ONE_LINE } from './Extra.svelte'
  import { nextException, type Entry } from './logic.js'
  import DayInput from './DayInput.svelte'
  import SourceKeys from './SourceKeys.svelte'
  import { noNewline } from './text.js'
  import TimeInput from './TimeInput.svelte'

  // `rule`: the event has one, and these are only its exceptions (cancelled, at another time, with a note): none is there before "+", which offers the next date of the rule.
  // The dates of an event. The day is a text (4.4.2027, 17.–19.7.2026, Juli 1963, um 1888), or picked from the calendar beside it; the sources are behind "…".
  let { width, id, value, rule, sources, entries, make, onchange }: { width: number; id: string; value: EventDate[]; rule?: Rule; sources: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (dates: EventDate[]) => void } = $props()

  const blank = () => (rule ? [] : [emptyRow()])
  /** The dates "+" offered. As long as nothing is said about one it is no exception, and the entry does not have it. */
  let offered = $state<string[]>([])
  const says = (row: DateRow) => JSON.stringify(dateOf($state.snapshot(row)))
  const own = (list: DateRow[]) => list.filter((row) => !offered.includes(says(row)))
  // The rows are kept here: a new row without a date yet must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<DateRow[]>(value.length > 0 ? value.map(rowOf) : blank())
  let more = $state<Record<number, boolean>>({})
  let box: HTMLElement | undefined
  const inline = $derived(width >= ONE_LINE)
  const emit = () => onchange($state.snapshot(own(rows)).map(dateOf))

  // Changed from outside (the assistant filled it in): what the entry has is shown. Rows without a date are not the entry's, they stay.
  const norm = (list: DateRow[]) => JSON.stringify(list.map((r) => { const d = dateOf(r); return [d.start, d.end, d.note, d.sources, d.cancelled] }))
  $effect(() => {
    const dates = value
    untrack(() => {
      if (norm(dates.map(rowOf)) === norm(own(rows).filter((r) => r.when))) return
      rows = dates.length > 0 ? dates.map(rowOf) : blank()
      more = {}
    })
  })
  // The rule came, went or is another one: what was only offered goes, and so does the empty row (or it comes back).
  const ruled = $derived(JSON.stringify(rule ?? null))
  let before = untrack(() => ruled)
  $effect(() => {
    const now = ruled
    untrack(() => {
      if (now === before) return
      before = now
      const left = own(rows).filter((r) => says(r) !== says(emptyRow()))
      offered = []
      rows = left.length > 0 ? left : blank()
    })
  })

  const rowAt = (i: number) => box?.querySelectorAll(':scope > .row')[i]
  async function add() {
    const next = rule && nextException(rule, $state.snapshot(rows).map(dateOf))
    const row = next ? rowOf(next) : emptyRow()
    if (next) offered.push(says(row))
    rows.push(row)
    await tick()
    // The next empty field: the day, or its time, or the note.
    const fields = rowAt(rows.length - 1)?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.when input, .time input, .note') ?? []
    ;[...fields].find((field) => !field.value && field.ariaLabel !== 'Ende, Uhrzeit')?.focus()
  }
  function remove(i: number) {
    rows.splice(i, 1)
    if (rows.length === 0) rows = blank()
    more = {}
    emit()
  }

  /** A day was picked from the calendar: its time is next. */
  async function picked(i: number) {
    await tick()
    const time = rowAt(i)?.querySelector<HTMLInputElement>('.time input')
    if (time?.value === '') time.focus()
  }
</script>

{#snippet about(row: DateRow)}
  <textarea class="note wrap" rows="1" placeholder="Notiz" aria-label="Notiz" bind:value={row.note} onkeydown={noNewline} oninput={emit}></textarea>
  <label class="check"><input type="checkbox" bind:checked={row.cancelled} onchange={emit} /> ausgefallen</label>
{/snippet}

{#snippet from(row: DateRow)}
  <SourceKeys value={row.sources} {sources} {entries} {make} tight={inline} onchange={(keys) => { row.sources = keys; emit() }} />
{/snippet}

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    <div class="row">
      <div class="line" class:inline class:cancelled={row.cancelled}>
        <DayInput id={i === 0 ? id : `${id}-${i}`} label={i === 0 ? undefined : 'Datum'} value={row.when} onchange={(when) => { row.when = when; emit() }} onpick={() => void picked(i)} />
        {#if takesTime(row)}
          <span class="time">
            <TimeInput label="Uhrzeit" bind:value={row.startTime} oninput={emit} />
            {#if row.startTime || row.endTime}<span>–</span><TimeInput label="Ende, Uhrzeit" bind:value={row.endTime} oninput={emit} />{/if}
          </span>
        {/if}
        {#if inline}{@render about(row)}{/if}
        <!-- The buttons of a row stay together: the "+" never stands alone on a line. -->
        <span class="tail">
          {#if inline && (more[i] || row.sources.length > 0)}{@render from(row)}{/if}
          <button type="button" class="more" class:on={more[i] || row.sources.length > 0} title="Quellen" aria-label="Quellen" aria-expanded={more[i] || row.sources.length > 0} onclick={() => (more[i] = !more[i])}>…</button>
          {#if rule || rows.length > 1 || row.when}<button type="button" class="remove" title="Entfernen" aria-label="Termin entfernen" onclick={() => remove(i)}>×</button>{/if}
          {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Termin hinzufügen">+</button>{:else if inline}<button type="button" class="blank" disabled aria-hidden="true">+</button>{/if}
        </span>
      </div>
      {#if !inline}<div class="line" class:cancelled={row.cancelled}>{@render about(row)}</div>{/if}
      {#if !inline && (more[i] || row.sources.length > 0)}{@render from(row)}{/if}
    </div>
  {:else}
    <div class="tail"><button type="button" onclick={add} title="Hinzufügen" aria-label="Ausnahme hinzufügen">+</button></div>
  {/each}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; flex-direction: column; gap: 6px; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; }
  .line.inline { flex-wrap: nowrap; }
  .line.cancelled > :global(.when), .line.cancelled .time, .line.cancelled .note { opacity: 0.6; }
  .time { display: inline-flex; gap: 4px; align-items: center; flex: none; }
  .note { flex: 1 1 10rem; width: auto; min-width: 6rem; }
  .tail { display: flex; max-width: 100%; gap: 6px; align-items: center; min-height: 2.25rem; min-width: 0; }
  .check { display: flex; gap: 4px; align-items: center; min-height: 2.25rem; font-weight: normal; margin: 0; white-space: nowrap; }
  .more, .remove { border: 0; background: none; line-height: 1; padding: 2px 6px; min-height: 2.25rem; color: var(--muted); }
  .more.on { color: var(--accent); }
  .remove { font-size: 1.2rem; }
  /* The place of the "+" in the rows above the last one: the fields stand below each other. */
  .blank { visibility: hidden; }
</style>
