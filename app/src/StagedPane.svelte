<script lang="ts">
  import { MODEL } from '@editor/core'
  import Lightbox from './Lightbox.svelte'
  import { idOf } from './logic.js'
  import { bucketPreview, viewable } from './viewer.js'
  import type { StagedFile, Workspace } from './workspace.svelte.js'

  let { ws }: { ws: Workspace } = $props()

  const base = $derived(ws.user?.files)

  // One address per picture made here; created when first shown.
  const urls = new WeakMap<Blob, string>()
  const urlOf = (blob: Blob): string => {
    let url = urls.get(blob)
    if (!url) urls.set(blob, (url = URL.createObjectURL(blob)))
    return url
  }
  const pictureOf = (file: StagedFile): string | undefined => (file.preview ? urlOf(file.preview) : file.entry && base ? bucketPreview(file.entry, base) : undefined)
  const extension = (name: string) => (name.split('.').pop() ?? '').toLowerCase()

  // --- the big view: the files that have a picture ---
  let looking = $state<number>()
  const tiles = $derived(ws.listed.flatMap((file) => (file.entry && (file.preview || file.web || pictureOf(file)) ? [{ id: file.id, name: file.name, entry: file.entry, preview: file.preview ?? pictureOf(file), web: file.web, sha256: file.sha256! }] : [])))
  const alone = (event: Event) => event.stopPropagation()

  // --- files from outside ---
  let over = $state(false)
  let downOnEmpty = false
  const take = (list: FileList | File[] | null) => list && ws.stage([...list])

  function click(event: MouseEvent | KeyboardEvent, file: StagedFile) {
    ws.pick(file.id, { range: event.shiftKey, toggle: event.metaKey || event.ctrlKey })
  }

  /** The tile is carried to an object (see Tree.svelte): the picked ones go along if this one is among them. */
  function dragstart(event: DragEvent, file: StagedFile) {
    if (!file.entry) return event.preventDefault()
    const ids = ws.picked.includes(file.id) ? ws.picked : [file.id]
    event.dataTransfer?.setData('application/x-staged', JSON.stringify(ids))
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'
    if (!ws.picked.includes(file.id)) ws.picked = [file.id]
  }
</script>

