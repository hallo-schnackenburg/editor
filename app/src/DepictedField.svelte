<script lang="ts">
  import type { Source, Sources, Value, ValuesSpec } from '@editor/core'
  import Faces from './Faces.svelte'
  import { asSeen, isSomebody, type Entry } from './logic.js'
  import { inOrder } from './marks.js'
  import type { Tile } from './pictures.svelte.js'
  import ValuesField from './ValuesField.svelte'

  // Who and what is to be seen in a picture: the picture with the marked faces, which opens to mark them (unless there are none, `faces`), and the
  // people in the order of the rows, then the places and things.
  let { faces = true, tile, base, width, value, id, spec, sources, entries, make, onchange }: { faces?: boolean; tile?: Tile; base?: string; width: number; value: Value[]; id: string; spec: ValuesSpec; sources: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (values: Value[]) => void } = $props()

  const somebody = $derived(isSomebody(entries))
  const people = $derived(inOrder(value.filter(somebody)))
  const others = $derived(value.filter((v) => !somebody(v)))
  let marking = $state(false)
</script>

{#if tile && typeof tile.preview === 'string' && (faces || people.length > 0)}
  <button type="button" class="picture" onclick={() => (marking = true)}>
    <span class="frame">
      <img src={tile.preview} alt="" />
      {#each people as v}{#if v.at}<span class="ring" class:unknown={v.value === 'unknown'} style:left="{(v.at.x - v.at.w / 2) * 100}%" style:top="{(v.at.y - v.at.h / 2) * 100}%" style:width="{v.at.w * 100}%" style:height="{v.at.h * 100}%"></span>{/if}{/each}
    </span>
    <span>Gesichter markieren</span>
  </button>
{/if}
<ValuesField {width} {id} value={asSeen(value, entries)} {spec} {sources} {entries} {make} {onchange} />

{#if marking && tile}
  <Faces {tile} {base} value={people} {entries} onchange={(marked) => onchange([...marked, ...others])} onclose={() => (marking = false)} />
{/if}

<style>
  .picture { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; max-width: 100%; margin-bottom: 8px; padding: 0 12px 0 0; border: 0; background: none; color: var(--accent); font: inherit; text-align: left; }
  .frame { position: relative; display: block; line-height: 0; }
  img { display: block; max-width: 100%; max-height: 160px; border-radius: 4px; }
  .ring { position: absolute; box-sizing: border-box; border: 1.5px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5); }
  .ring.unknown { border-style: dashed; }
</style>
