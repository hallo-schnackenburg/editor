<script lang="ts">
  import { transcriptOf } from '@editor/core'
  import ConfirmDialog from './ConfirmDialog.svelte'
  import { isAccompanying } from './logic.js'
  import { placeName, readingCost } from './pages.js'
  import type { FileEntry } from './prepare.js'
  import type { Transcriber } from './transcriber.svelte.js'
  import TranscriptText from './TranscriptText.svelte'

  // What is written on the chosen page, as a field of the form: to read here, and to check in the big view beside the picture (`onopen`).
  let { files, file, transcriber, path, editable, onopen }: { files: FileEntry[]; file: FileEntry; transcriber: Transcriber; path: string; editable: boolean; onopen: () => void } = $props()

  const sha = $derived(String(file.sha256))
  const transcript = $derived(transcriptOf(file))
  const page = $derived(placeName(files, sha, true).replace(/ von \d+$/, ''))
  const busy = $derived(transcriber.running.includes(sha))
  /** The pages that nobody has read yet. */
  const open = $derived(files.filter((f) => !isAccompanying(f) && !transcriptOf(f) && String(f.mime ?? '').match(/^image\/|pdf$/)))
  const reading = $derived(transcriber.reading[path])
  let asking = $state(false)
  const verdict = $derived(transcript?.model ? (transcript.checked ? 'geprüft' : 'ungeprüft') : '')
  const about = $derived([page, verdict].filter(Boolean).join(' · '))
</script>

<div class="field">
  <div class="top">
    <span class="label">Abschrift{#if about}<span class="muted">{' · '}{about}</span>{/if}</span>
    {#if transcriber.available && editable}
      {#if !transcript}<button type="button" class="link" disabled={busy} aria-busy={busy} onclick={() => void transcriber.read(path, file)}>Abschreiben</button>{/if}
      {#if reading}<span class="muted" role="status">{reading.done + 1} von {reading.total}</span><button type="button" class="link" onclick={() => transcriber.stop(path)}>Anhalten</button>
      {:else if open.length > 1}<button type="button" class="link" onclick={() => (asking = true)}>Alle abschreiben</button>{/if}
    {/if}
  </div>
  <div class="text" class:working={busy} role="button" tabindex="0" aria-label="Abschrift öffnen" onclick={onopen} onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onopen() } }}>
    {#if transcript}<TranscriptText {transcript} bare />{:else if transcriber.said[sha] && !busy}<span class="muted">{transcriber.said[sha]}</span>{/if}
  </div>
</div>

{#if asking}
  <ConfirmDialog title={`${open.length} Seiten abschreiben?`} text={readingCost(open.length)} confirm="Ja, abschreiben" onconfirm={() => { asking = false; void transcriber.readAll(path, open) }} oncancel={() => (asking = false)} />
{/if}

<style>
  .top { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 12px; margin-bottom: 4px; }
  .label { font-weight: 600; margin-right: auto; }
  .label .muted { font-weight: 400; }
  .text { min-height: 2.25rem; max-height: 15rem; overflow: auto; padding: 6px 9px; border: 1px solid var(--line); border-radius: 6px; background: var(--paper); cursor: pointer; }
  .text:focus-visible { outline: 2px solid var(--accent-wash); border-color: var(--accent); }
</style>
