<script lang="ts">
  import DayInput from './DayInput.svelte'
  import TimeInput from './TimeInput.svelte'
  import Select from './Select.svelte'
  import { untrack } from 'svelte'
  import { isWhen, occurrences, ruleProblem } from '@editor/core'
  import { issueText, occurrenceText } from './logic.js'
  import { WEEKDAYS, compose, emptyKit, kitOf, type Kit } from './rulekit.js'
  import { ruleText } from './ruletext.js'

  type Rule = { rrule: string; start: string; days?: number }
  let { id, value, onchange }: { id: string; value?: Rule; onchange: (rule: Rule) => void } = $props()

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
        show()
      }
    })
  })

  // --- the parts the rule is made of (rulekit.ts) ---
  const UNITS: Record<string, string> = { DAILY: 'Tage', WEEKLY: 'Wochen', MONTHLY: 'Monate', YEARLY: 'Jahre' }
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  // svelte-ignore state_referenced_locally
  let kit = $state<Kit>(kitOf(rrule) ?? emptyKit())
  /** A rule that says more than the parts can is changed as text. */
  // svelte-ignore state_referenced_locally
  let asText = $state(rrule.trim() !== '' && !kitOf(rrule))
  // Without a rule there is nothing to read: the parts are there at once.
  // svelte-ignore state_referenced_locally
  let open = $state(!rrule.trim())
  const put = () => {
    rrule = compose(kit)
    emit()
  }
  /** The first date, its time, the number of days: with the first of them the rule is what the parts say. */
  const begin = () => {
    if (!asText && !rrule.trim() && isWhen(startDate)) rrule = compose(kit)
    emit()
  }
  const toggle = (day: string) => {
    kit.weekdays = kit.weekdays.includes(day) ? kit.weekdays.filter((d) => d !== day) : [...kit.weekdays, day]
    put()
  }
  function remove() {
    rrule = startDate = startTime = ''
    days = null
    show()
    emit()
  }
  /** The parts say what the rule says. */
  function show() {
    const parts = kitOf(rrule)
    asText = rrule.trim() !== '' && !parts
    kit = parts ?? emptyKit()
    if (!rrule.trim()) open = true
  }

  // --- what comes out ---
  const rule = $derived({ rrule, start: join(startDate, startTime), ...(daysOf() ? { days: daysOf() } : {}) })
  const problem = $derived(rrule.trim() && isWhen(startDate) ? ruleProblem({ rrule: rrule.trim(), start: rule.start, ...(daysOf() ? { days: daysOf() } : {}) }) : undefined)
  const sentence = $derived(rrule.trim() && !problem ? ruleText(rrule) : undefined)
  const next = $derived.by(() => {
    if (!rrule.trim() || !rule.start || problem) return []
    const from = today()
    const to = `${Number(from.slice(0, 4)) + 15}-12-31`
    return occurrences({ rule: { ...rule, rrule: rrule.trim() } }, from, to).slice(0, 5)
  })
</script>

