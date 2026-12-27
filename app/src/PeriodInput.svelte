<script lang="ts">
  import { untrack } from 'svelte'
  import { isDate, isWhen, periodText, readPeriod } from '@editor/core'

  /** `date`: the id of a field that holds one date (1888~, 188X, also from one to another) and no open period; what is no date is passed on as it is, so that the entry says what is wrong. `day`: the date is a day that is known, or several of them on end (17.–19.7.2026). */
  let { value, date, day = false, label, hint, onchange }: { value: string | undefined; date?: string; day?: boolean | 'several'; hint?: string; label?: string; onchange: (period: string | undefined) => void } = $props()

  const fits = (period: string) => (day ? period.split('/').every((d) => isWhen(d) && !d.includes('T')) && (day === 'several' ? period.split('/').length < 3 && period.slice(0, 10) <= period.slice(-10) : !period.includes('/')) : isDate(period))
  const readText = (): string | undefined => {
    const period = readPeriod(text)
    return date === undefined || (period !== undefined && fits(period)) ? period : undefined
  }

  /** What the person typed: it is read as a period (2022 bis heute, seit 2022, 2005–2012, 1970er) and kept as EDTF. */
  // svelte-ignore state_referenced_locally
  let text = $state(periodText(value))
  const wrong = (now: string | undefined) => date !== undefined && !!now && !fits(now)
  // svelte-ignore state_referenced_locally
  let invalid = $state(wrong(value))

  // A date that was changed from outside (undone, filled in by the chat) is shown.
  $effect(() => {
    const now = value
    untrack(() => {
      if (date === undefined || now === (readText() ?? (text.trim() || undefined))) return
      text = periodText(now)
      invalid = wrong(now)
    })
  })

  function input() {
    const read = readText()
    invalid = text.trim() !== '' && read === undefined
    if (!invalid || date !== undefined) onchange(read ?? (text.trim() || undefined))
  }

  function done() {
    const read = readText()
    if (read) { text = periodText(read); invalid = false }
  }

  /** Return takes the cursor out of the field (a text that is no period stays, marked). */
  function key(event: KeyboardEvent) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (!invalid) (event.currentTarget as HTMLInputElement).blur()
  }
</script>

<input id={date} class:period={date === undefined} class:invalid type="text" autocomplete="off" placeholder={date === undefined ? 'Zeitraum' : hint} aria-label={date === undefined ? 'Zeitraum' : label} aria-invalid={invalid} bind:value={text} oninput={input} onblur={done} onkeydown={key} />

<style>
  .period { flex: 0 0 9rem; width: 9rem; }
  .invalid { border-color: var(--bad); color: var(--bad); }
</style>
