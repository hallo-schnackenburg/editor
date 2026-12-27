<script lang="ts">
  import { untrack } from 'svelte'
  import { berlinLocal, fromBerlinLocal, isWhen } from '@editor/core'
  import DayInput from './DayInput.svelte'
  import TimeInput from './TimeInput.svelte'

  /** A moment: the day and the time of day in Germany, stored with its offset. A day without a time is its beginning; what is no day is passed on as it is, so that the entry says what is wrong. */
  let { id, value, onchange }: { id: string; value: string; onchange: (moment: string) => void } = $props()

  const split = (stored: string): [string, string] => {
    const local = /^\d{4}-\d{2}-\d{2}/.test(stored) && berlinLocal(stored)
    return local ? [local.slice(0, 10), local.slice(11, 16)] : [stored, '']
  }
  // svelte-ignore state_referenced_locally
  let [day, time] = $state(split(value))
  const moment = () => (isWhen(day) ? (fromBerlinLocal(`${day}T${time || '00:00'}`) ?? day) : day)
  const emit = () => onchange(moment())

  // Changed from outside: what the entry has is shown.
  $effect(() => {
    const now = value
    untrack(() => {
      if (now !== moment() && split(now).join() !== [day, time].join()) [day, time] = split(now)
    })
  })
</script>

<div class="moment">
  <DayInput {id} day value={day} onchange={(when) => { day = when; emit() }} />
  <TimeInput label="Uhrzeit" bind:value={time} oninput={emit} />
</div>

<style>
  .moment { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
</style>
