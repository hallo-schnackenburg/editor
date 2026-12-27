<script lang="ts">
  import { tick } from 'svelte'

  /** What a field is for: a pale "?" beside its label, seen only while the pointer is on the field; the text shows while the pointer is on it (or after a tap). */
  let { text }: { text: string } = $props()

  /** Resting on it this long shows the text: passing over it does not. */
  const REST = 150
  const EDGE = 8

  let mark: HTMLElement | undefined
  let bubble = $state<HTMLElement>()
  let open = $state(false)
  let place = $state({ x: 0, y: 0 })
  let timer: ReturnType<typeof setTimeout> | undefined

  async function show() {
    open = true
    await tick()
    if (!mark || !bubble) return
    // In the top layer: no pane cuts it off. It stays within the window, above the mark when there is no room below.
    bubble.showPopover?.()
    const at = mark.getBoundingClientRect()
    const size = bubble.getBoundingClientRect()
    const below = at.bottom + 4
    place = {
      x: Math.max(EDGE, Math.min(at.left - 10, window.innerWidth - size.width - EDGE)),
      y: below + size.height + EDGE > window.innerHeight ? at.top - size.height - 4 : below,
    }
  }
  function enter() {
    clearTimeout(timer)
    timer = setTimeout(() => void show(), REST)
  }
  function leave() {
    clearTimeout(timer)
    open = false
  }
  $effect(() => () => clearTimeout(timer))
</script>

<svelte:window onscrollcapture={() => open && leave()} />

<!-- No stop for the Tab key: it goes from field to field. -->
<span class="help" role="img" aria-label={text} bind:this={mark} onpointerenter={enter} onpointerleave={leave}>?</span>
{#if open}<div class="bubble" popover="manual" aria-hidden="true" bind:this={bubble} style:left={`${place.x}px`} style:top={`${place.y}px`}>{text}</div>{/if}

<style>
  .help { flex: none; padding: 0 6px; color: var(--muted); opacity: 0; font-size: 0.8rem; font-weight: 400; cursor: help; user-select: none; }
  /* Only at the field under the pointer: one at every label is noise. Its room is kept, nothing moves. Without a pointer (touch) it is always there. */
  :global(.field:hover) .help { opacity: 0.7; }
  :global(.role:not(:hover)) .help { opacity: 0; }
  @media (hover: none) { .help, :global(.role:not(:hover)) .help { opacity: 0.55; } }
  :global(.field) .help:hover { opacity: 1; color: var(--accent); }
  .bubble { position: fixed; inset: auto; margin: 0; width: max-content; max-width: min(22rem, calc(100vw - 16px)); padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--paper); color: var(--ink); box-shadow: 0 6px 20px rgb(29 36 51 / 14%); font-size: 0.8667rem; font-weight: 400; line-height: 1.4; pointer-events: none; }
</style>
