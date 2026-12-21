<script lang="ts">
  import { activeLinkVersion, type UploadLinkRecord } from './logic.js'
  import ConfirmDialog from './ConfirmDialog.svelte'

  // The links of an album: the one that works (a link with a small button to copy it; the Worker makes it, it has the secret) and, below it, the
  // ones that were given out before. With `renew` there is also a button to give out a new one: the old one stops working.
  let { id, links, working, load, renew }: { id: string; links: UploadLinkRecord[]; working: boolean; load: (id: string, version: string) => Promise<string | null>; renew?: () => void } = $props()

  const version = $derived(activeLinkVersion(links))
  const day = (iso?: string) => (iso ? iso.split('-').reverse().join('.') : '')
  const lineOf = (link: UploadLinkRecord, number: number, now: boolean) => {
    const period = now ? (link.from ? `seit ${day(link.from)}` : '') : link.from && link.ended ? `${day(link.from)} – ${day(link.ended)}` : link.ended ? `bis ${day(link.ended)}` : link.from ? `ab ${day(link.from)}` : ''
    return [`Link ${number}`, period, link.by ?? ''].filter(Boolean).join(' · ')
  }

  let link = $state<string | null>(null)
  let copied = $state(false)
  let failed = $state<string | null>(null)
  let asking = $state(false)

  $effect(() => {
    const [asked, of] = [id, version]
    link = null
    failed = null
    if (!working) return
    load(asked, of).then(
      (found) => {
        if (asked !== id || of !== version) return
        link = found
        if (!found) failed = 'Der Server kann keinen Link bilden (UPLOAD_LINK_SECRET, PHOTOS_ORIGINS).'
      },
      (error: Error) => {
        if (asked === id && of === version) failed = error.message
      },
    )
  })

  async function copy() {
    if (!link) return
    await navigator.clipboard.writeText(link).catch(() => {})
    copied = true
    setTimeout(() => (copied = false), 1500)
  }
</script>

{#if working}
  {#if link}
    <span class="upload-link">
      <a href={link} target="_blank" rel="noreferrer">{link}</a>
      <span class="actions">
        <button type="button" class="copy" title={copied ? 'Kopiert' : 'Kopieren'} aria-label="Link kopieren" onclick={copy}>
          {#if copied}
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
          {:else}
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5v-2a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3.5V9A1.5 1.5 0 0 0 4 10.5h1.5" /></svg>
          {/if}
        </button>
        {#if renew}
          <button type="button" class="copy" title="Link erneuern" aria-label="Link erneuern" onclick={() => (asking = true)}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 8A5.2 5.2 0 1 1 11.6 4.3" /><path d="M13.4 2.2v2.6h-2.6" /></svg>
          </button>
        {/if}
      </span>
    </span>
  {:else if failed}
    <span class="failed">{failed}</span>
  {:else}
    <span class="skeleton wait" role="status" aria-label="Lädt"></span>
  {/if}
  {#if links.at(-1)?.from || links.at(-1)?.by}<div class="meta">{lineOf(links.at(-1)!, links.length, true)}</div>{/if}
{/if}
{#if asking}
  <ConfirmDialog title="Link erneuern?" confirm="Ja, erneuern" onconfirm={() => { asking = false; renew?.() }} oncancel={() => (asking = false)} />
{/if}
{#each links.slice(0, -1).reverse() as earlier, i (earlier.version)}
  <div class="meta past">{lineOf(earlier, links.length - 1 - i, false)}</div>
{/each}

<style>
  .upload-link { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; max-width: 100%; }
  .upload-link a { min-width: 0; overflow-wrap: anywhere; }
  .actions { display: inline-flex; align-items: center; gap: 6px; }
  .copy { border: 0; background: none; padding: 2px; color: var(--muted); line-height: 0; border-radius: 4px; cursor: pointer; }
  .copy:hover { color: var(--accent); }
  .wait { width: 24rem; max-width: 100%; height: 1em; margin: 0.2em 0; }
  .failed { color: var(--bad); font-size: 0.8667rem; }
  .meta { color: var(--muted); font-size: 0.8667rem; margin-top: 2px; }
  .past { text-decoration: line-through; text-decoration-color: color-mix(in srgb, currentColor 35%, transparent); }
</style>
