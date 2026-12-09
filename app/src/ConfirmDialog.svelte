<script lang="ts">
  import type { Snippet } from 'svelte'
  let {
    title,
    text = '',
    confirm,
    cancel = 'Abbrechen',
    abort,
    danger = false,
    busy = false,
    disabled = false,
    wide = false,
    error = '',
    children,
    onconfirm,
    oncancel,
    onabort,
  }: {
    title: string
    text?: string
    confirm: string
    cancel?: string
    /** A third way out, shown as a link: leaves everything as it was (Escape and a click beside the dialog do that too). */
    abort?: string
    danger?: boolean
    /** The answer is being carried out: the buttons wait. */
    busy?: boolean
    /** The confirming button cannot be used yet. */
    disabled?: boolean
    wide?: boolean
    error?: string
    children?: Snippet
    onconfirm: () => void
    oncancel: () => void
    onabort?: () => void
  } = $props()
  const leave = () => {
    if (!busy) (onabort ?? oncancel)()
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && leave()} />

<div class="backdrop" role="presentation" onclick={leave}>
  <div class="dialog" class:wide role="dialog" aria-modal="true" aria-label={title} tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={() => {}}>
    <h2>{title}</h2>
    {#if text}<p>{text}</p>{/if}
    {@render children?.()}
    {#if error}<p class="error">{error}</p>{/if}
    <div class="row">
      <!-- svelte-ignore a11y_autofocus -->
      <button class={danger ? 'solid' : 'primary'} onclick={onconfirm} disabled={busy || disabled} autofocus>{busy ? 'Einen Moment ...' : confirm}</button>
      <button onclick={oncancel} disabled={busy}>{cancel}</button>
      {#if abort && onabort}<button class="link abort" onclick={onabort} disabled={busy}>{abort}</button>{/if}
    </div>
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; background: rgba(20, 24, 32, 0.35); display: flex; align-items: center; justify-content: center; z-index: 50; }
  .dialog { background: var(--paper); border: 1px solid var(--line); border-radius: 10px; padding: 18px 22px; min-width: 20rem; max-width: min(32rem, 90vw); max-height: 90vh; overflow: auto; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.2); }
  .dialog.wide { width: 34rem; max-width: 90vw; }
  h2 { margin: 0 0 6px; font-size: 1.1rem; }
  p { margin: 0 0 14px; white-space: pre-line; overflow-wrap: anywhere; }
  .error { color: var(--bad); }
  .row { display: flex; gap: 8px; margin-top: 14px; align-items: center; }
  .abort { margin-left: 8px; }
  .solid, .solid:hover:not(:disabled) { background: var(--bad); border-color: var(--bad); color: #fff; }
</style>