<div class="rule">
  <!-- Always there, so that nothing moves when the first date makes the rule. -->
  <div class="line said">
    {#if !rrule.trim()}<span class="none">Noch keine Regel</span>{:else}
      {#if sentence}<span class="sentence">{sentence}</span>{:else}<span class="mono">{rrule}</span>{/if}
      <button type="button" class="change" aria-expanded={open} onclick={() => (open = !open)}>Ändern</button>
      <button type="button" class="remove" title="Entfernen" aria-label="Regel entfernen" onclick={remove}>×</button>
    {/if}
  </div>

  {#if open}
    <div class="kit">
      <div class="line">
        <DayInput {id} day label="Erster Termin" value={startDate} onchange={(when) => { startDate = when; begin() }} />
        <TimeInput label="Uhrzeit" bind:value={startTime} oninput={begin} />
        <input type="number" min="1" max="99" placeholder="Tage" aria-label="Dauer in Tagen" bind:value={days} oninput={begin} />
      </div>
      {#if asText}
        <input type="text" class="mono" aria-label="Regel" bind:value={rrule} oninput={emit} />
      {:else}
        <div class="line">
          <Select label="Bezug" value={kit.basis} options={[{ value: 'calendar', label: 'Nach dem Kalender' }, { value: 'easter', label: 'Relativ zu Ostersonntag' }, { value: 'advent', label: 'Relativ zum 1. Advent' }]} onchange={(value) => { kit.basis = value as Kit['basis']; put() }} />
          {#if kit.basis === 'calendar'}
            <Select label="Häufigkeit" value={kit.freq} options={[{ value: 'DAILY', label: 'täglich' }, { value: 'WEEKLY', label: 'wöchentlich' }, { value: 'MONTHLY', label: 'monatlich' }, { value: 'YEARLY', label: 'jährlich' }]} onchange={(value) => { kit.freq = value; put() }} />
          {:else}
            <input type="number" min="0" max="400" aria-label="Tage" bind:value={kit.offset} oninput={put} />
            <span>Tage</span>
            <Select label="Richtung" value={kit.direction} options={[{ value: 'before', label: 'davor' }, { value: 'after', label: 'danach' }]} onchange={(value) => { kit.direction = value as Kit['direction']; put() }} />
          {/if}
          <label class="inline">alle <input type="number" min="1" max="99" aria-label="Intervall" bind:value={kit.interval} oninput={put} /> {kit.basis === 'calendar' ? UNITS[kit.freq] : UNITS.YEARLY}</label>
        </div>
        {#if kit.basis === 'calendar'}
          <div class="line">
            <Select label="Monat" value={kit.month} options={[{ value: '', label: 'jeder Monat' }, ...MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))]} onchange={(value) => { kit.month = value; put() }} />
            <input type="number" min="1" max="31" placeholder="Tag" aria-label="Tag im Monat" bind:value={kit.monthday} oninput={put} />
            <Select label="Welcher" value={kit.nth} options={[{ value: '', label: 'jeder' }, { value: '1', label: 'erster' }, { value: '2', label: 'zweiter' }, { value: '3', label: 'dritter' }, { value: '4', label: 'vierter' }, { value: '-1', label: 'letzter' }]} onchange={(value) => { kit.nth = value; put() }} />
            {#each WEEKDAYS as [day, label]}
              <label class="inline"><input type="checkbox" checked={kit.weekdays.includes(day)} onchange={() => toggle(day)} /> {label}</label>
            {/each}
          </div>
        {/if}
        <div class="line">
          <Select label="Ende" value={kit.ending} options={[{ value: 'never', label: 'ohne Ende' }, { value: 'count', label: 'nach Anzahl' }, { value: 'until', label: 'bis Datum' }]} onchange={(value) => { kit.ending = value as Kit['ending']; put() }} />
          {#if kit.ending === 'count'}<input type="number" min="1" aria-label="Anzahl" bind:value={kit.count} oninput={put} />{/if}
          {#if kit.ending === 'until'}<DayInput id={`${id}-until`} day label="Bis" value={kit.until} onchange={(when) => { kit.until = when; put() }} />{/if}
        </div>
      {/if}
    </div>
  {/if}

  {#if problem}<div class="issue">{issueText(problem)}</div>{/if}
  {#if next.length > 0}
    <ul class="next">
      {#each next as o}<li>{occurrenceText(o)}</li>{/each}
    </ul>
  {/if}
</div>

<style>
  .rule { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .said { min-height: 2.25rem; }
  .none { color: var(--muted); }
  .mono { overflow-wrap: anywhere; min-width: 0; }
  .change { border: 0; background: none; padding: 2px 6px; color: var(--accent); }
  .remove { border: 0; background: none; font-size: 1.2rem; line-height: 1; padding: 2px 6px; color: var(--muted); }
  .kit { display: flex; flex-direction: column; gap: 6px; width: 100%; margin-bottom: 6px; }
  .inline { display: flex; gap: 4px; align-items: center; font-weight: normal; margin: 0; }
  .kit input[type='number'] { width: 5rem; }
  .inline input[type='number'] { width: 4.5rem; }
  .issue { color: var(--bad); font-size: 0.8667rem; }
  .next { margin: 0; padding-left: 18px; color: var(--muted); font-size: 0.8667rem; }
</style>
