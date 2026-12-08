<script lang="ts">
  import { MODEL } from '@editor/core'
  import { shownTitle, titleOf, typeOf } from './logic.js'
  import type { Workspace } from './workspace.svelte.js'
  import { arrowList } from './keys.js'

  // What the submission that is worked on changes in the database, one line each; a click marks the change in the details
  // in the middle (the details have the way to the entry).
  let { ws, onlook }: { ws: Workspace; onlook?: (path: string) => void } = $props()
  const review = $derived(ws.review)

  function mark(path: string, kind: string) {
    review.focus = path
    // An entry that is there opens as its details, with what changed in it; one that was taken out has only the details of the submission.
    if (kind === 'removed' || !onlook) {
      review.detailOpen = true
      return
    }
    review.diffNow++
    onlook(path)
  }

  /** Left on a change: the cursor goes back to the version it belongs to, whose changes fold away. */
  function back(row: HTMLElement): boolean {
    const card = row.closest('li')?.querySelector<HTMLElement>(':scope > button.card')
    if (!card) return false
    card.focus()
    if (card.getAttribute('aria-expanded') === 'true') card.click()
    return true
  }

  /** The id of an entry as it shows in a list: its path without the type folder and the ending. */
  const idPart = (path = '') => path.split('/').slice(2).join('/').replace(/\.yaml$/, '')

  function discard(path: string, kind: string, title: string) {
    if (kind === 'removed' || confirm(kind === 'renamed' ? `Die Umbenennung von „${title}“ verwerfen (mit allem, was dazugehört)?` : `Die Änderung an „${title}“ verwerfen?`)) void ws.discard(path)
  }
</script>

<div class="list" use:arrowList={{ selector: '.item .open', current: '.item.on', back }}>
  {#each ws.changes as change (change.kind + change.entry.path)}
    {@const type = typeOf(change.entry)}
    {@const missing = ws.problems.get(change.entry.path)}
    <div class="item" class:on={review.focus === change.entry.path}>
      <button class="open" onclick={() => mark(change.entry.path, change.kind)}>
        <span class="what">
          <span class="t" class:gone={change.kind === 'removed'}>{shownTitle(change.entry)}</span>
          <span class="muted h">{type ? MODEL.types[type].label : ''}{#if missing}{' · '}{missing.join(', ')}{/if}</span>
        </span>
      </button>
      <button class="x" title={change.kind === 'removed' ? 'Wieder herstellen' : 'Änderung verwerfen'} onclick={() => discard(change.entry.path, change.kind, titleOf(change.entry))}>{change.kind === 'removed' ? 'Wiederherstellen' : 'Verwerfen'}</button>
    </div>
  {/each}
</div>

<style>
  .list { padding: 4px 6px; border-top: 1px solid var(--line); }
  .list:empty { display: none; }
  .item { display: flex; align-items: center; border-radius: 6px; }
  :global(html:not(.keys)) .item:hover { background: var(--wash); }
  .item.on { background: var(--accent-wash); }
  .item > button:not(.x) { border: 0; background: none; padding: 5px 6px; }
  .open:focus, .open:focus-visible { outline: none; box-shadow: none; }
  .open { scroll-margin-block: 10px; display: flex; gap: 8px; align-items: center; flex: 1; min-width: 0; text-align: left; }
  .x { flex: none; margin-right: 6px; padding: 2px 10px; font-size: 0.8rem; opacity: 0; }
  :global(html:not(.keys)) .item:hover .x, .x:focus-visible { opacity: 1; }
  .what { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .t.gone { text-decoration: line-through; color: var(--muted); }
  .h { font-size: 0.8rem; }
</style>
