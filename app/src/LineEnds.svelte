<script lang="ts">
  // A text with the ends of the original lines (↵) in a very pale grey: there to compare it with the picture, not to be read. They are not copied along.
  let { text }: { text: string } = $props()
</script>

{#each text.split(/([ \t\u00a0]?↵)/) as part, n}{#if n % 2 === 1}<span class="end">{part}</span>{:else}{part}{/if}{/each}

<style>
  .end { color: var(--line-end, #c9ced8); user-select: none; -webkit-user-select: none; }
</style>
