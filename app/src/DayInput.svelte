<script lang="ts">
  import { isWhen } from '@editor/core'
  import PeriodInput from './PeriodInput.svelte'

  /** A date as text (4.4.2027), or picked from the calendar beside it. `day`: only a day that is known, or `several` on end. */
  let { id, label, value, day = false, hint, onchange, onpick }: { id: string; label?: string; value: string; day?: boolean | 'several'; hint?: string; onchange: (when: string) => void; onpick?: () => void } = $props()

  /** The day the calendar opens at. */
  const picked = $derived.by(() => { const first = value.split('/')[0]; return isWhen(first) ? first : '' })
  function openCalendar(event: MouseEvent) {
    const input = (event.currentTarget as HTMLElement).parentElement!.querySelector<HTMLInputElement>('input[type="date"]')!
    input.showPicker()
  }
  function pick(when: string) {
    if (!when) return
    onchange(when)
    onpick?.()
  }
</script>

<div class="when">
  <PeriodInput date={id} {label} {day} {hint} value={value || undefined} onchange={(when) => onchange(when ?? '')} />
  <span class="calendar">
    <input type="date" tabindex="-1" aria-hidden="true" value={picked} onchange={(event) => pick(event.currentTarget.value)} />
    <button type="button" title="Kalender" aria-label="Datum im Kalender wählen" onclick={openCalendar}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 7h12M5 2v3M11 2v3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg></button>
  </span>
</div>

<style>
  .when { display: flex; gap: 6px; flex: 0 1 15rem; min-width: 11rem; }
  .when > :global(input) { flex: 1 1 0; min-width: 0; }
  .calendar { position: relative; flex: none; }
  /* The date field itself is not seen: it only carries the calendar, which opens below the button. */
  .calendar input { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; opacity: 0; pointer-events: none; }
  .calendar button { display: inline-flex; align-items: center; justify-content: center; height: 100%; padding: 0 8px; }
</style>
