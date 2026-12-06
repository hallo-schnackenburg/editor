<script lang="ts">
  import { MODEL_CHOICES, spend, type ModelChoice } from './spend.svelte.js'
  import { LABEL_FIELDS, labelOfField, type LabelField } from './labeling.js'
  import { BATCH, type Proposal } from './labeling.svelte.js'
  import { MODEL } from '@editor/core'
  import type { Workspace } from './workspace.svelte.js'
  import { untrack } from 'svelte'

  let { ws, onopen }: { ws: Workspace; onopen: (path: string) => void } = $props()
  const l = $derived(ws.labeling)
  const filled = (item: Proposal, field: LabelField) => (field === 'tags' ? (item.answer.tags?.length ?? 0) > 0 : !!item.answer[field])
  const takes = (item: Proposal, field: LabelField) => item.pick[field] && filled(item, field)
  const count = (item: Proposal) => LABEL_FIELDS.filter((f) => takes(item, f)).length
  const was = (item: Proposal, field: LabelField) => (field === 'tags' ? item.current.tags.filter((t) => !t.startsWith('_')).join(', ') : field === 'subtype' ? (item.subtypes[item.current.subtype] ?? item.current.subtype) : item.current[field])
  const kindOf = (item: Proposal) => item.type === 'content' ? 'Inhalt' : ((MODEL.types.object as unknown as { kinds: Record<string, { label: string }> }).kinds[item.kind]?.label ?? 'Objekt')
  let applying = $state(false)
  async function apply(only?: Proposal[]) {
    applying = true
    try {
      await l.apply(only)
    } finally {
      applying = false
    }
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
  // A list of proposals that is shown anew (a run, the next ones, a new try) starts with its first one selected and open in the middle.
  $effect(() => {
    const first = l.items[0]
    if (first && !l.items.some((i) => i.path === l.focus)) untrack(() => go(first))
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
    if (!applying && count(item) > 0) void take(item)
  }
  const text = (item: Proposal, field: Exclude<LabelField, 'tags'>, value: string) => {
    item.answer[field] = value
    item.pick[field] = true
  }
  const tags = (item: Proposal, value: string) => {
    item.tagsText = value
    item.answer.tags = value.split(',').map((t) => t.trim()).filter(Boolean)
    item.pick.tags = true
  }
</script>

<aside>
  <header>
    <div>
      <h2>Hübschen</h2>
      <div class="muted small">{l.done} / {l.total}{#if l.items.length > 0}{` · ${l.items.length} mit Vorschlag`}{/if}</div>
    </div>
    <div class="actions">
      {#if l.skipped.length > 0}<button onclick={() => l.includeSkipped()}>{l.skipped.length} schon gehübscht · trotzdem prüfen</button>{/if}
      <select class="model" aria-label="Modell" value={spend.labelModel} onchange={(event) => spend.chooseLabel(event.currentTarget.value as ModelChoice)}>
        {#each MODEL_CHOICES as choice (choice.key)}<option value={choice.key}>{choice.label}</option>{/each}
      </select>
      {#if !l.auto && !l.running && l.queue.length > 0}<button onclick={() => void l.more()}>Nächste {Math.min(BATCH, l.queue.length)} prüfen</button>{/if}
      {#if l.queue.length > 0 || l.running}<button onclick={() => l.toggle()} aria-label={l.auto ? 'Pause' : 'Weiter'} aria-pressed={l.auto}>{l.auto ? '⏸' : '▶'}</button>{/if}
      <button onclick={() => l.close()} disabled={applying}>Abbrechen</button>
    </div>
  </header>

  <div class="list">
    {#each l.items as item (item.path)}
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <section class="item" class:open={ws.selectedPath === item.path} class:focus={l.focus === item.path} onfocusin={() => (l.focus = item.path)} onclick={() => (l.focus = item.path)}>
        <div class="top">
          {#if item.type !== 'content'}<button class="pic" onclick={() => onopen(item.path)} title="Eintrag ansehen">{#if item.picture}<img src={item.picture} alt="" loading="lazy" />{/if}</button>{/if}
          <div class="head">
            <div class="kind muted small">
              <span>{item.type === 'content' ? 'Inhalt' : `Objekt · ${kindOf(item)}`}</span>
              {#if item.answer.subtype !== undefined}
                <span>·</span>
                <select value={item.answer.subtype} onchange={(e) => text(item, 'subtype', e.currentTarget.value)} aria-label="Untertyp">
                  <option value="">--</option>
                  {#each Object.entries(item.subtypes) as [key, name]}<option value={key}>{name}</option>{/each}
                </select>
              {:else if item.current.subtype}<span>· {item.subtypes[item.current.subtype] ?? item.current.subtype}</span>{/if}
              <span class="each">
                <button onclick={() => drop(item)} disabled={applying}>Verwerfen</button>
                <button class="primary" onclick={() => take(item)} disabled={applying || count(item) === 0}>Übernehmen ({count(item)})</button>
              </span>
            </div>
            <button class="was" onclick={() => onopen(item.path)} title="Eintrag ansehen">{item.current.title}</button>
            <span class="muted mono tiny">{item.path}</span>
          </div>
        </div>
        {#each LABEL_FIELDS.filter((f) => f !== 'subtype') as field}
          {#if item.answer[field] !== undefined}
            <div class="field">
              <label class="name"><input type="checkbox" bind:checked={item.pick[field]} />{labelOfField(field)}</label>
              {#if field === 'tags'}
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
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--line); }
  h2 { margin: 0; font-size: 1rem; }
  .actions, .each { display: flex; gap: 6px; }
  .actions { flex-wrap: wrap; justify-content: flex-end; }
  .list { overflow: auto; padding: 6px; display: grid; gap: 8px; align-content: start; min-height: 0; }
  .item { display: grid; gap: 8px; padding: 8px; border: 1px solid var(--line); border-radius: 6px; }
  .item.open { border-color: var(--accent); }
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
  .name { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 0.8667rem; }
  /* The proposals read as plain text; they only look like fields when the pointer or the cursor is in them. */
  .field input[type='text'], textarea { width: 100%; box-sizing: border-box; font: inherit; border-color: transparent; background: transparent; box-shadow: none; padding: 3px 6px; margin-left: -6px; width: calc(100% + 12px); }
  .field input[type='text']:hover, textarea:hover { border-color: var(--line); }
  .field input[type='text']:focus, textarea:focus { border-color: var(--accent); background: var(--paper); }
  textarea { resize: none; field-sizing: content; min-height: 0; }
  .old { color: var(--muted); text-decoration: line-through; font-size: 0.8rem; overflow-wrap: anywhere; }
  .old:empty { display: none; }
</style>
