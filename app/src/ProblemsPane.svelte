<script lang="ts">
  import { MODEL } from '@editor/core'
  import { idOf, parentIdOf, titleOf, typeOf, type Entry, type FreeText } from './logic.js'
  import type { Workspace } from './workspace.svelte.js'

  let { ws, free, unnamed, onopen }: { ws: Workspace; unnamed: FreeText[]; free: { labels: FreeText[]; types: FreeText[] }; onopen: (path: string) => void } = $props()

  type Problem =
    | { kind: 'duplicate'; key: string; name: string; group: Entry[] }
    | { kind: 'account'; key: string; name: string; account: Entry; person: Entry }
    | { kind: 'missing'; key: string; name: string; id: string; referrers: Entry[] }

  const typeLabel = (entry: Entry) => {
    const type = String(typeOf(entry) ?? entry.data?.type ?? '').split(':')[0]
    return (MODEL.types as Record<string, { label: string }>)[type]?.label ?? type
  }
  /** What tells a group of duplicates apart from others of the same name: the type, and for a place the one above it. */
  function sub(group: Entry[]): string {
    const first = group[0]!
    const up = parentIdOf(first)
    const above = up ? ws.entries.find((e) => idOf(e) === up) : undefined
    return above ? `${typeLabel(first)} · ${titleOf(above)}` : typeLabel(first)
  }

  const problems = $derived<Problem[]>(
    [
      ...ws.duplicateGroups.map((group): Problem => ({ kind: 'duplicate', key: group[0]!.path, name: titleOf(group[0]!), group })),
      ...ws.accountMatches.map((m): Problem => ({ kind: 'account', key: m.account.path, name: titleOf(m.account), ...m })),
      ...ws.danglingRefs.map((p): Problem => ({ kind: 'missing', key: p.id, name: titleOf(p.referrers[0]!), id: p.id, referrers: p.referrers })),
    ].sort((a, b) => a.name.localeCompare(b.name, 'de')),
  )
  /** The problem that is being solved (the server is asked first): its row shows the work, its buttons wait. */
  let doing = $state<string>()
  let chosen = $state<'connect' | 'other'>()
  /** The free texts whose entries are listed. */
  let opened = $state<Record<string, boolean>>({})
  async function solve(key: string, work: () => Promise<boolean>) {
    if (doing) return
    doing = key
    try {
      await work()
    } finally {
      doing = undefined
    }
  }
</script>

{#snippet texts(title: string, list: FreeText[])}
  {#if list.length > 0}
    <h2>{title}</h2>
    <ul>
      {#each list as row (row.where + row.text)}
        {@const key = row.where + row.text}
        <li>
          <button class="card" aria-expanded={opened[key] === true} onclick={() => (opened[key] = !opened[key])}>
            <span class="name">{row.text}</span>
            <span class="meta muted">{row.where}</span>
          </button>
          <span class="count">{row.entries.length}×</span>
          {#if opened[key]}
            <div class="entries">
              {#each row.entries as entry (entry.path)}<button class="ref" onclick={() => onopen(entry.path)}>{titleOf(entry)}</button>{/each}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<aside>
  {#if problems.length > 0}<ul>
    {#each problems as problem (problem.kind + problem.key)}
      {@const key = problem.kind + problem.key}
      <li class:working={doing === key}>
        {#if problem.kind === 'duplicate'}
          <button class="card" onclick={() => onopen(problem.group[0]!.path)}>
            <span class="name">{problem.name}</span>
            <span class="meta muted">{sub(problem.group)}</span>
          </button>
          <span class="count">{problem.group.length}×</span>
          <div class="actions">
            <button class="primary" disabled={!ws.editable || doing !== undefined} aria-busy={doing === key} onclick={() => void solve(key, () => ws.mergeInto(problem.group[0]!.path, problem.group.slice(1).map((e) => e.path)))}>Zusammenführen</button>
          </div>
        {:else if problem.kind === 'account'}
          <button class="card" onclick={() => onopen(problem.person.path)}>
            <span class="name">{problem.name}</span>
            <span class="meta muted">Konto{' · '}Person „{titleOf(problem.person)}“</span>
          </button>
          <div class="actions">
            <button class="primary" disabled={!ws.editable || doing !== undefined} aria-busy={doing === key && chosen === 'connect'} onclick={() => { chosen = 'connect'; void solve(key, () => ws.connectAccount(problem.account.path, idOf(problem.person))) }}>Verbinden</button>
            <button disabled={!ws.editable || doing !== undefined} aria-busy={doing === key && chosen === 'other'} onclick={() => { chosen = 'other'; void solve(key, () => ws.distinguishAccount(problem.account.path, idOf(problem.person))) }}>Andere Person</button>
          </div>
        {:else}
          <button class="card" onclick={() => onopen(problem.referrers[0]!.path)}>
            <span class="name">{problem.name}{problem.referrers.length > 1 ? ` und ${problem.referrers.length - 1} weitere` : ''}</span>
            <span class="meta muted">{typeLabel(problem.referrers[0]!)} · Verweis auf einen fehlenden Eintrag</span>
          </button>
          <div class="actions">
            <button class="primary" disabled={!ws.editable || doing !== undefined} aria-busy={doing === key} onclick={() => void solve(key, () => ws.dropReference(problem.id))}>Entfernen</button>
          </div>
        {/if}
      </li>
    {/each}
  </ul>{/if}
  {@render texts('Zu erkennen', unnamed)}
  {@render texts('Freie Bezeichnungen', free.labels)}
  {@render texts('Freie Typen', free.types)}
</aside>

<style>
  aside { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; min-height: 0; flex: 1; overflow: auto; }
  h2 { margin: 10px 14px 0; font-size: 0.8667rem; font-weight: 600; color: var(--muted); }
  ul { list-style: none; margin: 0; padding: 6px; display: grid; gap: 6px; align-content: start; }
  li { position: relative; border: 1px solid var(--line); border-radius: 6px; }
  .card { display: grid; gap: 2px; width: 100%; text-align: left; border: 0; padding: 7px 8px; border-radius: 6px 6px 0 0; background: none; }
  :global(html:not(.keys)) .card:hover { background: var(--wash); }
  .card:focus, .card:focus-visible { outline: none; box-shadow: none; }
  .name { font-weight: 600; overflow-wrap: anywhere; padding-right: 3rem; }
  .meta { font-size: 0.8667rem; }
  .count { position: absolute; top: 7px; right: 8px; padding: 0 8px; line-height: 1.5; font-size: 0.8rem; border-radius: 999px; background: var(--wash); color: var(--muted); }
  .ref { border: 0; border-radius: 999px; padding: 2px 10px; font-size: 0.8667rem; background: var(--wash); text-align: left; overflow-wrap: anywhere; }
  .entries { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; border-top: 1px solid var(--line); }
  .actions { display: flex; gap: 8px; padding: 8px; border-top: 1px solid var(--line); }
</style>
