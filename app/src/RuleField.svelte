<script lang="ts">
  import TimeInput from './TimeInput.svelte'
  import Select from './Select.svelte'
  import { untrack } from 'svelte'
  import { occurrences, ruleProblem } from '@editor/core'
  import { issueText, occurrenceText } from './logic.js'
  import { ruleText } from './ruletext.js'

  type Rule = { rrule: string; start: string; days?: number }
  let { value, onchange }: { value?: Rule; onchange: (rule: Rule) => void } = $props()

  const today = () => new Date().toISOString().slice(0, 10)
  const split = (when?: string): [string, string] => [when?.slice(0, 10) ?? '', when?.slice(11, 16) ?? '']
  const join = (date: string, time: string) => (date ? (time ? `${date}T${time}` : date) : '')

  // The rule as text, and the start: kept here, so that what is typed stays while the rule is not complete.
  // svelte-ignore state_referenced_locally
  let rrule = $state(value?.rrule ?? '')
  // svelte-ignore state_referenced_locally
  let [startDate, startTime] = $state(split(value?.start))
  // svelte-ignore state_referenced_locally
  let days = $state<number | null>(value?.days ?? null)
  const daysOf = () => (typeof days === 'number' && Number.isInteger(days) && days > 1 ? days : undefined)
  const emit = () => {
    if (rrule.trim() && !startDate) startDate = today()
    onchange({ rrule, start: join(startDate, startTime), ...(daysOf() ? { days: daysOf() } : {}) })
  }

  // Changed from outside (the assistant filled it in): what the entry has is shown.
  $effect(() => {
    const rule = value
    untrack(() => {
      if (rule && (rule.rrule !== rrule.trim() || rule.start !== join(startDate, startTime) || (rule.days ?? undefined) !== daysOf())) {
        rrule = rule.rrule
        ;[startDate, startTime] = split(rule.start)
        days = rule.days ?? null
      }
    })
  })

  // --- the kit: puts a rule together (the text below it is the rule; what is changed there is not read back) ---
  const DAYS = [['MO', 'Mo'], ['TU', 'Di'], ['WE', 'Mi'], ['TH', 'Do'], ['FR', 'Fr'], ['SA', 'Sa'], ['SU', 'So']] as const
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  let basis = $state<'calendar' | 'easter' | 'advent'>('calendar')
  let freq = $state('YEARLY')
  let interval = $state(1)
  let weekdays = $state<string[]>([])
  let nth = $state('')
  let month = $state('')
  let monthday = $state('')
  let direction = $state<'before' | 'after'>('before')
  let offset = $state(1)
  let ending = $state<'never' | 'count' | 'until'>('never')
  let count = $state(10)
  let until = $state('')

  function compose(): string {
    const parts: string[] = ['FREQ=' + (basis === 'calendar' ? freq : 'YEARLY')]
    if (interval > 1) parts.push(`INTERVAL=${interval}`)
    if (basis === 'calendar') {
      if (month) parts.push(`BYMONTH=${month}`)
      if (monthday) parts.push(`BYMONTHDAY=${monthday}`)
      if (weekdays.length > 0) parts.push(`BYDAY=${DAYS.filter(([d]) => weekdays.includes(d)).map(([d]) => `${nth}${d}`).join(',')}`)
    } else {
      parts.push(`${basis === 'easter' ? 'BYEASTER' : 'BYADVENT'}=${direction === 'before' ? -offset : offset}`)
    }
    if (ending === 'count' && count > 0) parts.push(`COUNT=${count}`)
    if (ending === 'until' && until) parts.push(`UNTIL=${until.replaceAll('-', '')}`)
    return parts.join(';')
  }
  const kit = () => {
    rrule = compose()
    emit()
  }
  const toggle = (day: string) => {
    weekdays = weekdays.includes(day) ? weekdays.filter((d) => d !== day) : [...weekdays, day]
    kit()
  }

  // --- what comes out ---
  const rule = $derived({ rrule, start: join(startDate, startTime), ...(daysOf() ? { days: daysOf() } : {}) })
  const problem = $derived(rrule.trim() && rule.start ? ruleProblem({ rrule: rrule.trim(), start: rule.start, ...(daysOf() ? { days: daysOf() } : {}) }) : undefined)
  const sentence = $derived(rrule.trim() && !problem ? ruleText(rrule) : undefined)
  const next = $derived.by(() => {
    if (!rrule.trim() || !rule.start || problem) return []
    const from = today()
    const to = `${Number(from.slice(0, 4)) + 15}-12-31`
    return occurrences({ rule: { ...rule, rrule: rrule.trim() } }, from, to).slice(0, 5)
  })
