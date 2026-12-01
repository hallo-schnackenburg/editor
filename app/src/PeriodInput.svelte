<script lang="ts">
  import { periodText, readPeriod } from '@editor/core'

  let { value, onchange }: { value: string | undefined; onchange: (period: string | undefined) => void } = $props()

  /** What the person typed: it is read as a period (2022 bis heute, seit 2022, 2005–2012, 1970er) and kept as EDTF. */
  // svelte-ignore state_referenced_locally
  let text = $state(periodText(value))
  let invalid = $state(false)

  function input() {
    const read = readPeriod(text)
    invalid = text.trim() !== '' && read === undefined
    if (!invalid) onchange(read)
  }

  function done() {
    const read = readPeriod(text)
    if (read) { text = periodText(read); invalid = false }
  }

  /** Return takes the cursor out of the field (a text that is no period stays, marked). */
  function key(event: KeyboardEvent) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (!invalid) (event.currentTarget as HTMLInputElement).blur()
  }
</script>

<input class="period" class:invalid type="text" autocomplete="off" placeholder="Zeitraum" aria-label="Zeitraum" aria-invalid={invalid} bind:value={text} oninput={input} onblur={done} onkeydown={key} />

<style>
  .period { flex: 0 0 9rem; width: 9rem; }
  .invalid { border-color: var(--bad); color: var(--bad); }
</style>
