<script lang="ts">
  import { contentPathsIn } from './labeling.js'
  import { tick } from 'svelte'
  import type { Workspace } from './workspace.svelte.js'

  let { ws, folder, onnew, ondeleted }: { ws: Workspace; folder: string; onnew: (folder: string) => void; ondeleted: () => void } = $props()
  const correctable = $derived(contentPathsIn(ws.entries, folder))

  const own = $derived(folder.slice(folder.lastIndexOf('/') + 1))
  const title = $derived(ws.folders[folder] ?? own.charAt(0).toLocaleUpperCase('de') + own.slice(1))
  const count = $derived(ws.entries.filter((e) => e.path.startsWith(`${folder}/`)).length)
  const below = $derived(Object.keys(ws.folders).some((f) => f.startsWith(`${folder}/`)) || ws.entries.some((e) => e.path.startsWith(`${folder}/`) && e.path.split('/').length > folder.split('/').length + 1))
  const empty = $derived(count === 0 && !below)

  let editing = $state(false)
  let name = $state('')
  let input = $state<HTMLInputElement>()
  let problem = $state<string>()

  async function edit() {
    name = title
    problem = undefined
    editing = true
    await tick()
    input?.select()
  }
  async function save(event: Event) {
    event.preventDefault()
    try {
      await ws.renameTopic(folder, name)
      editing = false
    } catch (error) {
      problem = (error as Error).message
    }
  }
  async function remove() {
    await ws.removeTopic(folder)
    if (ws.folders[folder] === undefined) ondeleted()
  }
</script>

<article>
  <header>
    <div>
      <div class="muted small">Thema</div>
      {#if editing}
        <form onsubmit={save}>
          <input type="text" bind:this={input} bind:value={name} required aria-label="Name" onkeydown={(e) => e.key === 'Escape' && (editing = false)} />
          <button class="primary" type="submit">Fertig</button>
          <button type="button" onclick={() => (editing = false)}>Abbrechen</button>
        </form>
        {#if problem}<p class="error-box">{problem}</p>{/if}
      {:else}
        <h1>{title}</h1>
      {/if}
      <div class="muted mono small">{folder}</div>
    </div>
    {#if ws.editable && !editing}
      <div class="actions">
        <button onclick={() => onnew(folder)} title="Neuer Inhalt in {title}" aria-label="Neuer Inhalt in {title}">+</button>
        {#if ws.editable && ws.labeling.available && correctable.length > 0}<button onclick={() => void ws.labeling.run(correctable)} disabled={ws.labeling.running}>Hübschen</button>{/if}
        <button class="primary" onclick={edit}>Bearbeiten</button>
        <button onclick={remove} disabled={!empty} title={empty ? 'Thema löschen' : `${count} ${count === 1 ? 'Eintrag' : 'Einträge'} darin`}>Löschen</button>
      </div>
    {/if}
  </header>
</article>

<style>
  article { padding: 18px 22px 28px; }
  header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  h1 { margin: 2px 0 4px; font-size: 1.5rem; }
  form { display: flex; gap: 8px; align-items: center; margin: 4px 0; }
  form input { min-width: 18rem; }
  .actions { display: flex; gap: 6px; flex: none; }
  .small { font-size: 0.8rem; }
</style>
