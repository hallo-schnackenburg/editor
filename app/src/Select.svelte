<script lang="ts" generics="T extends string">
  import { tick } from 'svelte'

  // A choice among a few known values, instead of the select box of the system: the field and its list look like those of the fields that search (Combobox, SuggestField).
  // `look`: `bare` is a word in a header, `small` a field in a dense list.
  let { id, value, options, label, look, onchange }: { id?: string; value: T; options: readonly { value: T; label: string }[]; label?: string; look?: 'bare' | 'small'; onchange: (value: T) => void } = $props()

  const EDGE = 8
  /** Letters typed within this time belong together. */
  const PAUSE = 700

  let field: HTMLButtonElement | undefined = $state()
  let list: HTMLUListElement | undefined = $state()
  let open = $state(false)
  let active = $state(0)
  let place = $state({ x: 0, y: 0, width: 0 })
  let typed = ''
  let last = 0

  const at = $derived(options.findIndex((o) => o.value === value))
  const listId = `select-${Math.random().toString(36).slice(2, 8)}`

  async function show() {
    active = Math.max(0, at)
    open = true
    await tick()
    if (!field || !list) return
    // In the top layer: no pane cuts it off. It stays within the window, above the field when there is no room below.
    list.showPopover?.()
    const box = field.getBoundingClientRect()
    place = { ...place, width: box.width }
    await tick()
    if (!list) return
    const size = list.getBoundingClientRect()
    const below = box.bottom + 2
    place = {
      x: Math.max(EDGE, Math.min(box.left, window.innerWidth - size.width - EDGE)),
      y: below + size.height + EDGE > window.innerHeight && box.top - size.height - 2 >= EDGE ? box.top - size.height - 2 : below,
      width: box.width,
    }
    reveal()
  }
  const reveal = () => void tick().then(() => list?.children[active]?.scrollIntoView?.({ block: 'nearest' }))

  function toggle() {
    // Safari gives a button no focus on a click.
    field?.focus()
    if (open) open = false
    else void show()
  }

  function pick(index: number) {
    open = false
    const option = options[index]
    if (option && option.value !== value) onchange(option.value)
  }

  /** The option that begins with what was typed; the same letter again goes on to the next one. */
  function find(letter: string, from: number): number {
    const now = Date.now()
    typed = now - last > PAUSE ? letter : typed + letter
    last = now
    const same = [...typed].every((c) => c === typed[0])
    const word = (same ? typed[0] : typed).toLocaleLowerCase('de')
    const start = same ? from + 1 : from
    for (let n = 0; n < options.length; n++) {
      const index = (start + n + options.length) % options.length
      if (options[index].label.toLocaleLowerCase('de').startsWith(word)) return index
    }
    return -1
  }

  function key(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const step = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: options.length - 1 }[event.key]
    if (step !== undefined) {
      if (!open && (event.key === 'Home' || event.key === 'End')) return
      event.preventDefault()
      if (!open) return void show()
      active = Math.max(0, Math.min(options.length - 1, step))
      reveal()
    } else if (event.key === 'Enter' || (event.key === ' ' && Date.now() - last > PAUSE)) {
      event.preventDefault()
      event.stopPropagation()
      if (open) pick(active)
      else void show()
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      open = false
    } else if (event.key.length === 1) {
      event.preventDefault()
      const index = find(event.key, open ? active : at)
      if (index < 0) return
      if (open) {
        active = index
        reveal()
      } else pick(index)
    }
  }
</script>

<svelte:window onscrollcapture={(event) => { if (open && event.target !== list) open = false }} onresize={() => (open = false)} />

<button
  bind:this={field}
  {id}
  type="button"
  class={['select', look, look !== 'bare' && 'chooses']}
  role="combobox"
  aria-label={label}
  aria-haspopup="listbox"
  aria-expanded={open}
  aria-controls={listId}
  onclick={toggle}
  onblur={() => (open = false)}
  onkeydown={key}
>
  <!-- All of them lie on each other, so that the field is as wide as the longest and never changes. -->
  {#each options as option (option.value)}<span class:shown={option.value === value} aria-hidden={option.value === value ? undefined : 'true'}>{option.label}</span>{/each}
  {#if at < 0}<span class="shown">{value || '–'}</span>{/if}
</button>
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
  <ul bind:this={list} id={listId} class="choices" class:dense={look !== undefined} role="listbox" aria-label={label} popover="manual" style:left={`${place.x}px`} style:top={`${place.y}px`} style:min-width={`${place.width}px`} onmousedown={(event) => event.preventDefault()} onclick={(event) => event.preventDefault()}>
    {#each options as option, i (option.value)}
      <li role="option" aria-selected={option.value === value} class:active={i === active} class:current={option.value === value} onmousemove={() => (active = i)} onclick={() => pick(i)}>{option.label}</li>
    {/each}
  </ul>
{/if}

<style>
  .select { display: inline-grid; max-width: 100%; padding: 6px 9px; background-color: var(--paper); text-align: left; font-weight: 400; }
  .select:hover:not(:disabled) { border-color: var(--line); }
  .select:focus, .select:focus:hover:not(:disabled) { outline: 2px solid var(--accent-wash); border-color: var(--accent); }
  .select > span { grid-area: 1 / 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; visibility: hidden; }
  .select > .shown { visibility: visible; }
  .select.chooses { padding-right: 28px; }
  .small { padding: 1px 6px; font-size: 0.8rem; }
  .small.chooses { padding-right: 22px; background-position: right 5px center; }
  .bare { flex: none; padding: 2px 4px; border-color: transparent; border-radius: 4px; background: transparent; color: #666; font-size: 0.78rem; }
  .bare:hover:not(:disabled) { border-color: transparent; background: var(--wash); }
  /* The list hangs in the top layer, at the place of the field. */
  .choices { position: fixed; inset: auto; margin: 0; max-width: calc(100vw - 16px); color: var(--ink); font-weight: 400; }
  .dense { font-size: 0.8667rem; }
</style>