</script>

<div class="rule">
  <div class="line">
    <input type="date" aria-label="Erster Termin" bind:value={startDate} oninput={emit} />
    <TimeInput label="Uhrzeit" bind:value={startTime} oninput={emit} />
    <input type="number" class="days" min="1" max="99" placeholder="Tage" aria-label="Tage" bind:value={days} oninput={emit} />
  </div>
  <input type="text" class="mono" aria-label="Regel" placeholder="FREQ=YEARLY;BYEASTER=-1" bind:value={rrule} oninput={emit} />

  <details>
    <summary>Zusammenstellen</summary>
    <div class="kit">
      <div class="line">
        <Select label="Bezug" value={basis} options={[{ value: 'calendar', label: 'Nach dem Kalender' }, { value: 'easter', label: 'Relativ zu Ostersonntag' }, { value: 'advent', label: 'Relativ zum 1. Advent' }]} onchange={(value) => { basis = value; kit() }} />
        {#if basis === 'calendar'}
          <Select label="Häufigkeit" value={freq} options={[{ value: 'DAILY', label: 'täglich' }, { value: 'WEEKLY', label: 'wöchentlich' }, { value: 'MONTHLY', label: 'monatlich' }, { value: 'YEARLY', label: 'jährlich' }]} onchange={(value) => { freq = value; kit() }} />
        {:else}
          <input type="number" min="0" max="400" aria-label="Tage" bind:value={offset} oninput={kit} />
          <span>Tage</span>
          <Select label="Richtung" value={direction} options={[{ value: 'before', label: 'davor' }, { value: 'after', label: 'danach' }]} onchange={(value) => { direction = value; kit() }} />
        {/if}
        <label class="inline">alle <input type="number" min="1" max="99" aria-label="Intervall" bind:value={interval} oninput={kit} /></label>
      </div>
      {#if basis === 'calendar'}
        <div class="line">
          <Select label="Monat" value={month} options={[{ value: '', label: 'jeder Monat' }, ...MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))]} onchange={(value) => { month = value; kit() }} />
          <input type="number" min="1" max="31" placeholder="Tag" aria-label="Tag im Monat" bind:value={monthday} oninput={kit} />
          <Select label="Welcher" value={nth} options={[{ value: '', label: 'jeder' }, { value: '1', label: 'erster' }, { value: '2', label: 'zweiter' }, { value: '3', label: 'dritter' }, { value: '4', label: 'vierter' }, { value: '-1', label: 'letzter' }]} onchange={(value) => { nth = value; kit() }} />
          {#each DAYS as [day, label]}
            <label class="inline"><input type="checkbox" checked={weekdays.includes(day)} onchange={() => toggle(day)} /> {label}</label>
          {/each}
        </div>
      {/if}
      <div class="line">
        <Select label="Ende" value={ending} options={[{ value: 'never', label: 'ohne Ende' }, { value: 'count', label: 'nach Anzahl' }, { value: 'until', label: 'bis Datum' }]} onchange={(value) => { ending = value; kit() }} />
        {#if ending === 'count'}<input type="number" min="1" aria-label="Anzahl" bind:value={count} oninput={kit} />{/if}
        {#if ending === 'until'}<input type="date" aria-label="Bis" bind:value={until} oninput={kit} />{/if}
      </div>
    </div>
  </details>

  {#if problem}<div class="issue">{issueText(problem)}</div>{/if}
  {#if sentence}<div class="sentence">{sentence}</div>{/if}
  {#if next.length > 0}
    <ul class="next">
      {#each next as o}<li>{occurrenceText(o)}</li>{/each}
    </ul>
  {/if}
</div>

<style>
  .rule { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .rule > input[type='text'] { width: 100%; }
  .days { width: 5rem; }
  .line input[type='date'] { width: 10.5rem; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .kit { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
  .inline { display: flex; gap: 4px; align-items: center; font-weight: normal; margin: 0; }
  .inline input[type='number'] { width: 4.5rem; }
  .kit input[type='number'] { width: 5rem; }
  .issue { color: var(--bad); font-size: 0.8667rem; }
  .sentence { font-size: 0.9333rem; }
  .next { margin: 0; padding-left: 18px; color: var(--muted); font-size: 0.8667rem; }
  summary { cursor: pointer; color: var(--accent); }
</style>
