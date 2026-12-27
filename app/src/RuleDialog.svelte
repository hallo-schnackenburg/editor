<script lang="ts">
  import { ruleProblem } from '@editor/core'
  import ConfirmDialog from './ConfirmDialog.svelte'
  import DayInput from './DayInput.svelte'
  import { issueText } from './logic.js'
  import { MONTHS, WEEKDAYS, compose, emptyKit, filled, windowKit, type Kit } from './rulekit.js'
  import { ruleText } from './ruletext.js'
  import Select from './Select.svelte'

  /** Any other rule, put together: how often, and below it only what goes with that. `day`: the first day, for what is not chosen yet. Nothing counts before "Ok". */
  let { rrule, day, onok, oncancel }: { rrule: string; day: string; onok: (rrule: string) => void; oncancel: () => void } = $props()

  const FULL: Record<string, string> = { MO: 'Montag', TU: 'Dienstag', WE: 'Mittwoch', TH: 'Donnerstag', FR: 'Freitag', SA: 'Samstag', SU: 'Sonntag' }
  const UNITS: Record<string, string> = { DAILY: 'Tage', WEEKLY: 'Wochen', MONTHLY: 'Monate', YEARLY: 'Jahre' }

  // svelte-ignore state_referenced_locally
  const known = windowKit(rrule)
  /** A rule that says more than the window can is changed as text. */
  // svelte-ignore state_referenced_locally
  const asText = rrule.trim() !== '' && !known
  // svelte-ignore state_referenced_locally
  let text = $state(rrule)
  // svelte-ignore state_referenced_locally
  let kit = $state<Kit>(filled(known ?? emptyKit(), day))

  const often = $derived(kit.basis === 'calendar' ? kit.freq : 'FEAST')
  function setOften(value: string) {
    const parts = { interval: kit.interval, ending: kit.ending, count: kit.count, until: kit.until }
    kit = filled({ ...emptyKit(), ...parts, ...(value === 'FEAST' ? { basis: 'easter' as const } : { freq: value }) }, day)
  }
  /** On which day of the month: its date, or one of its weekdays. */
  function setNth(nth: string) {
    if (nth) kit = { ...kit, nth, monthday: null, weekdays: kit.weekdays.length > 0 ? kit.weekdays : filled({ ...emptyKit(), freq: 'WEEKLY' }, day).weekdays }
    else kit = filled({ ...kit, nth: '', weekdays: [] }, day)
  }
  const toggle = (weekday: string) => (kit.weekdays = kit.weekdays.includes(weekday) ? kit.weekdays.filter((d) => d !== weekday) : [...kit.weekdays, weekday])

  const result = $derived(asText ? text.trim() : compose(kit))
  const problem = $derived(ruleProblem({ rrule: result, start: day }))
  const ready = $derived(!problem && (asText || kit.ending !== 'until' || result.includes('UNTIL=')))

  /** Return in a field is "Ok", not the end of the form behind the window (caught on the way down: the form listens itself, before delegated events). */
  function key(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
    event.preventDefault()
    event.stopPropagation()
    if (ready) onok(result)
  }
</script>

