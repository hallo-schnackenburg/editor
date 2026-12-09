<script lang="ts">
  // A time of day as text: "16" is 16:00, "1630" and "16:30" are 16:30. The minutes start at 00, not at what the browser shows for an empty time field.
  let { value = $bindable(''), label, oninput }: { value?: string; label: string; oninput?: () => void } = $props()

  /** The time as hh:mm, if the text is one: with `loose` also an hour alone ("9") or three digits ("930"). */
  function parse(text: string, loose: boolean): string | undefined {
    const t = text.trim()
    let h: string | undefined
    let m = '00'
    let match: RegExpExecArray | null
    if ((match = /^(\d{1,2}):(\d{2})$/.exec(t))) [, h, m] = match
    else if ((match = /^(\d{2})(\d{2})$/.exec(t))) [, h, m] = match
    else if (loose && (match = /^(\d{1,2})$/.exec(t))) h = match[1]
    else if (loose && (match = /^(\d)(\d{2})$/.exec(t))) [, h, m] = match
    if (h === undefined || Number(h) > 23 || Number(m) > 59) return undefined
    return `${h.padStart(2, '0')}:${m}`
  }

  // svelte-ignore state_referenced_locally
  let text = $state(value)
  // svelte-ignore state_referenced_locally
  let last = value
  // Changed from outside: what the field has is shown.
  $effect(() => {
    if (value !== last) {
      last = value
      text = value
    }
  })
  function set(next: string) {
    if (next === value) return
    value = next
    last = next
    oninput?.()
  }
  function typed() {
    if (text.trim() === '') return set('')
    const complete = parse(text, false)
    if (complete) set(complete)
  }
  function settle() {
    const full = parse(text, true)
    if (full) {
      text = full
      set(full)
    }
  }
</script>

<input type="text" inputmode="numeric" autocomplete="off" placeholder="hh:mm" maxlength="5" aria-label={label} bind:value={text} oninput={typed} onblur={settle} onkeydown={(e) => e.key === 'Enter' && settle()} />

<style>
  input[type='text'] { width: 4.6rem; text-align: center; font-variant-numeric: tabular-nums; }
</style>
