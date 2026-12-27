<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements'

  /** Something that is on or off as a whole. What is ticked in a row, or chosen out of several, is a checkbox. `--on`: its colour when it is on. */
  let { checked, ...rest }: { checked: boolean } & HTMLInputAttributes = $props()
</script>

<input {...rest} type="checkbox" role="switch" {checked} />

<style>
  input { appearance: none; flex: none; width: 26px; height: 16px; margin: 0; padding: 0; border: 0; border-radius: 999px; background: #c3c9d4; cursor: pointer; transition: background 0.15s; }
  input::before { content: ''; display: block; width: 12px; height: 12px; margin: 2px; border-radius: 50%; background: #fff; transition: transform 0.15s; }
  input:checked { background: var(--on, var(--accent)); }
  input:checked::before { transform: translateX(10px); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  input:disabled { opacity: 0.5; cursor: default; }
  @media (prefers-reduced-motion: reduce) { input, input::before { transition: none; } }
</style>