{#snippet number(label: string, value: number | null, set: (n: number | null) => void, min: number, max: number)}
  <input type="number" {min} {max} aria-label={label} {value} oninput={(event) => set(event.currentTarget.value === '' ? null : event.currentTarget.valueAsNumber)} />
{/snippet}

<ConfirmDialog title="Andere Regel" confirm="Ok" disabled={!ready} onconfirm={() => onok(result)} {oncancel}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="parts" onkeydowncapture={key}>
    {#if asText}
      <input type="text" class="mono" aria-label="Regel" bind:value={text} />
      {#if problem}<div class="issue">{issueText(problem)}</div>{/if}
    {:else}
      <div class="line">
        <Select label="Häufigkeit" value={often} options={[{ value: 'DAILY', label: 'Täglich' }, { value: 'WEEKLY', label: 'Wöchentlich' }, { value: 'MONTHLY', label: 'Monatlich' }, { value: 'YEARLY', label: 'Jährlich' }, { value: 'FEAST', label: 'Rund um Ostern oder Advent' }]} onchange={setOften} />
      </div>
      <div class="line">
        <span>Alle</span>{@render number('Intervall', kit.interval, (n) => (kit.interval = n), 1, 99)}<span>{UNITS[kit.basis === 'calendar' ? kit.freq : 'YEARLY']}</span>
      </div>
      {#if often === 'WEEKLY'}
        <div class="days" role="group" aria-label="Wochentage">
          {#each WEEKDAYS as [weekday, label]}<button type="button" title={FULL[weekday]} aria-label={FULL[weekday]} aria-pressed={kit.weekdays.includes(weekday)} onclick={() => toggle(weekday)}>{label}</button>{/each}
        </div>
      {:else if often === 'MONTHLY' || often === 'YEARLY'}
        <div class="line">
          <Select label="Tag" value={kit.nth} options={[{ value: '', label: 'am' }, { value: '1', label: 'am ersten' }, { value: '2', label: 'am zweiten' }, { value: '3', label: 'am dritten' }, { value: '4', label: 'am vierten' }, { value: '-1', label: 'am letzten' }]} onchange={setNth} />
          {#if kit.nth}
            <Select label="Wochentag" value={kit.weekdays[0] ?? 'MO'} options={WEEKDAYS.map(([value]) => ({ value: value as string, label: FULL[value] }))} onchange={(value) => (kit.weekdays = [value])} />
          {:else}
            {@render number('Tag im Monat', kit.monthday, (n) => (kit.monthday = n), 1, 31)}
          {/if}
          {#if often === 'YEARLY'}<Select label="Monat" value={kit.month} options={MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))} onchange={(value) => (kit.month = value)} />{/if}
        </div>
      {:else if often === 'FEAST'}
        <div class="line">
          {@render number('Tage', kit.offset, (n) => (kit.offset = n), 0, 400)}<span>{kit.offset === 1 ? 'Tag' : 'Tage'}</span>
          <Select label="Richtung" value={kit.direction} options={[{ value: 'before', label: 'vor' }, { value: 'after', label: 'nach' }]} onchange={(value) => (kit.direction = value as Kit['direction'])} />
          <Select label="Bezug" value={kit.basis} options={[{ value: 'easter', label: 'Ostersonntag' }, { value: 'advent', label: 'dem 1. Advent' }]} onchange={(value) => (kit.basis = value as Kit['basis'])} />
        </div>
      {/if}
      <div class="line">
        <span>Ende</span>
        <Select label="Ende" value={kit.ending} options={[{ value: 'never', label: 'nie' }, { value: 'count', label: 'nach' }, { value: 'until', label: 'am' }]} onchange={(value) => (kit.ending = value as Kit['ending'])} />
        {#if kit.ending === 'count'}{@render number('Anzahl', kit.count, (n) => (kit.count = n), 1, 999)}<span>Terminen</span>{/if}
        {#if kit.ending === 'until'}<DayInput id="rule-until" day label="Ende, Datum" value={kit.until} onchange={(when) => (kit.until = when)} />{/if}
      </div>
    {/if}
    <div class="sentence">{ruleText(result) ?? ''}</div>
  </div>
</ConfirmDialog>

<style>
  .parts { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; margin-top: 12px; width: 24rem; max-width: 100%; }
  .line { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .line input[type='number'] { width: 4.5rem; }
  .days { display: flex; }
  .days button { min-width: 2.75rem; border-radius: 0; margin-left: -1px; }
  .days button:first-child { border-radius: 6px 0 0 6px; margin-left: 0; }
  .days button:last-child { border-radius: 0 6px 6px 0; }
  .days button[aria-pressed='true'] { position: relative; background: var(--accent-wash); border-color: var(--accent); color: var(--accent); }
  .mono { width: 100%; }
  .issue { color: var(--bad); font-size: 0.8667rem; }
  .sentence { min-height: 1.5em; color: var(--muted); }
</style>
