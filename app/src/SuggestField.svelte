<script lang="ts">
  import { flushSync } from 'svelte'
  import { matching } from './combo.js'
  import { noNewline } from './text.js'

  // One field for a choice with free entry: it takes any text and offers what is known already (the kinds of names, the titles of offices used so far).
  // What is typed counts at once; the list only saves typing. `text` is what stands in the field, `onpicked` runs after a choice from the list.
  // `action`: the last row of the list, set apart; it does something instead of being a text for the field.
  // `late`: what is typed counts only when the field is left (or Return is pressed), for a choice that other fields hang on.
  let { id: field, text: given, suggestions, label, placeholder = label, late = false, action, ontext, onpicked }: { action?: { label: string; run: () => void }; id?: string; late?: boolean; text: string; suggestions: readonly string[]; label: string; placeholder?: string; ontext: (text: string) => void; onpicked?: () => void } = $props()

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
  /** The rows and the action below them. */
  const count = $derived(rows.length + (action ? 1 : 0))
  const shown = $derived(open && count > 0)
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

  function choose(index: number) {
    if (index < rows.length) return pick(rows[index].value)
    draft = undefined
    open = false
    action?.run()
  }

  function key(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) show()
      if (count === 0) return
      event.preventDefault()
      active = event.key === 'ArrowDown' ? (active + 1) % count : (active <= 0 ? count : active) - 1
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && shown && active >= 0) {
      event.preventDefault()
      event.stopPropagation()
      choose(active)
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
    class="wrap chooses"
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
    <ul {id} class="choices" role="listbox" aria-label={label}>
      {#each rows as row, i (row.value)}
        <li id={`${id}-${i}`} role="option" aria-selected={i === active} class:active={i === active} class:current={row.value === text} onmousedown={(event) => { event.preventDefault(); pick(row.value) }} onmousemove={() => (active = i)}>{row.label}</li>
      {/each}
      {#if action}<li id={`${id}-${rows.length}`} class="action" class:first={rows.length === 0} role="option" aria-selected={active === rows.length} class:active={active === rows.length} onmousedown={(event) => { event.preventDefault(); choose(rows.length) }} onmousemove={() => (active = rows.length)}>{action.label}</li>{/if}
    </ul>
  {/if}
</div>

<style>
  .action:not(.first) { position: relative; margin-top: 9px; }
  .action:not(.first)::before { content: ''; position: absolute; left: 0; right: 0; top: -5px; border-top: 1px solid var(--line); }
  .suggest { position: relative; min-width: 0; }
  textarea { display: block; width: 100%; box-sizing: border-box; }
</style>
