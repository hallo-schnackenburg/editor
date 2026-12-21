<script lang="ts">
  // The one sign that the assistant is at work: three dots that bubble from left to right (small in a field label, large in the chat).
  let { large = false }: { large?: boolean } = $props()
</script>

<span class="dots" class:large aria-hidden="true"><i></i><i></i><i></i></span>

<style>
  .dots { display: inline-flex; gap: 3px; align-items: center; height: 4px; }
  i { width: 4px; height: 4px; border-radius: 50%; background: var(--muted); opacity: 0.35; animation: bubble 1.1s ease-in-out infinite; }
  .large { gap: 4px; height: 1.4em; }
  .large i { width: 6px; height: 6px; }
  i:nth-child(2) { animation-delay: 0.15s; }
  i:nth-child(3) { animation-delay: 0.3s; }
  @keyframes bubble { 0%, 60%, 100% { transform: translateY(0); opacity: 0.35; } 30% { transform: translateY(-3px); opacity: 0.9; } }
  @media (prefers-reduced-motion: reduce) { i { animation: none; opacity: 0.6; } }
</style>
