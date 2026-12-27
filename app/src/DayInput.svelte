<script lang="ts">
  import { isWhen } from '@editor/core'
  import Calendar from './Calendar.svelte'
  import PeriodInput from './PeriodInput.svelte'

  /** A date as text (4.4.2027), or picked from the calendar beside it. `day`: only a day that is known, or `several` on end. */
  let { id, label, value, day = false, hint, onchange, onpick }: { id: string; label?: string; value: string; day?: boolean | 'several'; hint?: string; onchange: (when: string) => void; onpick?: () => void } = $props()

  /** The day (or days) the calendar shows. */
  const picked = $derived(value.split('/').every((d) => isWhen(d)) ? value : '')
  let button: HTMLButtonElement | undefined = $state()
  let open = $state(false)
  function close(back: boolean) {
    open = false
    if (back) button?.focus()
  }
  function pick(day: string) {
    close(true)
    onchange(day)
    onpick?.()
  }
</script>

<div class="when">
  <PeriodInput date={id} {label} {day} {hint} value={value || undefined} onchange={(when) => onchange(when ?? '')} />
  <span class="calendar">
    <button type="button" bind:this={button} title="Kalender" aria-label="Datum im Kalender wählen" aria-expanded={open} onclick={() => (open = !open)}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 7h12M5 2v3M11 2v3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg></button>
    {#if open && button}<Calendar value={picked} anchor={button} onpick={pick} onclose={close} />{/if}
  </span>
</div>

<style>
  .when { display: flex; gap: 6px; flex: 0 1 15rem; min-width: 11rem; }
  .when > :global(input) { flex: 1 1 0; min-width: 0; }
  .calendar { flex: none; }
  .calendar > button { display: inline-flex; align-items: center; justify-content: center; height: 100%; padding: 0 8px; }
</style>
