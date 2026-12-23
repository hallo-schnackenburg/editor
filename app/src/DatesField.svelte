<script lang="ts">
  import { isWhen, type EventDate, type Source, type Sources } from '@editor/core'
  import { tick, untrack } from 'svelte'
  import { dateOf, emptyRow, rowOf, takesTime, type DateRow } from './dates.js'
  import { ONE_LINE } from './Extra.svelte'
  import type { Entry } from './logic.js'
  import PeriodInput from './PeriodInput.svelte'
  import SourceKeys from './SourceKeys.svelte'
  import { noNewline } from './text.js'
  import TimeInput from './TimeInput.svelte'

  // The dates of an event. The day is a text (4.4.2027, 17.–19.7.2026, Juli 1963, um 1888), or picked from the calendar beside it; the sources are behind "…".
  let { width, id, value, sources, entries, make, onchange }: { width: number; id: string; value: EventDate[]; sources: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (dates: EventDate[]) => void } = $props()

  // The rows are kept here: a new row without a date yet must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<DateRow[]>(value.length > 0 ? value.map(rowOf) : [emptyRow()])
  let more = $state<Record<number, boolean>>({})
  let box: HTMLElement | undefined
  const inline = $derived(width >= ONE_LINE)
  const emit = () => onchange($state.snapshot(rows).map(dateOf))

  // Changed from outside (the assistant filled it in): what the entry has is shown. Rows without a date are not the entry's, they stay.
  const norm = (list: DateRow[]) => JSON.stringify(list.map((r) => { const d = dateOf(r); return [d.start, d.end, d.note, d.sources, d.cancelled] }))
  $effect(() => {
    const dates = value
    untrack(() => {
      if (norm(dates.map(rowOf)) === norm(rows.filter((r) => r.when))) return
      rows = dates.length > 0 ? dates.map(rowOf) : [emptyRow()]
      more = {}
    })
  })

  const rowAt = (i: number) => box?.querySelectorAll(':scope > .row')[i]
  async function add() {
    rows.push(emptyRow())
    await tick()
    rowAt(rows.length - 1)?.querySelector<HTMLInputElement>('.when input')?.focus()
  }
  function remove(i: number) {
    rows.splice(i, 1)
    if (rows.length === 0) rows.push(emptyRow())
    more = {}
    emit()
  }

  /** The day the calendar opens at. */
  const picked = (when: string) => { const day = when.split('/')[0]; return isWhen(day) ? day : '' }
  function openCalendar(event: MouseEvent) {
    const input = (event.currentTarget as HTMLElement).parentElement!.querySelector<HTMLInputElement>('input[type="date"]')!
    input.showPicker()
  }
  async function pick(i: number, day: string) {
    if (!day) return
    rows[i].when = day
    emit()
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
        <div class="when">
          <PeriodInput date={i === 0 ? id : `${id}-${i}`} label={i === 0 ? undefined : 'Datum'} value={row.when || undefined} onchange={(when) => { row.when = when ?? ''; emit() }} />
          <span class="calendar">
            <input type="date" tabindex="-1" aria-hidden="true" value={picked(row.when)} onchange={(event) => void pick(i, event.currentTarget.value)} />
            <button type="button" title="Kalender" aria-label="Datum im Kalender wählen" onclick={openCalendar}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 7h12M5 2v3M11 2v3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg></button>
          </span>
        </div>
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
          {#if rows.length > 1 || row.when}<button type="button" class="remove" title="Entfernen" aria-label="Termin entfernen" onclick={() => remove(i)}>×</button>{/if}
          {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Termin hinzufügen">+</button>{:else}<button type="button" class="blank" disabled aria-hidden="true">+</button>{/if}
        </span>
      </div>
      {#if !inline}<div class="line" class:cancelled={row.cancelled}>{@render about(row)}</div>{/if}
      {#if !inline && (more[i] || row.sources.length > 0)}{@render from(row)}{/if}
    </div>
  {/each}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; flex-direction: column; gap: 6px; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; }
  .line.inline { flex-wrap: nowrap; }
  .line.cancelled .when, .line.cancelled .time, .line.cancelled .note { opacity: 0.6; }
  .when { display: flex; gap: 6px; flex: 0 1 15rem; min-width: 11rem; }
  .when > :global(input) { flex: 1 1 0; min-width: 0; }
  .calendar { position: relative; flex: none; }
  /* The date field itself is not seen: it only carries the calendar, which opens below the button. */
  .calendar input { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; opacity: 0; pointer-events: none; }
  .calendar button { display: inline-flex; align-items: center; justify-content: center; height: 100%; padding: 0 8px; }
  .time { display: inline-flex; gap: 4px; align-items: center; flex: none; }
  .note { flex: 1 1 10rem; width: auto; min-width: 6rem; }
  .tail { display: flex; max-width: 100%; gap: 6px; align-items: center; min-height: 2.25rem; min-width: 0; }
  /* The buttons of all rows stand below each other, whether or not a row has times. */
  .line:not(.inline) .tail { margin-left: auto; }
  .check { display: flex; gap: 4px; align-items: center; min-height: 2.25rem; font-weight: normal; margin: 0; white-space: nowrap; }
  .more, .remove { border: 0; background: none; line-height: 1; padding: 2px 6px; min-height: 2.25rem; color: var(--muted); }
  .more.on { color: var(--accent); }
  .remove { font-size: 1.2rem; }
  /* The place of the "+" in the rows above the last one: the fields stand below each other. */
  .blank { visibility: hidden; }
</style>
