<script lang="ts" module>
  /** What lies over the picture needs to know: how big the picture and the window are, and where a point of the picture (0 to 1) is in the window. */
  export interface Stage {
    stage: Size
    shown: Size
    point: (x: number, y: number) => { left: number; top: number }
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import { addressOf, sourceOf, type Viewable } from './viewer.js'
  import { clampView, fit, HOME, zoomAt, type Size, type View } from './zoom.js'

  type Item = Viewable & { sha256: string }
  // `over` lies on the picture and moves with it, `side` is a column beside it (`wide`: for a text) that is told which file is shown; `turnable`: the picture can be turned; `onpoint` gets a click on the picture (then a double click does not enlarge),
  // `onbeside` a click beside it, and says whether that was all; `onshow` is told which file it went on to.
  let { files, start, base, onclose, over, side, wide = false, turnable = false, onshow, onpoint, onbeside }: { files: Item[]; start: number; base?: string; onclose: () => void; over?: Snippet<[Stage]>; side?: Snippet<[Item]>; wide?: boolean; turnable?: boolean; onshow?: (file: Item) => void; onpoint?: (x: number, y: number, shown: Size) => void; onbeside?: () => boolean } = $props()

  // svelte-ignore state_referenced_locally
  let index = $state(start)
  const file = $derived(files[index])
  const source = $derived(sourceOf(file, base))

  // Addresses for the blobs of the current file; given back when the file changes.
  let previewUrl = $state<string>()
  let largeUrl = $state<string>()
  $effect(() => {
    const made: string[] = []
    const make = (blob: Blob) => {
      const url = URL.createObjectURL(blob)
      made.push(url)
      return url
    }
    previewUrl = source.preview instanceof Blob ? make(source.preview) : source.preview
    largeUrl = source.large instanceof Blob ? make(source.large) : source.large
    return () => made.forEach((url) => URL.revokeObjectURL(url))
  })

  let loaded = $state(false) // the large picture is there
  let failed = $state(false)
  $effect(() => {
    void largeUrl
    loaded = false
    failed = false
    view = HOME
    turn = 0
  })

  let stage = $state<Size>({ w: 800, h: 600 })
  let natural = $state<Size>() // the shape of the preview, if the entry does not tell
  const upright = $derived<Size>(source.width && source.height ? { w: source.width, h: source.height } : (natural ?? { w: 4, h: 3 }))
  let turn = $state(0) // degrees, clockwise; goes on past 360 so that it always turns the same way
  const lying = $derived(turn % 180 !== 0)
  const shape = $derived<Size>(lying ? { w: upright.h, h: upright.w } : upright)
  const shown = $derived(fit(stage, shape))

  let view = $state<View>(HOME)
  const apply = (next: View) => (view = clampView(next, stage, shown))
  // Points are measured from the middle of the window.
  let area: HTMLElement | undefined
  let frame: HTMLElement | undefined
  const placed = $derived<Stage>({
    stage,
    shown: { w: shown.w * view.z, h: shown.h * view.z },
    point: (x, y) => ({ left: stage.w / 2 + view.x + (x - 0.5) * shown.w * view.z, top: stage.h / 2 + view.y + (y - 0.5) * shown.h * view.z }),
  })
  const centered = (x: number, y: number) => {
    const box = area!.getBoundingClientRect()
    return { x: x - box.left - box.width / 2, y: y - box.top - box.height / 2 }
  }

  function onwheel(event: WheelEvent) {
    event.preventDefault()
    // A pinch on a trackpad arrives as a wheel with ctrlKey and small steps.
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015))
    view = zoomAt(view, factor, centered(event.clientX, event.clientY), stage, shown)
  }

  // One pointer moves the picture, two pointers pinch it.
  const pointers = new Map<number, { x: number; y: number }>()
  let last = 0 // distance of the two pointers
  let moved = false
  let from = { x: 0, y: 0 } // where the pointer went down: a hand that trembles has not moved the picture
  function onpointerdown(event: PointerEvent) {
    if ((event.target as Element).closest('button, a, input')) return
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size === 1) {
      moved = false
      from = { x: event.clientX, y: event.clientY }
    }
    if (pointers.size === 2) last = distance()
  }
  const distance = () => {
    const [a, b] = [...pointers.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  function onpointermove(event: PointerEvent) {
    const before = pointers.get(event.pointerId)
    if (!before) return
    const now = { x: event.clientX, y: event.clientY }
    pointers.set(event.pointerId, now)
    if (pointers.size === 1) {
      if (Math.hypot(now.x - from.x, now.y - from.y) > 3) moved = true
      apply({ ...view, x: view.x + now.x - before.x, y: view.y + now.y - before.y })
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      const size = distance()
      if (last > 0) view = zoomAt(view, size / last, centered((a.x + b.x) / 2, (a.y + b.y) / 2), stage, shown)
      last = size
      moved = true
    }
  }
  function onpointerup(event: PointerEvent) {
    pointers.delete(event.pointerId)
    last = 0
  }

  function click(event: MouseEvent) {
    if (moved) return
    const box = frame!.getBoundingClientRect()
    const [x, y] = [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height]
    // A click beside the picture closes; one that ended a move does not.
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) onpoint?.(x, y, placed.shown)
    else if (!onbeside?.()) onclose()
  }

  function toggle(event: MouseEvent) {
    if (onpoint) return
    view = view.z > 1 ? HOME : zoomAt(HOME, 2.5, centered(event.clientX, event.clientY), stage, shown)
  }

  const go = (step: number) => {
    const next = index + step
    if (next < 0 || next >= files.length) return
    index = next
    onshow?.(files[next])
  }
  const by = (factor: number) => (view = zoomAt(view, factor, { x: 0, y: 0 }, stage, shown))

  function onkeydown(event: KeyboardEvent) {
    const keys: Record<string, () => void> = {
      Escape: onclose,
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
      '+': () => by(1.4),
      '=': () => by(1.4),
      '-': () => by(1 / 1.4),
      '0': () => (view = HOME),
    }
    const action = keys[event.key]
    // What is typed in a field is no command.
    if (!action || (event.key !== 'Escape' && (event.target as Element | null)?.matches?.('input, textarea'))) return
    event.preventDefault()
    action()
  }

  // Focus goes in, and back to where it was.
  let dialog: HTMLElement | undefined
  $effect(() => {
    const before = document.activeElement as HTMLElement | null
    dialog?.focus()
    return () => before?.focus?.()
  })
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<div class="lightbox" role="dialog" aria-modal="true" aria-label={file.name} tabindex="-1" bind:this={dialog} onpointerdown={(event) => event.stopPropagation()} onclick={(event) => event.stopPropagation()}>
  <header>
    <span class="title">{file.name}</span>
    {#if files.length > 1}<span class="count">{index + 1} / {files.length}</span>{/if}
    <span class="spacer"></span>
    {#if source.original}<a href={source.original} target="_blank" rel="noopener">Original öffnen</a>{/if}
    <button onclick={onclose} aria-label="Schließen">×</button>
  </header>

  <div class="main">
  <div class="window">
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div
    class="area" class:marking={!!onpoint}
    bind:this={area}
    bind:clientWidth={stage.w}
    bind:clientHeight={stage.h}
    {onwheel}
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    onpointercancel={onpointerup}
    ondblclick={toggle}
    onclick={click}
  >
    <div class="frame" bind:this={frame} class:zoomed={view.z > 1} class:working={!!largeUrl && !loaded && !failed} style:width="{shown.w}px" style:height="{shown.h}px" style:transform="translate({view.x}px, {view.y}px) scale({view.z})">
      <div class="picture" style:width="{lying ? shown.h : shown.w}px" style:height="{lying ? shown.w : shown.h}px" style:transform="translate(-50%, -50%) rotate({turn}deg)">
      {#if previewUrl}
        <img src={previewUrl} alt="" draggable="false" onload={(event) => { const img = event.currentTarget as HTMLImageElement; if (!source.width) natural = { w: img.naturalWidth, h: img.naturalHeight } }} />
      {:else}
        <span class="none">Keine Vorschau</span>
      {/if}
      {#if largeUrl && !failed}
        <img class="large" class:loaded src={largeUrl} alt={file.name} draggable="false" onload={() => (loaded = true)} onerror={() => (failed = true)} />
      {/if}
      </div>
    </div>
    {#if failed}<span class="hint">Das große Bild ließ sich nicht laden.</span>{/if}
    {@render over?.(placed)}
  </div>

  {#if index > 0}<button class="step prev" onclick={() => go(-1)} aria-label="Vorherige Datei">‹</button>{/if}
  {#if index < files.length - 1}<button class="step next" onclick={() => go(1)} aria-label="Nächste Datei">›</button>{/if}

  <footer>
    <button onclick={() => by(1 / 1.4)} aria-label="Verkleinern">−</button>
    <button class="level" onclick={() => (view = HOME)} aria-label="Einpassen">{Math.round(view.z * 100)} %</button>
    <button onclick={() => by(1.4)} aria-label="Vergrößern">+</button>
    {#if turnable}<button class="turn" onclick={() => { turn += 90; view = HOME }} aria-label="Drehen">↻</button>{/if}
  </footer>
  </div>
  {#if side}<aside class:wide>{@render side(file)}</aside>{/if}
  </div>
</div>

<style>
  .lightbox { position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column; background: rgba(18, 18, 18, 0.94); color: #eee; outline: none; touch-action: none; }
  header { display: flex; align-items: center; gap: 12px; padding: 10px 14px; font-size: 0.85rem; }
  .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .count { color: #aaa; flex: none; }
  .spacer { flex: 1; }
  header a { color: #cfd8f6; flex: none; }
  button { border: 0; background: rgba(255, 255, 255, 0.12); color: inherit; font: inherit; cursor: pointer; border-radius: 999px; min-width: 2rem; height: 2rem; line-height: 1; }
  button:hover { background: rgba(255, 255, 255, 0.22); }
  header button { font-size: 1.3rem; }

  .main { flex: 1; min-height: 0; display: flex; }
  .window { position: relative; flex: 1; min-width: 0; display: flex; }
  aside { flex: none; box-sizing: border-box; width: 260px; overflow: auto; padding: 8px 16px 16px; font-size: 0.9333rem; touch-action: auto; }
  aside.wide { width: clamp(370px, 38%, 620px); }
  @media (max-width: 700px) {
    .main { flex-direction: column; }
    aside, aside.wide { width: auto; height: 34%; border-top: 1px solid rgba(255, 255, 255, 0.15); }
    aside.wide { height: 48%; }
  }
  .area { position: relative; flex: 1; min-height: 0; display: grid; place-items: center; overflow: hidden; cursor: grab; }
  .area.marking { cursor: crosshair; }
  .area:active { cursor: grabbing; }
  .frame { position: relative; flex: none; transform-origin: center; will-change: transform; background: #222; }
  .picture { position: absolute; top: 50%; left: 50%; }
  .frame img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; user-select: none; }
  .large { opacity: 0; transition: opacity 0.15s; }
  .large.loaded { opacity: 1; }
  .none { position: absolute; inset: 0; display: grid; place-items: center; color: #888; }
  .hint { position: absolute; bottom: 64px; left: 50%; transform: translateX(-50%); padding: 3px 12px; border-radius: 999px; background: rgba(0, 0, 0, 0.6); font-size: 0.78rem; pointer-events: none; }

  .step { position: absolute; top: 50%; transform: translateY(-50%); width: 2.6rem; height: 2.6rem; font-size: 1.8rem; padding-bottom: 4px; }
  .prev { left: 12px; }
  .next { right: 12px; }
  footer { position: absolute; bottom: 14px; left: 50%; transform: translateX(-50%); display: flex; gap: 4px; padding: 4px; border-radius: 999px; background: rgba(0, 0, 0, 0.55); }
  footer .level { min-width: 4rem; font-size: 0.8rem; }
</style>
