<script lang="ts">
  import { tick } from 'svelte'
  import { MONTHS } from './rulekit.js'

  /** The calendar of a date field, below its button (`anchor`). Closed by a choice, by Escape, by a click beside it, when the cursor leaves it or the page moves. */
  let { value, anchor, onpick, onclose }: { value: string; anchor: HTMLElement; onpick: (day: string) => void; onclose: (back: boolean) => void } = $props()

  const DAY = 86_400_000
  const iso = (time: number) => new Date(time).toISOString().slice(0, 10)
  const now = new Date()
  const today = iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
  const from = $derived(value.slice(0, 10))
  const to = $derived((value.split('/')[1] ?? value).slice(0, 10))

  /** The day the cursor is on; its month is shown. */
  // svelte-ignore state_referenced_locally
  let at = $state(value.slice(0, 10) || today)
  const days = $derived.by(() => {
    const first = Date.parse(`${at.slice(0, 7)}-01`)
    const monday = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY
    return Array.from({ length: 42 }, (_, i) => iso(monday + i * DAY))
  })

  let box: HTMLElement | undefined = $state()
  let place = $state('visibility: hidden')
  const focusDay = () => box?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus({ preventScroll: true })
  $effect(() => {
    if (!box) return
    const button = anchor.getBoundingClientRect()
    const { offsetWidth: width, offsetHeight: height } = box
    const below = button.bottom + 2 + height <= innerHeight - 8 || button.top < height + 10
    place = `left: ${Math.max(8, Math.min(button.left, innerWidth - width - 8))}px; top: ${below ? button.bottom + 2 : button.top - 2 - height}px`
    void tick().then(focusDay)
  })

  /** Another month, on the same day of it or its last one. */
  function month(by: number) {
    const [year, m, day] = at.split('-').map(Number)
    const last = new Date(Date.UTC(year, m + by, 0)).getUTCDate()
    at = iso(Date.UTC(year, m - 1 + by, Math.min(day, last)))
  }
  const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
  async function key(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      // Only the calendar closes, not the window or the form it is in.
      event.preventDefault()
      event.stopImmediatePropagation()
      return onclose(true)
    }
    if (!(event.target instanceof HTMLElement) || !event.target.dataset.day) return
    if (event.key in STEPS) at = iso(Date.parse(at) + STEPS[event.key] * DAY)
    else if (event.key === 'PageUp' || event.key === 'PageDown') month(event.key === 'PageUp' ? -1 : 1)
    else return
    event.preventDefault()
    event.stopImmediatePropagation()
    await tick()
    focusDay()
  }
  const outside = (target: EventTarget | null) => !(target instanceof Node && (box?.contains(target) || anchor.contains(target)))
</script>

<svelte:window
  onkeydowncapture={key}
  onpointerdowncapture={(event) => outside(event.target) && onclose(false)}
  onfocusincapture={(event) => outside(event.target) && onclose(false)}
  onscrollcapture={(event) => outside(event.target) && onclose(false)}
  onresize={() => onclose(false)}
/>

<!-- A click takes no focus: Safari gives a clicked button none, and the cursor would be gone from the days. -->
<div class="month" role="dialog" aria-label="Kalender" tabindex="-1" bind:this={box} style={place} onmousedown={(event) => event.preventDefault()}>
  <div class="top">
    <span class="name" aria-live="polite">{MONTHS[Number(at.slice(5, 7)) - 1]} {at.slice(0, 4)}</span>
    <button type="button" aria-label="Voriger Monat" onclick={() => month(-1)}>‹</button>
    <button type="button" aria-label="Nächster Monat" onclick={() => month(1)}>›</button>
  </div>
  <div class="grid">
    {#each ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as name}<span class="weekday">{name}</span>{/each}
    {#each days as day (day)}
      <button type="button" data-day={day} tabindex={day === at ? 0 : -1} class:other={day.slice(0, 7) !== at.slice(0, 7)} class:today={day === today} class:chosen={!!from && day >= from && day <= to} aria-pressed={!!from && day >= from && day <= to} onclick={() => onpick(day)}>{Number(day.slice(8))}</button>
    {/each}
  </div>
</div>

<style>
  .month { position: fixed; z-index: 100; padding: 8px; background: var(--paper); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 4px 14px rgb(0 0 0 / 0.1); font-weight: 400; }
  .top { display: flex; align-items: center; gap: 4px; margin-bottom: 4px; }
  .name { flex: 1; padding-left: 8px; font-weight: 600; }
  .grid { display: grid; grid-template-columns: repeat(7, 32px); }
  .weekday { padding: 4px 0; text-align: center; color: var(--muted); font-size: 0.8667rem; }
  .month button { height: 30px; min-width: 32px; padding: 0; border-color: transparent; background: none; text-align: center; font-variant-numeric: tabular-nums; }
  .month button:hover { background: var(--accent-wash); }
  .month .other { color: var(--muted); opacity: 0.6; }
  .month .today { font-weight: 600; color: var(--accent); }
  .month .chosen { background: var(--accent); color: #fff; opacity: 1; }
</style>