{#snippet tile(file: StagedFile)}
    {@const picture = pictureOf(file)}
    {@const at = tiles.findIndex((t) => t.id === file.id)}
    <div
      class="tile"
      role="button"
      tabindex="0"
      draggable={!!file.entry}
      class:picked={ws.picked.includes(file.id)}
      class:failed={!!file.error}
      title={file.error ? `${file.name}: ${file.error}` : file.name}
      ondragstart={(event) => dragstart(event, file)}
      onclick={(event) => click(event, file)}
      onkeydown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        click(event, file)
      }}
    >
      <span class="thumb">
        {#if picture}
          <img src={picture} alt="" draggable="false" />
        {:else}
          <span class="noimg">{extension(file.name)}</span>
        {/if}
        {#if at >= 0}
          <button class="zoom" class:shifted={!file.registered || !!file.error} title="Vergrößern" aria-label="{file.name} vergrößern" onpointerdown={alone} onclick={(event) => { event.stopPropagation(); looking = at }} onkeydown={alone} ondblclick={alone}>
            <svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M11 4h5v5M9 16H4v-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        {/if}
        {#if file.error}
          <span class="badge bad" title={file.error}>!</span>
        {:else if !file.registered}
          <span class="badge" title="wird hochgeladen">
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
              <circle cx="10" cy="10" r="6.5" fill="none" stroke="#dcdcdc" stroke-width="2.4" />
              <circle cx="10" cy="10" r="6.5" fill="none" stroke="#4a7fd4" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="40.84" stroke-dashoffset={40.84 * (1 - Math.max(0.04, file.fraction))} transform="rotate(-90 10 10)" />
            </svg>
          </span>
        {/if}
        <button class="remove" title="Entfernen" aria-label="{file.name} entfernen" onpointerdown={alone} onclick={(event) => { event.stopPropagation(); ws.unstage([file.id]) }} onkeydown={alone}>×</button>
      </span>
      <span class="name">{file.name}</span>
      {#if file.error}<span class="problem">{file.error} <button class="again" onpointerdown={alone} onclick={(event) => { event.stopPropagation(); ws.retryStaged(file.id) }} onkeydown={alone}>Nochmal</button></span>{/if}
    </div>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<aside
  class:over
  aria-label="Dateien"
  onpointerdown={(event) => (downOnEmpty = !(event.target as Element).closest('.tile'))}
  onclick={(event) => {
    // Only a click that began and ended on empty space takes the pick away.
    if (downOnEmpty && !(event.target as Element).closest('.tile, .add')) ws.picked = []
    downOnEmpty = false
  }}
  ondragover={(event) => {
    if (!event.dataTransfer?.types.includes('Files')) return // not a tile of this pane
    event.preventDefault()
    over = true
  }}
  ondragleave={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) over = false
  }}
  ondrop={(event) => {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    over = false
    take(event.dataTransfer.files)
  }}
>
  <div class="grid">
    {#each ws.listed as file (file.id)}
      {@render tile(file)}
    {/each}
  </div>
  {#if over}<div class="overlay">Zum Hinzufügen loslassen</div>{/if}
</aside>

{#if looking !== undefined && tiles.length > 0}
  <Lightbox files={tiles} start={Math.min(looking, tiles.length - 1)} {base} onclose={() => (looking = undefined)} />
{/if}

<style>
  aside { position: relative; background: var(--paper); border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; min-height: 0; flex: 1; }
  aside.over::after { content: ''; position: absolute; inset: 0; border-radius: 8px; background: rgba(157, 188, 247, 0.5); pointer-events: none; }
  .overlay { position: absolute; z-index: 2; left: 50%; top: 50%; transform: translate(-50%, -50%); padding: 0.5rem 1rem; border-radius: 999px; background: rgba(255, 255, 255, 0.92); color: var(--accent); font-weight: 600; pointer-events: none; }
  .grid { flex: 1; display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; overflow: auto; align-content: start; padding: 8px; }
  .tile { position: relative; display: flex; flex-direction: column; gap: 5px; font-size: 0.78rem; cursor: pointer; user-select: none; min-width: 0; }
  .thumb { position: relative; display: block; border-radius: 6px; overflow: hidden; box-shadow: 0 0 0 1px var(--line); }
  .tile.picked .thumb { box-shadow: 0 0 0 3px #4a73d8; }
  .tile.failed .thumb { box-shadow: 0 0 0 2px #c92a2a; }
  .tile img, .noimg { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: #ececec; }
  .noimg { display: flex; align-items: center; justify-content: center; color: #888; text-transform: uppercase; font-weight: 600; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-left: 2px; font-size: 0.72rem; color: #888; }
  .problem { font-size: 0.72rem; line-height: 1.2; color: #c92a2a; }
  .again { padding: 0 4px; border: 1px solid #c92a2a; border-radius: 3px; background: #fff; color: #c92a2a; font-size: 0.72rem; cursor: pointer; }
  .badge { position: absolute; top: 8px; right: 8px; width: 22px; height: 22px; display: grid; place-items: center; border-radius: 50%; background: rgba(255, 255, 255, 0.9); font-size: 0.8rem; font-weight: 700; pointer-events: none; }
  .badge.bad { background: #c92a2a; color: #fff; }
  .zoom, .remove { position: absolute; top: 8px; width: 22px; height: 22px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 50%; background: #fff; color: #555; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12); cursor: pointer; opacity: 0; transition: opacity 0.12s; }
  .zoom { right: 8px; }
  .zoom.shifted { right: 34px; }
  .remove { left: 8px; line-height: 1; }
  .tile:hover .zoom, .tile:hover .remove, .zoom:focus-visible, .remove:focus-visible, .tile:focus-within .zoom, .tile:focus-within .remove { opacity: 1; }
  @media (hover: none) { .zoom, .remove { opacity: 1; } }
  .zoom:hover, .remove:hover { color: var(--accent); }
</style>
