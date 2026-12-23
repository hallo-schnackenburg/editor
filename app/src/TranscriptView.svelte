<script lang="ts">
  import { transcriptOf, type Transcript } from '@editor/core'
  import Lightbox from './Lightbox.svelte'
  import type { Tile } from './pictures.svelte.js'
  import type { FileEntry } from './prepare.js'

  // The picture and what is written on it side by side: to have it read, to compare the two, and to say that they are the same.
  let { tiles, start, base, files, running, said, read, today, by, onchange, onclose }: { tiles: Tile[]; start: number; base?: string; files: FileEntry[]; running: string[]; said: Record<string, string>; read?: (file: FileEntry) => void; today: string; by?: string; onchange: (sha: string, transcript: Transcript | undefined) => void; onclose: () => void } = $props()
</script>

{#snippet text(tile: { sha256: string })}
  {@const sha = tile.sha256}
  {@const file = files.find((f) => f.sha256 === sha)}
  {@const transcript = transcriptOf(file)}
  {@const busy = running.includes(sha)}
  <div class="text">
    <header>
      <h2>Abschrift</h2>
      {#if transcript?.model}<span class="state">{transcript.checked ? 'geprüft' : 'ungeprüft'}</span>{/if}
      <span class="spacer"></span>
      {#if transcript?.model && !transcript.checked}<button type="button" onclick={() => onchange(sha, { ...transcript, checked: { at: today, ...(by ? { by } : {}) } })}>Geprüft</button>
      {:else if !transcript && read && file}<button type="button" disabled={busy} aria-busy={busy} onclick={() => read(file)}>Abschreiben</button>{/if}
    </header>
    <div class="field" class:working={busy}>
      <textarea aria-label="Abschrift" spellcheck="false" readonly={busy} value={transcript?.text ?? ''} oninput={(event) => { const text = event.currentTarget.value; onchange(sha, text.trim() ? { ...transcript, text } : undefined) }}></textarea>
    </div>
    {#if said[sha] && !transcript && !busy}<p role="status">{said[sha]}</p>{/if}
  </div>
{/snippet}

<Lightbox files={tiles} {start} {base} {onclose} side={text} wide turnable />

<style>
  .text { display: flex; flex-direction: column; gap: 8px; height: 100%; }
  header { display: flex; align-items: center; gap: 12px; min-height: 2.2rem; }
  h2 { margin: 0; font-size: 1rem; }
  .state { color: #aaa; }
  .spacer { flex: 1; }
  button { min-height: 2.2rem; padding: 0 14px; border: 0; border-radius: 999px; background: rgba(255, 255, 255, 0.14); color: #eee; font: inherit; cursor: pointer; }
  button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.24); }
  .field { position: relative; flex: 1; min-height: 0; display: flex; border-radius: 6px; }
  .field.working::after { --run: #fff; }
  textarea { flex: 1; box-sizing: border-box; width: 100%; margin: 0; padding: 12px; resize: none; border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 6px; background: #262626; color: #eee; font: inherit; line-height: 1.55; }
  textarea:focus-visible { outline: 2px solid #a9c0ff; outline-offset: -1px; }
  p { margin: 0; }
</style>
