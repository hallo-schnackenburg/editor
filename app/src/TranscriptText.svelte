<script lang="ts">
  import type { Transcript } from '@editor/core'
  import LineEnds from './LineEnds.svelte'
  import { parseMarked, piecesOf } from './marked.js'

  // What is written on a file, to read: the names of the areas are small headings, the words that are not certain are marked.
  // `bare`: without the word "Abschrift" above it.
  let { transcript, bare = false }: { transcript: Transcript; bare?: boolean } = $props()

  const areas = $derived(
    transcript.text.trim().split(/^(?=##)/m).map((part) => {
      const [, name, text] = part.match(/^(?:##+[ \t]*(.*)\n?)?([\s\S]*)$/)!
      // The end of a line stays with the word before it.
      return { name, pieces: piecesOf(parseMarked(text.trim().replace(/ ↵/g, '\u00a0↵'))) }
    }),
  )
</script>

<div class="transcript" class:bare>
  {#if !bare}<div class="head">Abschrift{#if transcript.model && !transcript.checked}<span class="muted">{' · '}ungeprüft</span>{/if}</div>{/if}
  {#each areas as area}
    {#if area.name}<div class="muted small">{area.name}</div>{/if}
    {#if area.pieces.length > 0}<p>{#each area.pieces as piece}{#if piece.kind === 'doubt'}<span class="doubt"><LineEnds text={piece.text} /></span>{:else}<LineEnds text={piece.text} />{/if}{/each}</p>{/if}
  {/each}
</div>

<style>
  .transcript { max-width: 42rem; margin: 10px 0 6px; }
  .bare { margin: 0; }
  .bare p:last-child { margin-bottom: 0; }
  .head { margin-bottom: 6px; font-weight: 600; }
  .head .muted { font-weight: 400; }
  p { margin: 0 0 10px; white-space: pre-line; overflow-wrap: anywhere; }
  .doubt { --line-end: #a89a6c; border-radius: 3px; background: rgba(255, 200, 60, 0.35); }
</style>
