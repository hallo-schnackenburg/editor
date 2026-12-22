<script lang="ts">
  import { matching } from './combo.js'
  import { noNewline } from './text.js'

  // One field for a choice with free entry: it takes any text and offers what is known already (the kinds of names, the titles of offices used so far).
  // What is typed counts at once; the list only saves typing. `text` is what stands in the field, `onpicked` runs after a choice from the list.
  let { text, suggestions, label, placeholder = label, ontext, onpicked }: { text: string; suggestions: readonly string[]; label: string; placeholder?: string; ontext: (text: string) => void; onpicked?: () => void } = $props()

  let open = $state(false)
  /** The row the arrow keys are on; none at first, so that Return never replaces what was typed. */
  let active = $state(-1)
  /** Something was typed since the field got the cursor: only then the list is narrowed. */
  let typed = $state(false)
  const rows = $derived(matching(suggestions.map((s) => ({ value: s, label: s })), typed ? text : '').filter((o) => !typed || o.label !== text.trim()))
  const shown = $derived(open && rows.length > 0)
  const id = `suggest-${Math.random().toString(36).slice(2, 8)}`

  function show() {
    open = true
    typed = false
    active = -1
  }

  function pick(value: string) {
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
    } else noNewline(event)
  }
</script>

<div class="suggest">
  <textarea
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
      ontext(event.currentTarget.value)
    }}
    onfocus={show}
    onclick={() => !open && show()}
    onblur={() => (open = false)}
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
