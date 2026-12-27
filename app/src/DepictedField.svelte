<script lang="ts">
  import type { Source, Sources, Value, ValuesSpec } from '@editor/core'
  import Faces from './Faces.svelte'
  import { asSeen, isSomebody, type Entry } from './logic.js'
  import { inOrder } from './marks.js'
  import type { Tile } from './pictures.svelte.js'
  import ValuesField from './ValuesField.svelte'

  // Who and what a picture shows: the people in the order of the rows, then everything else. The faces are marked in the big picture, which is
  // opened from the picture at the top of the form (`mark`).
  let { tile, base, width, value, id, spec, sources, entries, make, onchange }: { tile?: Tile; base?: string; width: number; value: Value[]; id: string; spec: ValuesSpec; sources: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (values: Value[]) => void } = $props()

  const somebody = $derived(isSomebody(entries))
  const people = $derived(inOrder(value.filter(somebody)))
  const others = $derived(value.filter((v) => !somebody(v)))
  let marking = $state(false)
  export function mark() {
    marking = true
  }
</script>

<ValuesField {width} {id} value={asSeen(value, entries)} {spec} {sources} {entries} {make} {onchange} />

{#if marking && tile}
  <Faces {tile} {base} value={people} {entries} onchange={(marked) => onchange([...marked, ...others])} onclose={() => (marking = false)} />
{/if}
