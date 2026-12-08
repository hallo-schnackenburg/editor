<script lang="ts">
  import TimeInput from './TimeInput.svelte'
  type Within = { day: number | null; start: string; end?: string }
  let { value, weekday, onchange }: { value?: { day: number; start: string; end?: string }; weekday?: (day: number) => string | undefined; onchange: (within: Within) => void } = $props()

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
    const within = value
    if (within && (within.day !== day || within.start !== start || (within.end ?? '') !== end)) {
      day = within.day
      start = within.start
      end = within.end ?? ''
    }
  })
  const name = $derived(typeof day === 'number' ? weekday?.(day) : undefined)
</script>

<div class="within">
  <input type="number" min="1" max="99" placeholder="Tag" aria-label="Tag" bind:value={day} oninput={emit} />
  {#if name}<span class="muted">{name}</span>{/if}
  <TimeInput label="Beginn" bind:value={start} oninput={emit} />
  <TimeInput label="Ende" bind:value={end} oninput={emit} />
</div>

<style>
  .within { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .within input[type='number'] { width: 5rem; }
</style>
