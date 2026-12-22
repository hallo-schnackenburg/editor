<script lang="ts">
  import { flushSync } from 'svelte'
  import { matching } from './combo.js'
  import { noNewline } from './text.js'

  // One field for a choice with free entry: it takes any text and offers what is known already (the kinds of names, the titles of offices used so far).
  // What is typed counts at once; the list only saves typing. `text` is what stands in the field, `onpicked` runs after a choice from the list.
  // `late`: what is typed counts only when the field is left (or Return is pressed), for a choice that other fields hang on.
  let { id: field, text: given, suggestions, label, placeholder = label, late = false, ontext, onpicked }: { id?: string; late?: boolean; text: string; suggestions: readonly string[]; label: string; placeholder?: string; ontext: (text: string) => void; onpicked?: () => void } = $props()

  let open = $state(false)
  /** What is typed and does not count yet. */
  let draft = $state<string>()
  const text = $derived(draft ?? given)
  function enter(value: string) {
    if (late) draft = value
    else ontext(value)
  }
  function settle() {
    if (draft === undefined) return
    const value = draft
    draft = undefined
    if (value !== given) ontext(value)
  }
  /** The row the arrow keys are on; none at first, so that Return never replaces what was typed. */
  let active = $state(-1)
  /** Something was typed since the field got the cursor: only then the list is narrowed. */
  let typed = $state(false)
  const rows = $derived(matching(suggestions.map((s) => ({ value: s, label: s })), typed ? text : '').filter((o) => !typed || o.label !== text.trim()))
  const shown = $derived(open && rows.length > 0)
  const id = `suggest-${Math.random().toString(36).slice(2, 8)}`

  /** The field got the cursor just now: its text is selected, so that typing replaces it; the next click sets the cursor. */
  let fresh = false

  function show() {
    open = true
    typed = false
    active = -1
  }

  function pick(value: string) {
    draft = undefined
    ontext(value)
    open = false
    onpicked?.()
  }

  function key(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) show()
      if (rows.length === 0) return
      event.preventDefault()
      active = event.key === 'ArrowDown' ? (active + 1) % rows.length : (active <= 0 ? rows.length : active) - 1
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && shown && active >= 0) {
      event.preventDefault()
      event.stopPropagation()
      pick(rows[active].value)
    } else if (event.key === 'Escape' && shown) {
      event.stopPropagation()
      open = false
    } else {
      if (event.key === 'Enter') settle()
      // The other fields are there before the cursor moves on to one of them.
      if (event.key === 'Tab') flushSync(settle)
      noNewline(event)
    }
  }
</script>

<div class="suggest">
  <textarea
    id={field}
    class="wrap"
    rows="1"
    role="combobox"
    autocomplete="off"
    aria-label={label}
    aria-expanded={shown}
    aria-controls={id}
    aria-autocomplete="list"
    {placeholder}
    value={text}
    oninput={(event) => {
      typed = true
      open = true
      active = -1
      enter(event.currentTarget.value)
    }}
    onfocus={(event) => { show(); fresh = true; event.currentTarget.select() }}
    onclick={(event) => {
      if (!open) show()
      if (fresh) event.currentTarget.select()
      fresh = false
    }}
    onblur={() => { open = false; settle() }}
    onkeydown={key}
  ></textarea>
  {#if shown}
    <ul {id} role="listbox" aria-label={label}>
      {#each rows as row, i (row.value)}
        <li id={`${id}-${i}`} role="option" aria-selected={i === active} class:active={i === active} class:current={row.value === text} onmousedown={(event) => { event.preventDefault(); pick(row.value) }} onmousemove={() => (active = i)}>{row.label}</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .suggest { position: relative; min-width: 0; }
  textarea { display: block; width: 100%; box-sizing: border-box; }
  ul { position: absolute; z-index: 20; top: 100%; left: 0; min-width: 100%; max-height: 260px; overflow: auto; margin: 2px 0 0; padding: 4px; list-style: none; background: var(--bg, white); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 4px 14px rgb(0 0 0 / 0.1); }
  li { padding: 4px 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
  li.active { background: var(--accent-wash); }
  li.current { font-weight: 600; }
</style>
