<script lang="ts">
  // The link of an album to give out; the Worker makes it (it has the secret), and it changes with the id and the version of the link.
  let { id, version, load }: { id: string; version: string; load: (id: string, version: string) => Promise<string | null> } = $props()

  let link = $state<string | null>(null)
  let copied = $state(false)

  $effect(() => {
    const [asked, of] = [id, version]
    link = null
    load(asked, of).then(
      (found) => {
        if (asked === id && of === version) link = found
      },
      () => {},
    )
  })

  async function copy() {
    if (!link) return
    await navigator.clipboard.writeText(link).catch(() => {})
    copied = true
    setTimeout(() => (copied = false), 1500)
  }
</script>

{#if link}
  <div class="field">
    <label for="f-upload-link">Link</label>
    <div class="row">
      <textarea id="f-upload-link" readonly rows="2" value={link} onfocus={(event) => event.currentTarget.select()}></textarea>
      <button type="button" onclick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</button>
    </div>
  </div>
{/if}

<style>
  .field > label { display: block; font-weight: 600; margin-bottom: 4px; }
  .row { display: flex; gap: 8px; align-items: flex-start; }
  textarea { flex: 1; min-width: 0; resize: none; }
</style>
