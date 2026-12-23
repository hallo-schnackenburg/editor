<script lang="ts">
  // A text with the ends of the original lines (↵) small and in a very pale grey: there to compare it with the picture, not to be read. They are not
  // copied along. `roomy`: the sign is drawn small but keeps the room of a letter, as it has it in the text field that lies over the text to correct.
  let { text, roomy = false }: { text: string; roomy?: boolean } = $props()
</script>

{#each text.split(/(\u00a0?↵)/) as part, n}{#if n % 2 === 1}<span class="end" class:roomy>{part}</span>{:else}{part}{/if}{/each}

<style>
  .end { color: var(--line-end, #c9ced8); font-size: 0.72rem; user-select: none; -webkit-user-select: none; }
  .roomy { position: relative; color: transparent; font-size: inherit; }
  .roomy::after { content: '↵'; position: absolute; inset: auto 0 0; color: var(--line-end, #c9ced8); font-size: 0.72rem; line-height: 1.35; text-align: center; }
</style>
