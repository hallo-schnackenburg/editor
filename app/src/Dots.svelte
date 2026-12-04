<script lang="ts">
  // No props: the sign is the same everywhere.
</script>

<!-- The sign that the helper is looking at a field: three small dots that bubble from left to right. -->
<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>

<style>
  .dots { display: inline-flex; gap: 3px; align-items: center; height: 4px; }
  i { width: 4px; height: 4px; border-radius: 50%; background: var(--muted); opacity: 0.35; animation: bubble 1.1s ease-in-out infinite; }
  i:nth-child(2) { animation-delay: 0.15s; }
  i:nth-child(3) { animation-delay: 0.3s; }
  @keyframes bubble { 0%, 60%, 100% { transform: translateY(0); opacity: 0.35; } 30% { transform: translateY(-3px); opacity: 0.9; } }
  @media (prefers-reduced-motion: reduce) { i { animation: none; opacity: 0.6; } }
</style>
