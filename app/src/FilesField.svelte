<script lang="ts">
  import { onDestroy } from 'svelte'
  import { MODEL, transcriptOf, type Value } from '@editor/core'
  import { today } from './labeling.svelte.js'
  import type { Api } from './api.js'
  import { prepareFile, type FileEntry } from './prepare.js'
  import Lightbox from './Lightbox.svelte'
  import { isAccompanying, movedFile, renumbered, withPreview, withFile, withTranscript } from './logic.js'
  import { byName, dropped, layoutOf, placeName, replaced, ROWS, visible } from './pages.js'
  import TranscriptView from './TranscriptView.svelte'
  import type { Transcriber } from './transcriber.svelte.js'
  import { bucketPreview, type Viewable } from './viewer.js'

  // The files of an object, at the top of its form: one picture, a few side by side, or the chosen page big beside small ones of all.
  // One of them is always the chosen one (`chosen`): its name, what can be done with it, and the field "Abschrift" go with it.
  type Rule = { roles?: readonly string[]; numbered?: boolean; max?: number }
  let { value, kind, elsewhere, base, transcriber, path, by, upload, writing = false, people = [], onmark, editable = true, chosen = $bindable(), onchange }: { value: FileEntry[]; kind: string; elsewhere: boolean; base?: string; transcriber: Transcriber; path: string; by?: string; upload: Api['upload']; writing?: boolean; people?: Value[]; onmark?: () => void; editable?: boolean; chosen?: string; onchange: (files: FileEntry[]) => void } = $props()

  const rule = $derived(((MODEL.types.object as unknown as { kinds: Record<string, { files: Rule }> }).kinds[kind]?.files ?? {}) as Rule)
  const numbered = $derived(!!rule.numbered)
  const full = $derived(rule.max !== undefined && value.filter((f) => !isAccompanying(f)).length >= rule.max)
  const file = $derived(value.find((f) => f.sha256 === chosen) ?? value[0])
  const sha = $derived(file ? String(file.sha256) : undefined)
  const layout = $derived(layoutOf(value.length))

  /** The small pictures of what was added here, until the page is left (the bucket has them afterwards). */
  const local = new Map<string, { url: string; preview: Blob; web?: Blob }>()
  // The pictures are kept as addresses of the browser, and given back with the page.
  onDestroy(() => local.forEach(({ url }) => URL.revokeObjectURL(url)))

  // A file that is being added must not be lost when something else changes meanwhile: the list is always the newest one.
  let current: FileEntry[] = []
  $effect.pre(() => {
    current = value
  })
  function put(next: FileEntry[]) {
    current = next
    onchange(next)
  }

  /** What is still to be added, one after the other, so that the pages come in their order. */
  let waiting: { file: File; instead?: string }[] = []
  let sending = $state<{ total: number; done: number; fraction: number }>()
  let failed = $state<{ id: number; name: string; error: string }[]>([])
  let counter = 0

  async function add(file: File, instead: string | undefined, progress: (fraction: number) => void) {
    const place = (entry: FileEntry) => {
      const next = instead && current.some((f) => f.sha256 === instead) ? replaced(current, instead, entry) : withFile(current, entry, kind)
      if ('problem' in next) throw new Error(next.problem)
      return next.files
    }
    // Hashing is the first half of the bar, sending the second.
    const prepared = await prepareFile(file, (f) => progress(f / 2))
    const own = prepared.entry.sha256 as string
    place(prepared.entry)
    const result = await upload(file, prepared.entry, (f) => progress(0.5 + f / 2), { preview: prepared.preview, web: prepared.web })
    if (result.status === 'conflict') throw new Error(result.message ?? 'Der Speicher hat schon eine andere Datei unter diesem Pfad.')
    if (prepared.preview) local.set(own, { url: URL.createObjectURL(prepared.preview), preview: prepared.preview, web: prepared.web })
    // The list may have changed while the file was sent: the place in it is worked out again.
    put(place(prepared.entry))
    if (instead) chosen = own
  }

  async function take(files: Iterable<File> | null | undefined, instead?: string) {
    const list = byName(files ?? []).map((file) => ({ file, instead }))
    if (list.length === 0) return
    // Only one file can take the place of another.
    waiting.push(...(instead || rule.max === 1 ? list.slice(0, 1) : list))
    if (sending) {
      sending.total = sending.done + 1 + waiting.length
      return
    }
    sending = { total: waiting.length, done: 0, fraction: 0 }
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        await add(next.file, next.instead, (fraction) => { if (sending) sending.fraction = fraction })
      } catch (error) {
        failed.push({ id: ++counter, name: next.file.name, error: error instanceof Error ? error.message : String(error) })
      }
      sending = { ...sending, done: sending.done + 1, fraction: 0 }
    }
    sending = undefined
  }
  /** Where a new file goes that is dropped on the pages or chosen with the button: a picture has room for one, which it replaces. */
  const instead = $derived(rule.max === 1 && full && file && !isAccompanying(file) ? sha : undefined)

  let picker: HTMLInputElement | undefined = $state()
  let replacing: string | undefined
  function choose(place?: string) {
    replacing = place
    picker?.click()
  }

  function remove() {
    if (!sha) return
    const at = current.findIndex((f) => f.sha256 === sha)
    const left = current.filter((f) => f.sha256 !== sha)
    chosen = (left[at] ?? left[at - 1])?.sha256 as string | undefined
    put(numbered ? renumbered(left) : left)
  }

  const pictureOf = (file: FileEntry) => local.get(file.sha256 as string)?.url ?? (base ? bucketPreview(file, base) : undefined)
  // What the big view shows: the files that have a picture; a picture made here is shown until the bucket has its own.
  const tiles = $derived(
    value.flatMap((file): (Viewable & { sha256: string })[] => {
      const mine = local.get(file.sha256 as string)
      const preview = mine?.preview ?? (base ? bucketPreview(file, base) : undefined)
      return preview ? [{ sha256: file.sha256 as string, name: String(file.original_name ?? file.path), entry: file, preview, web: mine?.web }] : []
    }),
  )
  /** The big view: only the pictures, or with what is written on them beside. */
  let view = $state<{ start: number; text: boolean }>()
  export function open(text = kind === 'document' || value.some((f) => transcriptOf(f))) {
    const start = tiles.findIndex((t) => t.sha256 === sha)
    if (start >= 0) view = { start, text }
  }
  const seen = (tile: { sha256: string }) => (chosen = tile.sha256)

  function press(file: FileEntry) {
    if (file.sha256 === sha) open()
    else {
      chosen = String(file.sha256)
    }
  }
  let list: HTMLElement | undefined = $state()
  function key(event: KeyboardEvent, file: FileEntry) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      return press(file)
    }
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    // The arrows go to the page beside; with Alt the page itself moves.
    if (event.altKey) {
      if (editable) put(movedFile(current, String(file.sha256), step, numbered))
    } else {
      const next = value[value.indexOf(file) + step]
      if (!next) return
      chosen = String(next.sha256)
    }
    requestAnimationFrame(() => list?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus())
  }

  // A page is dragged to another place; files from outside are dropped on the whole.
  const PAGE = 'application/x-page'
  let over = $state(false)
  let dragged = $state<string>()
  let mark = $state<{ sha: string; after: boolean }>()
  function overPage(event: DragEvent, file: FileEntry) {
    if (!dragged) return
    event.preventDefault()
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    mark = { sha: String(file.sha256), after: event.clientX > box.left + box.width / 2 }
  }
  function drop(event: DragEvent) {
    event.preventDefault()
    if (dragged && mark) put(dropped(current, dragged, mark.sha, mark.after, numbered))
    else if (!dragged && editable) void take(event.dataTransfer?.files, instead)
    over = false
    dragged = mark = undefined
  }

  /** How many small pages fit: measured, one slot is the "+". */
  let width = $state(0)
  let unfolded = $state(false)
  const SMALL = 44 + 8
  const slots = $derived(Math.max(3, Math.floor((width + 8) / SMALL) * ROWS) - (editable && !full ? 1 : 0))
  const at = $derived(file ? value.indexOf(file) : 0)
  const small = $derived(unfolded || width === 0 ? value.map((_, i) => i) : visible(value.length, slots, at))
  const hidden = $derived(value.length - small.length)

  const sizeOf = (bytes: unknown) => (typeof bytes === 'number' ? (bytes >= 1048576 ? `${(bytes / 1048576).toLocaleString('de', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`) : '')
  const shapeOf = (file: FileEntry) => (typeof file.width === 'number' && typeof file.height === 'number' ? `${file.width} / ${file.height}` : '4 / 3')
  const about = $derived(file ? [placeName(value, sha, numbered), file.original_name, sizeOf(file.bytes)].filter(Boolean) : [])
  const address = $derived(base && typeof file?.path === 'string' ? `${base.replace(/\/$/, '')}/${file.path}` : undefined)
  /** A picture is offered for reading when something is written on it (`writing`); a document has its field "Abschrift". */
  const readable = $derived(writing && kind !== 'document' && !!file && tiles.some((t) => t.sha256 === sha) && !transcriptOf(file) && !!sha && !transcriber.running.includes(sha) && !transcriber.said[sha])
