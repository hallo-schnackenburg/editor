<script lang="ts">
  import { listed, type Option } from './combo.js'

  // A text field that searches its options and shows them in a dropdown (instead of a select box). `value` is the chosen one (a field with
  // one choice); without it the field is for adding: the choice is handed on and the field is empty again. `onleave` gets what was typed and not chosen.
  // `quiet`: nothing is listed, and so nothing can be taken by mistake, before something is typed.
  let { options, value, placeholder = '', label, empty, onpick, creates, onleave, quiet = false }: { options: Option[]; value?: string; placeholder?: string; label: string; empty?: string; onpick: (value: string) => void; creates?: (query: string) => { label: string; run: () => void }[]; onleave?: (query: string) => void; quiet?: boolean } = $props()

  let query = $state('')
  let open = $state(false)
  let active = $state(0)
  let input: HTMLInputElement | undefined = $state()

  const chosen = $derived(value === undefined ? undefined : options.find((o) => o.value === value))
  const rows = $derived(listed(options, query))
  const count = $derived(rows.filter((r) => 'option' in r).length)
  const flat = $derived(rows.flatMap((r) => ('option' in r ? [r.option] : [])))
  // What can be made of the query when it is not there yet: listed after the options and counted with them for the keyboard.
  const made = $derived(creates?.(query) ?? [])
  const total = $derived(flat.length + made.length)

  function make(item: { run: () => void } | undefined) {
    if (!item) return
    query = ''
    open = false
    item.run()
    input?.blur()
  }

  function show() {
    open = true
    active = 0
  }

  function pick(option: Option | undefined) {
    if (!option) return
    query = ''
    open = false
    onpick(option.value)
    input?.blur()
  }

  function key(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) return show()
      active = total === 0 ? 0 : (active + (event.key === 'ArrowDown' ? 1 : -1) + total) % total
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter') {
      if (open) {
        event.preventDefault()
        if (active < flat.length) pick(flat[active])
        else make(made[active - flat.length])
      }
    } else if (event.key === 'Escape') {
      if (open) event.stopPropagation()
      open = false
      query = ''
    }
  }

  const id = `combo-${Math.random().toString(36).slice(2, 8)}`
</script>

<div class="combo">
  <input
    bind:this={input}
    type="text"
    role="combobox"
    aria-label={label}
    aria-expanded={open}
    aria-controls={id}
    autocomplete="off"
    placeholder={open ? '' : (chosen?.label ?? placeholder)}
    value={open ? query : (chosen?.label ?? '')}
    oninput={(event) => {
      query = event.currentTarget.value
      open = !quiet || query.trim() !== ''
      active = 0
    }}
    onfocus={() => !quiet && show()}
    onclick={() => !quiet && !open && show()}
    onblur={() => {
      const left = query.trim()
      open = false
      query = ''
      if (left) onleave?.(left)
    }}
    onkeydown={key}
  />
  {#if open}
    <ul {id} role="listbox">
      {#if empty !== undefined && query === ''}
        <li role="option" aria-selected={value === ''} class="plain" onmousedown={(event) => { event.preventDefault(); onpick(''); open = false; input?.blur() }}>{empty}</li>
      {/if}
      {#each rows as row}
        {#if 'heading' in row}
          <li class="heading" role="presentation">{row.heading}</li>
        {:else}
          <li id={`${id}-${row.index}`} role="option" aria-selected={row.index === active} class:active={row.index === active} class:current={row.option.value === value} onmousedown={(event) => { event.preventDefault(); pick(row.option) }} onmousemove={() => (active = row.index)}>{row.option.label}</li>
        {/if}
      {:else}
        {#if made.length === 0}<li class="none">Nichts gefunden</li>{/if}
      {/each}
      {#each made as item, n}
        <li id={`${id}-${flat.length + n}`} role="option" aria-selected={flat.length + n === active} class="create" class:active={flat.length + n === active} onmousedown={(event) => { event.preventDefault(); make(item) }} onmousemove={() => (active = flat.length + n)}>{item.label}</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .combo { position: relative; display: inline-block; min-width: 14rem; }
  input { width: 100%; box-sizing: border-box; }
  ul { position: absolute; z-index: 20; top: 100%; left: 0; min-width: 100%; max-height: 260px; overflow: auto; margin: 2px 0 0; padding: 4px; list-style: none; background: var(--bg, white); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 4px 14px rgb(0 0 0 / 0.1); }
  li { padding: 4px 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
  li.active { background: var(--accent-wash); }
  li.current { font-weight: 600; }
  li.heading { cursor: default; color: var(--muted); font-size: 0.8rem; padding-top: 8px; }
  li.none, li.plain { color: var(--muted); }
  li.none { cursor: default; }
  li.create { color: var(--accent); }
</style>
