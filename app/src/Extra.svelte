<script lang="ts" module>
  /** From this width (px) of a list on, the sources and the note of a row stand in its line; below it they have a line of their own. */
  export const ONE_LINE = 800
</script>

<script lang="ts">
  import type { Source, Sources } from '@editor/core'
  import type { Entry } from './logic.js'
  import SourceKeys from './SourceKeys.svelte'
  import { noNewline } from './text.js'

  // What is behind the "…" of a name, a value or a relation: the sources it is known from and a note.
  let { keys, note, sources, entries, inline, make, onkeys, onnote }: { keys: readonly string[]; note: string; sources: Sources; entries: Entry[]; inline: boolean; make: (source: Source) => string; onkeys: (keys: string[]) => void; onnote: (note: string) => void } = $props()
</script>

<div class="extra" class:inline>
  <SourceKeys value={keys} {sources} {entries} {make} tight={inline} onchange={onkeys} />
  <textarea class="note wrap" rows="1" autocomplete="off" placeholder="Notiz" aria-label="Notiz" value={note} onkeydown={noNewline} oninput={(event) => onnote(event.currentTarget.value)}></textarea>
</div>

<style>
  .extra { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .note { flex: 0 1 16rem; min-width: 0; }
  .inline { flex: 0 1 auto; flex-wrap: nowrap; min-width: 0; }
  .inline .note { flex: 0 1 11rem; width: 11rem; min-width: 6rem; }
</style>
