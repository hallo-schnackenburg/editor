<script lang="ts">
  import { transcriptOf, type Transcript } from '@editor/core'
  import Lightbox from './Lightbox.svelte'
  import MarkedText from './MarkedText.svelte'
  import { parseMarked, stopsOf } from './marked.js'
  import type { Tile } from './pictures.svelte.js'
  import type { FileEntry } from './prepare.js'

  // The picture and what is written on it side by side: to have it read, to compare the two, and to say that they are the same.
  let { tiles, start, base, files, running, said, read, today, by, onshow, onchange, onclose }: { tiles: Tile[]; start: number; base?: string; files: FileEntry[]; running: string[]; said: Record<string, string>; read?: (file: FileEntry) => void; today: string; by?: string; onshow?: (tile: Tile) => void; onchange: (sha: string, transcript: Transcript | undefined) => void; onclose: () => void } = $props()

  let field = $state<ReturnType<typeof MarkedText>>()
  let done = $state<HTMLButtonElement>()
</script>

{#snippet text(tile: { sha256: string })}
  {@const sha = tile.sha256}
  {@const file = files.find((f) => f.sha256 === sha)}
  {@const transcript = transcriptOf(file)}
  {@const doubts = transcript ? stopsOf(parseMarked(transcript.text)).filter((stop) => !stop.gap).length : 0}
  {@const busy = running.includes(sha)}
  <div class="text">
    <header>
      <h2>Abschrift</h2>
      {#if transcript?.model}<span class="state">{transcript.checked ? 'geprüft' : 'ungeprüft'}</span>{/if}
      <span class="spacer"></span>
      {#if doubts > 0}<button type="button" onclick={() => field?.confirmAll()}>Alle stimmen</button>{/if}
      {#if transcript?.model && !transcript.checked}<button type="button" bind:this={done} onclick={() => onchange(sha, { ...transcript, checked: { at: today, ...(by ? { by } : {}) } })}>Geprüft</button>
      {:else if !transcript && read && file}<button type="button" disabled={busy} aria-busy={busy} onclick={() => read(file)}>Abschreiben</button>{/if}
    </header>
    <div class="field" class:working={busy}>
      {#key sha}<MarkedText bind:this={field} text={transcript?.text ?? ''} readonly={busy} onchange={(text) => onchange(sha, text.trim() ? { ...transcript, text } : undefined)} ondone={() => done?.focus()} />{/key}
    </div>
    {#if said[sha] && !transcript && !busy}<p role="status">{said[sha]}</p>{/if}
  </div>
{/snippet}

<Lightbox files={tiles} {start} {base} {onshow} {onclose} side={text} wide turnable />

<style>
  .text { display: flex; flex-direction: column; gap: 8px; height: 100%; }
  header { display: flex; align-items: center; gap: 8px; min-height: 2.2rem; white-space: nowrap; }
  h2 { margin: 0; font-size: 1rem; }
  .state { color: #aaa; }
  .spacer { flex: 1; }
  button { min-height: 2.2rem; padding: 0 12px; border: 0; border-radius: 999px; background: rgba(255, 255, 255, 0.14); color: #eee; font: inherit; cursor: pointer; }
  button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.24); }
  .field { position: relative; flex: 1; min-height: 0; display: flex; border-radius: 6px; }
  button:focus-visible { outline: 2px solid #a9c0ff; outline-offset: 2px; }
  .field.working::after { --run: #fff; }
  p { margin: 0; }
</style>
