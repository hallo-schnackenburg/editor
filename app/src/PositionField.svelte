<script lang="ts">
  import TimeInput from './TimeInput.svelte'
  type EventPosition = { day: number | null; start: string; end?: string }
  let { value, weekday, onchange }: { value?: { day: number; start: string; end?: string }; weekday?: (day: number) => string | undefined; onchange: (position: EventPosition) => void } = $props()

  // Kept here, so that what is typed stays while the time is not complete.
  // svelte-ignore state_referenced_locally
  let day = $state<number | null>(value?.day ?? null)
  // svelte-ignore state_referenced_locally
  let start = $state(value?.start ?? '')
  // svelte-ignore state_referenced_locally
  let end = $state(value?.end ?? '')
  const emit = () => onchange({ day, start, ...(end ? { end } : {}) })

  // Changed from outside (the assistant filled it in): what the entry has is shown.
  $effect(() => {
    const position = value
    if (position && (position.day !== day || position.start !== start || (position.end ?? '') !== end)) {
      day = position.day
      start = position.start
      end = position.end ?? ''
    }
  })
  const name = $derived(typeof day === 'number' ? weekday?.(day) : undefined)
</script>

<div class="position">
  <input type="number" min="1" max="99" placeholder="Tag" aria-label="Tag" bind:value={day} oninput={emit} />
  {#if name}<span class="muted">{name}</span>{/if}
  <TimeInput label="Beginn" bind:value={start} oninput={emit} />
  <TimeInput label="Ende" bind:value={end} oninput={emit} />
</div>

<style>
  .position { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .position input[type='number'] { width: 5rem; }
</style>
