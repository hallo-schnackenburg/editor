<script lang="ts">
  import { MODEL_CHOICES, spend, type ModelChoice } from './spend.svelte.js'
  import { LABEL_FIELDS, labelOfField, type LabelField } from './labeling.js'
  import { type Proposal } from './labeling.svelte.js'
  import { MODEL } from '@editor/core'
  import type { Workspace } from './workspace.svelte.js'
  import { untrack } from 'svelte'
  import RefField from './RefField.svelte'
  import { arrowList } from './keys.js'
  import { look, tilesOf } from './pictures.svelte.js'

  let { ws, onopen }: { ws: Workspace; onopen: (path: string) => void } = $props()
  const l = $derived(ws.labeling)
  const was = (item: Proposal, field: LabelField) => (field === 'depicted' ? '' : field === 'tags' ? item.current.tags.join(', ') : field === 'type' ? (item.types[item.current.type] ?? '') : field === 'recognizable' ? '' : item.current[field])
  const PARTS = MODEL.types.object.fields.recognizable.parts
  let applying = $state(false)
  async function apply(only?: Proposal[]) {
    applying = true
    try {
      await l.apply(only)
    } finally {
      applying = false
    }
  }
  /** The picture of a proposal, bigger (the pictures of the object; a picture that is not in the bucket yet is shown as it is). */
  function lookAt(item: Proposal) {
    const tiles = tilesOf(ws.entries.find((e) => e.path === item.path), ws.user?.files)
    if (tiles.length > 0) look(tiles, 0, ws.user?.files)
    else if (item.picture) look([{ sha256: item.path, name: item.path, entry: {}, preview: item.picture }], 0)
  }
  /** After a proposal is taken or dropped, the next one is shown in the middle (and selected for the chat). */
  const go = (item: Proposal) => {
    l.focus = item.path
    onopen(item.path)
  }
  const neighbour = (item: Proposal) => {
    const at = l.items.indexOf(item)
    return l.items[at + 1] ?? l.items[at - 1]
  }
  // What is selected in the tree selects its proposal (the chat's "das" means it), and the list shows it.
  $effect(() => {
    const path = ws.selectedPath
    untrack(() => {
      if (path && l.focus !== path && l.items.some((i) => i.path === path)) l.focus = path
    })
  })
  $effect(() => {
    const path = l.focus
    if (!path) return
    untrack(() => document.querySelector(`section.item[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'nearest' }))
  })
  // A list of proposals that is shown anew (a run, the next ones, a new try) starts with its first one selected and open in the middle. The
  // proposals come in as they are ready, so the first one of the list changes while the run goes on: as long as the person has not chosen
  // another one, the selection follows it.
  let automatic: string | undefined
  $effect(() => {
    const first = l.items[0]
    const focus = l.focus
    if (!first) {
      automatic = undefined
      return
    }
    if (!l.items.some((i) => i.path === focus) || (focus === automatic && focus !== first.path)) {
      automatic = first.path
      untrack(() => go(first))
    }
  })
  async function take(item: Proposal) {
    const next = neighbour(item)
    await apply([item])
    if (next && l.items.includes(next)) go(next)
  }
  function drop(item: Proposal) {
    const next = neighbour(item)
    l.discard(item)
    if (next) go(next)
  }
  /** Return in a text field of a proposal takes it (no new line in these fields). */
  const enter = (e: KeyboardEvent, item: Proposal) => {
    if (e.key !== 'Enter' || e.isComposing) return
    e.preventDefault()
    if (!applying) void take(item)
  }
  /** Return while the cursor is on a proposal (its title, where the arrow keys put it) takes it, as it does in a text field of it. */
  const enterOn = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.isComposing || e.defaultPrevented || !(e.target instanceof HTMLElement) || !e.target.matches('.was')) return
    const path = e.target.closest<HTMLElement>('section.item')?.dataset.path
    const item = l.items.find((i) => i.path === path)
    if (!item) return
    e.preventDefault()
    if (!applying) void take(item)
  }
  const text = (item: Proposal, field: Exclude<LabelField, 'tags' | 'depicted' | 'recognizable'>, value: string) => {
    item.answer[field] = value
    item.pick[field] = true
    l.touch(item)
  }
  const tags = (item: Proposal, value: string) => {
    item.tagsText = value
    item.answer.tags = value.split(',').map((t) => t.trim()).filter(Boolean)
    item.pick.tags = true
    l.touch(item)
  }
  const flag = (item: Proposal, part: 'faces' | 'buildings', on: boolean) => {
    item.answer.recognizable = { faces: false, buildings: false, ...item.answer.recognizable, [part]: on }
    item.pick.recognizable = true
    l.touch(item)
  }
  /** What the picture shows: entries are taken out or added like in the form. */
  const refs = (item: Proposal, ids: string[]) => {
    item.answer.depicted = ids
    item.pick.depicted = true
    l.touch(item)
  }
</script>

<aside>
  <header>
    <h2>Hübschen</h2>
    <div class="bar" role="progressbar" aria-label="Fortschritt" aria-valuemin="0" aria-valuemax={l.total} aria-valuenow={l.done}><div class="fill" style:width="{l.total > 0 ? Math.min(100, (l.done / l.total) * 100) : 0}%"></div></div>
    <div class="actions">
      {#if l.skipped.length > 0}<button onclick={() => l.includeSkipped()}>{l.skipped.length} schon gehübscht · trotzdem prüfen</button>{/if}
      <select class="model" aria-label="Modell" value={spend.labelModel} onchange={(event) => spend.chooseLabel(event.currentTarget.value as ModelChoice)}>
        {#each MODEL_CHOICES as choice (choice.key)}<option value={choice.key}>{choice.label}</option>{/each}
      </select>
      {#if l.queue.length > 0 || l.running}<button onclick={() => l.toggle()} aria-label={l.auto ? 'Pause' : 'Weiter'} aria-pressed={l.auto}>{l.auto ? '⏸' : '▶'}</button>{/if}
      <button onclick={() => l.close()} disabled={applying}>Abbrechen</button>
    </div>
  </header>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="list" onkeydown={enterOn} use:arrowList={{ selector: 'section.item .was', current: 'section.item.focus' }}>
    {#each l.items as item (item.path)}
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <section class="item" data-path={item.path} class:open={ws.selectedPath === item.path} class:marked={ws.marked.length > 1 && ws.marked.includes(item.path)} class:focus={l.focus === item.path} onfocusin={() => (l.focus = item.path)} onclick={() => (l.focus = item.path)}>
        <div class="top">
          {#if item.type !== 'content'}<button class="pic" onclick={() => lookAt(item)} aria-label="Vergrößern">{#if item.picture}<img src={item.picture} alt="" loading="lazy" />{/if}</button>{/if}
          <div class="head">
            <div class="kind muted small">
              {#if item.type === 'content'}<span>Inhalt</span>
              {:else if item.answer.type !== undefined}
                <select value={item.answer.type || item.current.type} onchange={(e) => text(item, 'type', e.currentTarget.value)} aria-label="Typ">
                  {#each Object.entries(item.types) as [key, name]}<option value={key}>{name}</option>{/each}
                </select>
              {:else}<span>{was(item, 'type')}</span>{/if}
              <span class="each">
                <button onclick={() => drop(item)} disabled={applying}>Verwerfen</button>
                <button class="primary" onclick={() => take(item)} disabled={applying}>Ok</button>
              </span>
            </div>
            <button class="was" onclick={() => onopen(item.path)} title="Eintrag ansehen">{item.current.title}</button>
            <span class="muted mono tiny">{item.path}</span>
          </div>
        </div>
        {#each LABEL_FIELDS.filter((f) => f !== 'type') as field}
          {#if item.answer[field] !== undefined && !((field === 'recognizable' || field === 'depicted') && !(item.answer.type || item.current.type).startsWith('image'))}
            <div class="field">
              <label class="name"><input type="checkbox" bind:checked={item.pick[field]} onchange={() => l.touch(item)} />{labelOfField(field)}</label>
              {#if field === 'recognizable'}
                <div class="flags">
                  {#each ['faces', 'buildings'] as const as part}
                    <label><input type="checkbox" checked={item.answer.recognizable?.[part] === true} onchange={(e) => flag(item, part, e.currentTarget.checked)} />{PARTS[part].label}</label>
                  {/each}
                </div>
              {:else if field === 'depicted'}
                <RefField value={item.answer.depicted ?? []} targets={['place', 'thing']} entries={ws.entries} exclude={(item.current.depicted ?? []).map((v) => v.value)} onchange={(ids) => refs(item, ids)} />
              {:else if field === 'tags'}
                <textarea class="wrap" rows="1" autocomplete="off" data-1p-ignore data-lpignore="true" value={item.tagsText} onkeydown={(e) => enter(e, item)} oninput={(e) => tags(item, e.currentTarget.value)}></textarea>
              {:else if field === 'date'}
                <input type="text" autocomplete="off" data-1p-ignore data-lpignore="true" value={item.answer.date ?? ''} oninput={(e) => text(item, 'date', e.currentTarget.value)} />
              {:else if field === 'description' || field === 'teaser' || field === 'summary'}
                <textarea class="wrap" rows="2" value={item.answer[field] ?? ''} oninput={(e) => text(item, field, e.currentTarget.value)}></textarea>
              {:else}
                <textarea class="wrap" rows="1" autocomplete="off" data-1p-ignore data-lpignore="true" value={item.answer[field] ?? ''} onkeydown={(e) => enter(e, item)} oninput={(e) => text(item, field, e.currentTarget.value)}></textarea>
              {/if}
              <span class="old">{was(item, field)}</span>
            </div>
          {/if}
        {/each}
      </section>
    {/each}

    {#if l.failed.length > 0}
      <div class="error-box">
        {#each l.failed as f}<div>{f.title}: {f.message}</div>{/each}
        {#if l.failed.some((f) => f.path)}<button onclick={() => l.retry()} disabled={l.running}>Nochmal</button>{/if}
      </div>
    {/if}
  </div>
</aside>

<style>
  .model { flex: none; width: auto; min-width: 0; margin: 0; padding: 2px 4px; font: inherit; font-size: 0.78rem; color: #666; border: 0; border-radius: 4px; background: transparent; box-shadow: none; appearance: none; cursor: pointer; }
  .model:hover { background: var(--wash); }
  aside { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; min-height: 0; flex: 1; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); }
  .bar { flex: 1; min-width: 40px; height: 6px; border-radius: 999px; background: var(--wash); overflow: hidden; }
  .fill { height: 100%; border-radius: 999px; background: var(--accent); transition: width 0.3s; }
  h2 { margin: 0; font-size: 1rem; }
  .actions, .each { display: flex; gap: 6px; }
  .actions { flex: none; flex-wrap: wrap; justify-content: flex-end; align-items: center; }
  .list { overflow: auto; padding: 6px; display: grid; gap: 8px; align-content: start; min-height: 0; }
  .item { display: grid; gap: 8px; padding: 8px; border: 1px solid var(--line); border-radius: 6px; }
  .item.open { border-color: var(--accent); }
  .item.marked { background: var(--accent-wash); border-color: var(--accent); }
  .item.focus { box-shadow: 0 0 0 2px var(--accent-wash); border-color: var(--accent); }
  .top { display: flex; gap: 10px; align-items: center; min-width: 0; }
  .pic { flex: none; border: 0; background: none; padding: 0; cursor: pointer; }
  .kind { display: flex; flex-wrap: wrap; gap: 4px 6px; align-items: center; white-space: nowrap; }
  .kind select { font-size: 0.8rem; padding: 1px 4px; height: auto; width: auto; }
  .kind .each { margin-left: auto; }
  img { flex: none; width: 96px; height: 72px; object-fit: contain; border-radius: 4px; background: var(--wash); }
  .head { display: grid; gap: 2px; min-width: 0; flex: 1; }
  .was { font-weight: 700; overflow-wrap: anywhere; font-size: 1rem; text-align: left; border: 0; background: none; padding: 0; cursor: pointer; }
  .was:hover { text-decoration: underline; }
  .tiny { font-size: 0.7333rem; overflow-wrap: anywhere; }
  .field { display: grid; gap: 3px; }
  .flags { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 3px 0; }
  .flags label { display: flex; align-items: center; gap: 6px; }
  /* The list of proposals scrolls and would cut off a menu that lies over it: here the menu takes its own room. */
  .field :global(.combo ul) { position: static; box-shadow: none; }
  .name { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 0.8667rem; }
  /* The proposals read as plain text; they only look like fields when the pointer or the cursor is in them. */
  .field input[type='text'], textarea { width: 100%; box-sizing: border-box; font: inherit; border-color: transparent; background: transparent; box-shadow: none; padding: 3px 6px; margin-left: -6px; width: calc(100% + 12px); }
  .field input[type='text']:hover, textarea:hover { border-color: var(--line); }
  .field input[type='text']:focus, textarea:focus { border-color: var(--accent); background: var(--paper); }
  textarea { resize: none; field-sizing: content; min-height: 0; }
  .old { color: var(--muted); text-decoration: line-through; font-size: 0.8rem; overflow-wrap: anywhere; }
  .old:empty { display: none; }
</style>
