<script lang="ts">
  import { LINE_END } from '@editor/core'
  import { tick } from 'svelte'
  import LineEnds from './LineEnds.svelte'
  import { confirmed, edited, parseMarked, piecesOf, replaced, stopsOf, writeMarked, type Marked, type Stop } from './marked.js'

  // A transcript to correct: the words that are not certain are coloured, one after the other is looked at. Return says that the selected ones are
  // right, typing replaces them, Tab goes to the next, Shift+Return puts in the end of an original line. The colours lie under a transparent text field that has the very same text.
  let { text, readonly = false, onchange, ondone }: { text: string; readonly?: boolean; onchange: (text: string) => void; ondone?: () => void } = $props()

  // svelte-ignore state_referenced_locally
  let marked = $state.raw<Marked>(parseMarked(text))
  // svelte-ignore state_referenced_locally
  let told = text // what was last given out, or came in
  $effect(() => {
    if (text.trimEnd() === told.trimEnd()) return
    told = text
    marked = parseMarked(text)
    past = []
    future = []
    chosen = undefined
    if (text) void begin()
  })

  const pieces = $derived(piecesOf(marked))
  const stops = $derived(stopsOf(marked))
  let field: HTMLTextAreaElement
  let under: HTMLElement
  /** The place that is looked at, by its start; the word is selected then. */
  let chosen = $state<number>()
  const stop = $derived(stops.find((s) => s.from === chosen))
  let row = $state(0) // 0: the word as it stands, 1: the other reading
  let spot = $state({ left: 0, top: 0 })
  let fixing = false // a word is being replaced: Return goes on then
  let typing = 0 // when the last letter was typed: what is typed in one go is undone in one go

  type Step = { marked: Marked; from: number; to: number }
  let past: Step[] = []
  let future: Step[] = []
  const here = (from = field.selectionStart, to = field.selectionEnd): Step => ({ marked, from, to })

  function take(next: Marked, before: Step = here()) {
    past.push(before)
    future = []
    show(next)
  }
  function show(next: Marked) {
    marked = next
    told = writeMarked(next)
    onchange(told)
  }
  /** Puts the text into the field at once, so that the selection can be set. */
  function select(from: number, to: number) {
    if (field.value !== marked.text) field.value = marked.text
    field.focus({ preventScroll: true })
    field.setSelectionRange(from, to)
  }

  function choose(next: Stop | undefined) {
    fixing = false
    row = 0
    chosen = next?.from
    if (!next) return
    select(next.from, next.to)
    void place(next.from)
  }
  /** Brings the word into view and the other reading below it. */
  async function place(from: number) {
    await tick()
    const word = under?.querySelector<HTMLElement>(`[data-at="${from}"]`)
    if (!word) return
    word.scrollIntoView?.({ block: 'nearest' })
    spot = { left: Math.max(0, Math.min(word.offsetLeft, under.clientWidth - 160)), top: word.offsetTop + word.offsetHeight }
  }

  /** On to the next place after `at`; behind the last one what is still in doubt before it, then `ondone`. */
  function next(at: number) {
    const found = stopsOf(marked)
    const to = found.find((s) => s.from >= at) ?? found.find((s) => !s.gap)
    if (to) return choose(to)
    choose(undefined)
    select(at, at)
    ondone?.()
  }

  function accept() {
    typing = 0
    const [from, to] = [field.selectionStart, field.selectionEnd]
    if (stop?.other && row === 1) {
      const { other } = stop
      take(replaced(marked, stop.from, stop.to, other))
      return next(from + other.length)
    }
    const sure = confirmed(marked, from, to)
    if (sure.marks.length !== marked.marks.length) take(sure)
    next(to)
  }

  /** The end of a line of the original, where the cursor is: between two words, or within one. */
  function endLine() {
    typing = 0
    const { text } = marked
    let [from, to] = [field.selectionStart, field.selectionEnd]
    while (/[ \t]/.test(text[from - 1] ?? '')) from--
    while (/[ \t]/.test(text[to] ?? '')) to++
    const sign = from === to && /\p{L}/u.test(text[from - 1] ?? '') && /\p{L}/u.test(text[to] ?? '') ? LINE_END : ` ${LINE_END} `
    take(edited(marked, text.slice(0, from) + sign + text.slice(to)))
    chosen = undefined
    select(from + sign.length, from + sign.length)
  }

  function step(back: boolean) {
    const [from, to] = back ? [future, past] : [past, future]
    const last = from.pop()
    if (!last) return
    to.push(here())
    show(last.marked)
    choose(undefined)
    typing = 0
    void tick().then(() => { select(last.from, last.to); look() })
  }

  function oninput() {
    const before = here(Math.min(field.selectionStart, marked.text.length), Math.min(field.selectionStart, marked.text.length))
    const now = Date.now()
    const after = edited(marked, field.value)
    if (chosen !== undefined) {
      fixing = !stopsOf(after).some((s) => s.from === chosen)
      before.from = stop?.from ?? before.from
      before.to = stop?.to ?? before.to
    }
    if (now - typing < 900 && chosen === undefined && past.length > 0) {
      future = []
      show(after)
    } else take(after, before)
    typing = now
    chosen = undefined
  }

  /** A selection that is just one place, or a click into one, looks at it. */
  function look() {
    const [from, to] = [field.selectionStart, field.selectionEnd]
    const found = stops.find((s) => s.from === from && s.to === to)
    if (found?.from !== chosen) { chosen = found?.from; row = 0 }
    if (found) void place(found.from)
  }
  function onclick() {
    fixing = false
    typing = 0
    const [from, to] = [field.selectionStart, field.selectionEnd]
    const found = from === to && !readonly ? stops.find((s) => s.from <= from && from <= s.to) : undefined
    // A second click into the chosen word puts the cursor there.
    if (found && found.from !== chosen) choose(found)
    else look()
  }

  function onkeydown(event: KeyboardEvent) {
    if (readonly || event.isComposing) return
    const { key } = event
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey
    const act = (work: () => void) => { event.preventDefault(); work() }
    if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'z') return act(() => step(event.shiftKey))
    if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'y') return act(() => step(true))
    if (!plain) return
    const [from, to] = [field.selectionStart, field.selectionEnd]
    if (key === 'Enter' && event.shiftKey) act(endLine)
    else if (key === 'Enter') {
      if (from !== to && stops.some((s) => s.from < to && s.to > from)) act(accept)
      else if (fixing) act(() => next(to))
    } else if (key === 'Tab') {
      const found = event.shiftKey ? stops.filter((s) => s.to <= from && s.from !== chosen).at(-1) : stops.find((s) => s.from >= to && s.from !== chosen)
      if (found) act(() => choose(found))
    } else if ((key === 'ArrowDown' || key === 'ArrowUp') && !event.shiftKey && stop?.other) act(() => (row = key === 'ArrowDown' ? 1 : 0))
    else if (/^(Arrow|Home|End|Page)/.test(key)) fixing = false
  }
  function onkeyup(event: KeyboardEvent) {
    if (/^(Arrow|Home|End|Page)/.test(event.key)) look()
  }

  /** The first place that is not certain is looked at when the text is opened. */
  async function begin() {
    await tick()
    const first = stopsOf(marked).find((s) => !s.gap)
    if (first && !readonly) choose(first)
  }
  $effect(() => { void begin() })

  export function confirmAll() {
    take(confirmed(marked, 0, marked.text.length))
    choose(undefined)
    ondone?.()
  }