</script>

{#snippet picture(file: FileEntry, big: boolean, n?: number)}
  {@const own = String(file.sha256)}
  {@const url = pictureOf(file)}
  {@const on = own === sha && value.length > 1 && !(big && layout === 'many')}
  <div
    class={['page', big ? 'big' : 'small']}
    class:on
    class:blank={!url}
    class:moving={dragged === own}
    class:before={mark?.sha === own && !mark.after && dragged !== own}
    class:after={mark?.sha === own && mark.after && dragged !== own}
    class:zoom={own === sha && !!url}
    role="button"
    tabindex={big && layout === 'many' ? -1 : own === sha ? 0 : -1}
    aria-pressed={big && layout === 'many' ? undefined : own === sha}
    aria-label={own === sha ? 'Vergrößern' : placeName(value, own, numbered)}
    style:aspect-ratio={big && layout !== 'many' ? shapeOf(file) : undefined}
    draggable={editable && value.length > 1 && !(big && layout === 'many')}
    ondragstart={(event) => { dragged = own; event.dataTransfer?.setData(PAGE, own); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move' }}
    ondragend={() => (dragged = mark = undefined)}
    ondragover={(event) => overPage(event, file)}
    onclick={() => press(file)}
    onkeydown={(event) => key(event, file)}
  >
    {#if url}<img src={url} alt="" draggable="false" />{:else}<span class="mono">{String(file.mime ?? '').split('/')[1] ?? ''}</span>{/if}
    {#if url && big && !isAccompanying(file)}{#each people as v}{#if v.at}<span class="ring" class:unknown={v.value === 'unknown'} style:left="{(v.at.x - v.at.w / 2) * 100}%" style:top="{(v.at.y - v.at.h / 2) * 100}%" style:width="{v.at.w * 100}%" style:height="{v.at.h * 100}%"></span>{/if}{/each}{/if}
    {#if n !== undefined}<span class="n">{n}</span>{/if}
  </div>
{/snippet}

{#snippet info()}
  <div class="info">
    {#if file}
      <div class="about">{#each about as part, i}{#if i > 0}<span class="muted">{' · '}</span>{/if}<span class:muted={i === about.length - 1 && i > 0} class:name={part === file.original_name}>{part}</span>{/each}</div>
      <div class="acts">
        {#if readable}{#if transcriber.available}<button type="button" class="link" onclick={() => void transcriber.read(path, file)}>Abschreiben</button>{:else}<button type="button" class="link" onclick={() => open(true)}>Abschrift</button>{/if}{/if}
        {#if onmark}<button type="button" class="link" onclick={onmark}>Gesichter markieren</button>{/if}
        {#if address}<a href={address} target="_blank" rel="noreferrer">Öffnen</a>{/if}
        <button type="button" class="link" onclick={remove}>Entfernen</button>
        <button type="button" class="link" onclick={() => choose(sha)}>Ersetzen</button>
        {#if elsewhere || isAccompanying(file)}<label class="only"><input type="checkbox" checked={isAccompanying(file)} onchange={(event) => put(withPreview(current, String(file.sha256), kind, event.currentTarget.checked))} />Nur Vorschau</label>{/if}
      </div>
    {/if}
    {#if sending}<div class="sending" role="status"><span class="muted">{sending.total > 1 ? `${Math.min(sending.done + 1, sending.total)} von ${sending.total}` : 'Hochladen'}</span><progress class="bar" max={sending.total} value={sending.done + sending.fraction}></progress></div>{/if}
    {#each failed as item (item.id)}
      <div class="issue">{item.name}: {item.error} <button type="button" class="link" onclick={() => (failed = failed.filter((f) => f.id !== item.id))}>Schließen</button></div>
    {/each}
  </div>
{/snippet}

{#snippet plus(big: boolean)}
  {#if editable && !full}<button type="button" class={['add', big ? 'big' : 'small']} title="Datei hinzufügen" aria-label="Datei hinzufügen" onclick={() => choose()}>+</button>{/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class={['files', layout]}
  class:over
  ondragover={(event) => { event.preventDefault(); if (!dragged && editable) over = true }}
  ondragleave={(event) => { if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) over = false }}
  ondrop={drop}
>
  {#if layout === 'none'}
    <button type="button" class="add empty" disabled={!editable} onclick={() => choose()}>{rule.max === 1 ? 'Datei hinzufügen' : 'Dateien hinzufügen'}</button>
    {@render info()}
  {:else if layout === 'many'}
    {@render picture(file, true)}
    <div class="rest" bind:clientWidth={width}>
      <div class="row" bind:this={list}>
        {#each small as i (value[i].sha256)}{@render picture(value[i], false, i + 1)}{/each}
        {#if hidden > 0}<button type="button" class="add small" aria-label={`${hidden} weitere zeigen`} onclick={() => (unfolded = true)}>+{hidden}</button>{/if}
        {@render plus(false)}
      </div>
      {@render info()}
    </div>
  {:else}
    <div class="row" bind:this={list}>
      {#each value as item (item.sha256)}{@render picture(item, true)}{/each}
      {@render plus(true)}
    </div>
    {@render info()}
  {/if}
  <input bind:this={picker} type="file" multiple={rule.max !== 1} hidden onchange={(event) => { void take([...(event.currentTarget.files ?? [])], replacing ?? instead); event.currentTarget.value = '' }} />
</div>

{#if view && tiles.length > 0}
  {#if view.text}
    <TranscriptView {tiles} start={view.start} {base} files={value} running={transcriber.running} said={transcriber.said} read={transcriber.available ? (file) => void transcriber.read(path, file) : undefined} today={today()} {by} onshow={seen} onchange={(sha, transcript) => put(withTranscript(current, sha, transcript))} onclose={() => (view = undefined)} />
  {:else}
    <Lightbox files={tiles} start={view.start} {base} onshow={seen} onclose={() => (view = undefined)} />
  {/if}
{/if}

<style>
  .files { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: flex-start; border-radius: 8px; outline: 2px dashed transparent; outline-offset: 6px; }
  .files.over { outline-color: var(--accent); }
  .few { flex-direction: column; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; max-width: 100%; }
  .few .row { gap: 12px; }
  .page { position: relative; flex: none; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: var(--wash); cursor: pointer; }
  .page.zoom { cursor: zoom-in; }
  .page:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .page.on { box-shadow: 0 0 0 2px var(--paper), 0 0 0 4px var(--accent); }
  .page.moving { opacity: 0.4; }
  /* Where the dragged page goes. */
  .page.before::before, .page.after::before { content: ''; position: absolute; top: 0; bottom: 0; width: 3px; border-radius: 2px; background: var(--accent); }
  .page.before::before { left: -6px; }
  .page.after::before { right: -6px; }
  /* Out of the flow: its own size (a preview has 400 px) must not widen what is around it. */
  img { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 6px; object-fit: contain; }
  .big { height: 180px; max-width: 100%; }
  .few .big { height: 150px; }
  .many > .big { width: 140px; }
  .small { width: 44px; height: 60px; font-size: 0.8rem; }
  .small img { object-fit: cover; }
  .blank { background: var(--accent-wash); font-size: 0.8rem; }
  .n { position: absolute; right: 2px; bottom: 2px; min-width: 16px; padding: 0 3px; border-radius: 4px; background: rgb(255 255 255 / 85%); color: var(--ink); font-size: 0.72rem; line-height: 16px; text-align: center; }
  /* The marked faces of a picture. */
  .ring { position: absolute; box-sizing: border-box; border: 1.5px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px rgb(0 0 0 / 50%); }
  .ring.unknown { border-style: dashed; }
  .rest { flex: 1 1 200px; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
  .add { flex: none; display: flex; align-items: center; justify-content: center; padding: 0; border-style: dashed; color: var(--muted); }
  .add.big { width: 44px; }
  .add.empty { width: 240px; max-width: 100%; height: 100px; }
  .info { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .one .info { flex: 1 1 12rem; }
  .about { overflow-wrap: anywhere; }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; min-height: 2.25rem; }
  .acts a { color: var(--accent); text-decoration: none; }
  .only { display: inline-flex; gap: 6px; align-items: center; }
  .only input { width: auto; }
  .sending { display: flex; align-items: center; gap: 10px; white-space: nowrap; max-width: 22rem; }
  .issue { color: var(--bad); font-size: 0.8667rem; overflow-wrap: anywhere; }
</style>
