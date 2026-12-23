<script lang="ts">
  import type { Transcript } from '@editor/core'

  // What is written on a file, to read: the names of the areas are small headings.
  let { transcript }: { transcript: Transcript } = $props()

  const areas = $derived(
    transcript.text.trim().split(/^(?=##)/m).map((part) => {
      const [, name, text] = part.match(/^(?:##+[ \t]*(.*)\n?)?([\s\S]*)$/)!
      return { name, text: text.trim() }
    }),
  )
</script>

<div class="transcript">
  <div class="head">Abschrift{#if transcript.model && !transcript.checked}<span class="muted">{' · '}ungeprüft</span>{/if}</div>
  {#each areas as area}
    {#if area.name}<div class="muted small">{area.name}</div>{/if}
    {#if area.text}<p>{area.text}</p>{/if}
  {/each}
</div>

<style>
  .transcript { max-width: 42rem; margin: 10px 0 6px; }
  .head { margin-bottom: 6px; font-weight: 600; }
  .head .muted { font-weight: 400; }
  p { margin: 0 0 10px; white-space: pre-line; overflow-wrap: anywhere; }
</style>
