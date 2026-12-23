<script lang="ts">
  import type { Region, Value } from '@editor/core'
  import { tick } from 'svelte'
  import Lightbox, { type Stage } from './Lightbox.svelte'
  import RefField from './RefField.svelte'
  import { idOf, titleOf, type Entry } from './logic.js'
  import { beside, circle, markAt, markKey, rowName, rowsOf, shifted } from './marks.js'
  import type { Tile } from './pictures.svelte.js'

  // The picture in full size with a circle on every marked face, and beside it the list of who is to be seen, row by row. A click on a face marks it
  // and asks for the name; a circle is moved by its middle and made bigger or smaller by its edge. Without `onchange` it is only for looking.
  let { tile, base, value, entries, onchange, onclose }: { tile: Tile; base?: string; value: Value[]; entries: Entry[]; onchange?: (value: Value[]) => void; onclose: () => void } = $props()

  const PANEL = { w: 264, h: 270 }

  const titles = $derived(new Map(entries.map((e) => [idOf(e), titleOf(e)])))
  const nameOf = (v: Value) => (v.value === 'other' ? (v.label ?? '') : v.value === 'unknown' ? 'Unbekannt' : (titles.get(v.value) ?? `${v.value} (fehlt)`))
  const leads = (v: Value) => v.value !== 'other' && v.value !== 'unknown'
  const sorted = $derived(rowsOf(value))
  const marks = $derived(sorted.rows.flat())

  /** The mark whose name is asked for, and the one the pointer is on (in the picture or in the list). */
  let current = $state<string>()
  let over = $state<string>()
  /** Somebody without a place yet, who gets it with the next click. */
  let placing = $state<string>()
  /** Made just now: Escape takes it back. */
  let fresh = false
  let lastSize: Region | undefined
  const chosen = $derived(value.find((v) => markKey(v) === current))
  const others = $derived(value.filter((v) => v !== chosen).map((v) => v.value))

  let panel: HTMLElement | undefined = $state()
  async function ask(key: string, made = false) {
    current = key
    fresh = made
    placing = undefined
    await tick()
    panel?.querySelector('input')?.focus()
  }
  const change = (key: string, make: (v: Value) => Value | undefined) => onchange?.(value.flatMap((v) => (markKey(v) === key ? (make(v) ?? []) : [v])))

  /** Letting go of a circle is a click on the picture for the browser, as the circle is made anew at its new place: that one marks nobody. */
  let dragged = false
  function mark(x: number, y: number, shown: { w: number; h: number }) {
    if (dragged) return
    const at = markAt(x, y, shown, lastSize ?? marks.at(-1)?.at)
    const key = placing
    placing = undefined
    if (key) return change(key, (v) => ({ ...v, at }))
    const made: Value = { value: 'unknown', at }
    if (value.some((v) => markKey(v) === markKey(made))) return
    onchange?.([...value, made])
    void ask(markKey(made), true)
  }
  /** Who it is. The sources and the note stay with somebody unknown who gets a name; else they were said about the one before. */
  function name(said: Pick<Value, 'value' | 'label'>) {
    if (current) change(current, (v) => (v.value === 'unknown' ? { ...v, ...said } : { ...said, ...(v.at ? { at: v.at } : {}) }))
    current = undefined
  }
  function remove(key: string) {
    if (current === key) current = undefined
    if (placing === key) placing = undefined
    change(key, () => undefined)
  }
  function escape() {
    if (current && fresh) remove(current)
    current = undefined
  }

  /** A circle that is being moved or resized: it follows the pointer here, the entry gets it at the end. */
  let drag = $state<{ key: string; from: { x: number; y: number }; was: Region; at: Region; size: boolean; moved: boolean }>()
  function down(event: PointerEvent, v: Value, size = false) {
    event.stopPropagation()
    if (!onchange || event.button !== 0) return
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    drag = { key: markKey(v), from: { x: event.clientX, y: event.clientY }, was: v.at!, at: v.at!, size, moved: false }
  }
  function move(event: PointerEvent, stage: Stage) {
    if (!drag) return
    event.stopPropagation()
    const [dx, dy] = [event.clientX - drag.from.x, event.clientY - drag.from.y]
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    const grown = drag.was.w * stage.shown.w + Math.SQRT2 * (dx + dy)
    drag.at = drag.size ? circle(drag.was.x, drag.was.y, grown, stage.shown) : shifted(drag.was, dx, dy, stage.shown)
  }
  function up(event: PointerEvent) {
    if (!drag) return
    event.stopPropagation()
    const { key, at, moved, size } = drag
    drag = undefined
    if (moved) {
      dragged = true
      lastSize = at
      const next = markKey({ value: '', at })
      if (next !== key && value.some((v) => markKey(v) === next)) return
      change(key, (v) => ({ ...v, at }))
      if (current === key) current = next
    } else if (!size) void ask(key)
  }
  const boxOf = (at: Region, stage: Stage) => {
    const [width, height] = [at.w * stage.shown.w, at.h * stage.shown.h]
    const middle = stage.point(at.x, at.y)
    return { left: middle.left - width / 2, top: middle.top - height / 2, width, height }
  }
