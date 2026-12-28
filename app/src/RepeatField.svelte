<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { isWhen, occurrences, ruleProblem, type EventDate } from '@editor/core'
  import DayInput from './DayInput.svelte'
  import { occurrenceText } from './logic.js'
  import RuleDialog from './RuleDialog.svelte'
  import { compose, firstOf, kitOf, presetAt, presetOf, presetsFor, wordsKey } from './rulekit.js'
  import { ruleText } from './ruletext.js'
  import SuggestField from './SuggestField.svelte'
  import TimeInput from './TimeInput.svelte'

  type Rule = { rrule: string; start: string; days?: number }
  type Repeat = { rule?: Rule; schedule?: string }
  /** When an event comes again: its first day, and a sentence that goes with that day. A text of its own (`schedule`) says it when there is no fixed rule; then there is no day. `dates`: the exceptions, for the next dates. */
  let { id, rule, schedule, dates = [], onchange }: { id: string; rule?: Rule; schedule?: string; dates?: EventDate[]; onchange: (repeat: Repeat) => void } = $props()

  const DAY = 86_400_000
  const today = () => new Date().toISOString().slice(0, 10)
  const shift = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10)
  const canon = (r: Repeat) => JSON.stringify([r.rule ? [r.rule.rrule, r.rule.start, r.rule.days ?? 1] : null, r.schedule || null])

  /** The day, or the days (2026-07-17/2026-07-19), or what was typed and is none. */
  let when = $state('')
  let time = $state('')
  let rrule = $state('')
  let words = $state('')
  /** Which of the suggestions was chosen: another first day has the same one. */
  let key: string | undefined
  let asking = $state(false)
  let last = ''

  const first = $derived(when.split('/')[0])
  const several = $derived(when.includes('/') && isWhen(first) ? Math.round((Date.parse(when.split('/')[1]) - Date.parse(first)) / DAY) + 1 : 1)

  function read(repeat: Repeat) {
    last = canon(repeat)
    rrule = repeat.rule?.rrule ?? ''
    words = repeat.schedule ?? ''
    // The start of a rule need not be one of its days: what is shown is the first one it has.
    const start = repeat.rule ? firstOf(repeat.rule) : ''
    const days = repeat.rule?.days ?? 1
    when = days > 1 && isWhen(start) ? `${start.slice(0, 10)}/${shift(start.slice(0, 10), days - 1)}` : start.slice(0, 10)
    time = (repeat.rule?.start ?? '').slice(11, 16)
    key = rrule ? presetOf(rrule, start) : undefined
  }
  // Also when it was changed from outside (the assistant filled it in).
  $effect.pre(() => {
    const now = { rule, schedule }
    untrack(() => {
      if (last === '' || canon(now) !== last) read(now)
    })
  })

  function emit() {
    const repeat: Repeat = rrule && first ? { rule: { rrule, start: isWhen(first) && time ? `${first}T${time}` : first, ...(several > 1 ? { days: several } : {}) } } : words ? { schedule: words } : {}
    last = canon(repeat)
    onchange(repeat)
  }

  function setDay(day: string) {
    when = day
    // An empty field is on its way to another day; one that is left empty gets its day back.
    if (!day) return
    if (isWhen(first)) {
      const wanted = key ?? (rrule ? undefined : (wordsKey(words) ?? 'date'))
      if (wanted) {
        key = wanted
        rrule = presetAt(wanted, first)!.rrule
        words = ''
      }
    } else if (!rrule) return
    emit()
  }
  function left(event: FocusEvent) {
    if (event.currentTarget instanceof HTMLElement && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    if (!when && rrule) read({ rule, schedule })
  }

  const presets = $derived(presetsFor(first))
  const said = $derived(rrule ? (ruleText(rrule) ?? rrule) : words)
  function setText(text: string) {
    const typed = text.trim()
    const found = presets.find((p) => p.label.toLocaleLowerCase('de') === typed.toLocaleLowerCase('de')) ?? (wordsKey(typed) && isWhen(first) ? presetAt(wordsKey(typed)!, first) : undefined)
    if (found) {
      key = found.key
      rrule = found.rrule
      words = ''
    } else {
      key = undefined
      rrule = ''
      words = typed
      // Without a rule there is nothing the day could belong to.
      if (typed) when = time = ''
    }
    emit()
  }

  let line: HTMLElement | undefined = $state()
  /** The window goes, the cursor is back in the field it was opened from. */
  async function close() {
    asking = false
    await tick()
    line?.querySelector<HTMLElement>('.how textarea')?.focus()
  }
  function setRule(text: string) {
    void close()
    const days = several
    const kit = kitOf(text)
    rrule = kit ? compose(kit) : text
    words = ''
    const start = firstOf({ rrule, start: isWhen(first) ? first : today() }).slice(0, 10)
    when = days > 1 ? `${start}/${shift(start, days - 1)}` : start
    key = presetOf(rrule, start)
    emit()
  }

  /** Words that are no rule: a day would say nothing. */
  const wordy = $derived(!rrule && words !== '' && !wordsKey(words))
  const now = $derived(rrule && isWhen(first) ? { rrule, start: first + (time ? `T${time}` : ''), ...(several > 1 ? { days: several } : {}) } : undefined)
  const next = $derived.by(() => {
    if (!now || ruleProblem(now)) return []
    const from = today()
    return occurrences({ rule: now, dates }, from, `${Number(from.slice(0, 4)) + 15}-12-31`).slice(0, 3)
  })
</script>

<div class="repeat">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="line" bind:this={line} onfocusout={left}>
    <fieldset disabled={wordy}>
      <DayInput {id} day="several" label="Erster Tag" hint="Erster Tag" value={when} onchange={setDay} />
      <TimeInput label="Uhrzeit" bind:value={time} oninput={() => rrule && emit()} />
    </fieldset>
    <div class="how"><SuggestField label="Wann" late text={said} suggestions={presets.map((p) => p.label)} action={{ label: 'Andere …', run: () => (asking = true) }} ontext={setText} /></div>
  </div>
  {#if next.length > 0}<div class="next">Nächste: {next.map((o) => occurrenceText({ start: o.start.slice(0, 10) })).join(' · ')}</div>{/if}
</div>

{#if asking}<RuleDialog {rrule} day={isWhen(first) ? first : today()} onok={setRule} oncancel={close} />{/if}

<style>
  .repeat { display: flex; flex-direction: column; gap: 6px; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; }
  fieldset { display: flex; flex-wrap: wrap; flex: 0 1 calc(21.1rem + 6px); gap: 6px; min-width: 0; margin: 0; padding: 0; border: 0; }
  fieldset > :global(.when) { flex: 1 1 11rem; }
  fieldset:disabled { opacity: 0.5; }
  .how { flex: 1 1 20rem; min-width: 0; max-width: 28rem; }
  .next { color: var(--muted); font-size: 0.8667rem; }
</style>