</script>

<div class="sheet">
  <div class="page">
    <div class="under" aria-hidden="true" bind:this={under}>{#each pieces as piece (piece.at)}{#if piece.kind}<span class={piece.kind} class:chosen={piece.at === chosen} data-at={piece.at}><LineEnds text={piece.text} roomy /></span>{:else}<LineEnds text={piece.text} roomy />{/if}{/each}{'\n'}</div>
    <textarea bind:this={field} aria-label="Abschrift" spellcheck="false" {readonly} value={marked.text} {oninput} {onclick} {onkeydown} {onkeyup} onblur={() => (fixing = false)}></textarea>
    {#if stop?.other && !readonly}
      <ul role="listbox" aria-label="Lesarten" style:left="{spot.left}px" style:top="{spot.top}px">
        {#each [marked.text.slice(stop.from, stop.to), stop.other] as word, n (n)}
          <li role="option" aria-selected={row === n} class:active={row === n} onmousedown={(event) => { event.preventDefault(); row = n; accept() }} onmousemove={() => (row = n)}><LineEnds text={word} /></li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .sheet { flex: 1; min-width: 0; overflow: auto; border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 6px; background: #262626; }
  .sheet:focus-within { outline: 2px solid #a9c0ff; outline-offset: -1px; }
  .page { position: relative; display: grid; min-height: 100%; }
  .under, textarea { grid-area: 1 / 1; box-sizing: border-box; width: 100%; min-width: 0; margin: 0; padding: 12px 12px 5rem; border: 0; font: inherit; line-height: 1.6; letter-spacing: normal; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
  .page { --line-end: #5c5c5c; }
  .under { color: #eee; }
  textarea { display: block; height: 100%; resize: none; overflow: hidden; background: transparent; color: transparent; caret-color: #fff; outline: none; }
  textarea::selection { background: rgba(169, 192, 255, 0.35); color: transparent; }
  .doubt, li { --line-end: #999; }
  .doubt, .gap { border-radius: 3px; background: rgba(255, 200, 60, 0.3); box-shadow: 0 0 0 1px rgba(255, 200, 60, 0.3); }
  .gap { background: none; }
  .area { color: #a9c0ff; }
  ul { position: absolute; z-index: 1; min-width: 7rem; max-width: 100%; margin: 4px 0 0; padding: 4px; list-style: none; border-radius: 8px; background: #3a3a3a; color: #eee; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5); }
  li { padding: 5px 10px; border-radius: 5px; cursor: pointer; overflow-wrap: anywhere; }
  li.active { background: rgba(169, 192, 255, 0.3); }
</style>