</script>

<svelte:window onpointerdowncapture={() => (dragged = false)} />

{#snippet circles(stage: Stage)}
  {#each marks as v (markKey(v))}
    {@const key = markKey(v)}
    {@const box = boxOf(drag?.key === key ? drag.at : v.at!, stage)}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="mark" class:on={current === key || over === key} class:unknown={v.value === 'unknown'} style:left="{box.left}px" style:top="{box.top}px" style:width="{box.width}px" style:height="{box.height}px" onpointerenter={() => (over = key)} onpointerleave={() => (over = undefined)}>
      <button type="button" class="ring" class:fixed={!onchange} aria-label={nameOf(v)} onpointerdown={(event) => down(event, v)} onpointermove={(event) => move(event, stage)} onpointerup={up} onpointercancel={() => (drag = undefined)} onclick={(event) => { event.stopPropagation(); if (onchange && event.detail === 0) void ask(key) }}></button>
      {#if onchange && (current === key || over === key)}<span class="grip" aria-hidden="true" onpointerdown={(event) => down(event, v, true)} onpointermove={(event) => move(event, stage)} onpointerup={up} onpointercancel={() => (drag = undefined)}></span>{/if}
      {#if over === key && current !== key}<span class="name">{nameOf(v)}</span>{/if}
    </div>
  {/each}
  {#if chosen?.at && !drag}
    {@const place = beside(boxOf(chosen.at, stage), { w: Math.min(PANEL.w, stage.stage.w - 16), h: PANEL.h }, stage.stage)}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <div class="panel" bind:this={panel} style:left="{place.left}px" style:top="{place.top}px" style:width="{Math.min(PANEL.w, stage.stage.w - 16)}px" onpointerdown={(event) => event.stopPropagation()} onclick={(event) => event.stopPropagation()} ondblclick={(event) => event.stopPropagation()} onwheel={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); escape() } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.target.value) { event.preventDefault(); current = undefined } }}>
      {#key current}
        <RefField value={[]} quiet textNote="nur als Name" targets={['person']} {entries} exclude={others} placeholder={chosen.value === 'unknown' ? 'Name' : nameOf(chosen)} ontext={(label) => name({ value: 'other', label })} onchange={(ids) => name({ value: ids[0] })} />
      {/key}
      {#if chosen.value !== 'unknown'}<button type="button" class="plain" onclick={() => name({ value: 'unknown' })}>Unbekannt</button>{/if}
    </div>
  {/if}
{/snippet}

{#snippet person(v: Value)}
  {@const key = markKey(v)}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <li class:on={current === key || over === key || placing === key} onpointerenter={() => (over = key)} onpointerleave={() => (over = undefined)}>
    {#if onchange}
      <button type="button" class="who" class:unknown={v.value === 'unknown'} class:person={leads(v)} onclick={() => (v.at ? void ask(key) : (placing = placing === key ? undefined : key))}>{nameOf(v)}</button>
      {#if v.value === 'other'}<small>nur Name</small>{/if}
      <button type="button" class="remove" title="Entfernen" aria-label="{nameOf(v)} entfernen" onclick={() => remove(key)}>×</button>
    {:else}
      <span class="who" class:unknown={v.value === 'unknown'}>{nameOf(v)}</span>
    {/if}
  </li>
{/snippet}

{#snippet list()}
  <h2>Abgebildet</h2>
  {#each sorted.rows as row, n}
    <h3>{rowName(n, sorted.rows.length)}</h3>
    <ul>{#each row as v (markKey(v))}{@render person(v)}{/each}</ul>
  {/each}
  {#if sorted.loose.length > 0}
    {#if sorted.rows.length > 0}<h3>Ohne Stelle im Bild</h3>{/if}
    <ul>{#each sorted.loose as v (markKey(v))}{@render person(v)}{/each}</ul>
  {/if}
{/snippet}

<Lightbox files={[tile]} start={0} {base} {onclose} over={circles} side={list} onpoint={onchange && mark} onbeside={() => { if (dragged) return true; if (!current) return false; current = undefined; return true }} />

<style>
  .mark { position: absolute; }
  .ring { position: absolute; inset: 0; box-sizing: border-box; width: 100%; height: 100%; min-width: 0; padding: 0; border: 2px solid #fff; border-radius: 50%; background: transparent; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(0, 0, 0, 0.35); cursor: move; touch-action: none; }
  .ring.fixed { cursor: default; }
  .unknown .ring { border-style: dashed; }
  .on .ring, .ring:focus-visible { border-color: #ffc53d; outline: none; }
  /* The edge at the lower right: small to see, big enough to take hold of. */
  .grip { position: absolute; right: 14.6%; bottom: 14.6%; width: 24px; height: 24px; transform: translate(50%, 50%); cursor: nwse-resize; touch-action: none; }
  .grip::after { content: ''; position: absolute; inset: 7px; border-radius: 50%; background: #ffc53d; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55); }
  .name { position: absolute; top: calc(100% + 4px); left: 50%; z-index: 1; transform: translateX(-50%); padding: 2px 8px; border-radius: 4px; background: rgba(0, 0, 0, 0.78); color: #fff; font-size: 0.8rem; white-space: nowrap; pointer-events: none; }
  .panel { position: absolute; z-index: 2; box-sizing: border-box; display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 8px; background: var(--paper); color: var(--ink, #222); box-shadow: 0 6px 24px rgba(0, 0, 0, 0.4); cursor: default; touch-action: auto; }
  .panel :global(.combo) { display: block; width: 100%; min-width: 0; }
  .panel :global(.chips) { display: block; }
  .panel :global(.combo ul) { position: static; max-height: 180px; border: 0; padding: 0; margin-top: 6px; box-shadow: none; }
  .panel :global(li) { overflow: hidden; text-overflow: ellipsis; }
  .plain { align-self: flex-start; }

  h2 { margin: 0 0 4px; font-size: 1rem; }
  h3 { margin: 14px 0 2px; font-size: 0.8rem; font-weight: 400; color: #aaa; }
  ul { margin: 0; padding: 0; list-style: none; }
  li { display: flex; align-items: center; min-height: 2rem; margin: 0 -8px; padding: 0 0 0 8px; border-radius: 6px; }
  li.on { background: rgba(255, 255, 255, 0.12); }
  .who { flex: 1; min-width: 0; padding: 4px 0; border: 0; border-radius: 0; background: none; color: inherit; font: inherit; text-align: left; overflow-wrap: anywhere; }
  button.who { cursor: pointer; }
  .who.unknown, small { color: #aaa; }
  .who.person { color: #a9c0ff; }
  small { flex: none; margin-left: 8px; }
  .remove { flex: none; width: 2rem; height: 2rem; padding: 0; border: 0; background: none; color: #aaa; font-size: 1.1rem; line-height: 1; cursor: pointer; }
  .remove:hover { color: #fff; }
</style>
