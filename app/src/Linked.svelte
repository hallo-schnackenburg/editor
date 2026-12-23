<script lang="ts">
  import { linkify } from '@editor/core'

  // A text whose addresses are links (in a new tab), as it stands otherwise.
  let { text }: { text: string } = $props()
</script>

{#each linkify(text) as part}{#if part.href}<a href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>{:else}{part.text}{/if}{/each}

<style>
  a { color: var(--accent); text-decoration: none; overflow-wrap: anywhere; }
  a:hover { text-decoration: underline; }
</style>
