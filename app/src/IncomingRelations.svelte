<script lang="ts">
  import PeriodInput from './PeriodInput.svelte'
  import { KINDS, periodText, relationLabel } from '@editor/core'
  import { idOf, incomingRelations, referrersOf, titleOf, typeOf, withRelation, type Entry } from './logic.js'
  import type { Workspace } from './workspace.svelte.js'
  import Combobox from './Combobox.svelte'
  import type { Option } from './combo.js'

  let { ws, entry, readonly = false }: { ws: Workspace; entry: Entry; readonly?: boolean } = $props()

  const id = $derived(idOf(entry))
  const type = $derived(typeOf(entry) ?? '')
  // The relations are written at the entry that has the kind; the entries that have one with this one are read, and shown from this side.
  $effect(() => {
    const missing = referrersOf(id, ws.entries).filter((e) => e.unloaded).map((e) => e.path)
    if (missing.length > 0) void ws.ensure(missing)
  })
  const incoming = $derived(incomingRelations(id, ws.entries))

  // Adding from this side: an entry that can have a relation of some kind with this one, and the kind.
  const OTHER = '*'
  const fits = (holderType: string | undefined) => Object.entries(KINDS).filter(([, spec]) => holderType !== undefined && spec.on.includes(holderType) && spec.with?.ref.includes(type))
  const holders = $derived<Option[]>(
    ws.entries
      .filter((e) => idOf(e) !== id && typeOf(e) !== undefined && fits(typeOf(e)).length > 0)
      .sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'de'))
      .map((e) => ({ value: e.path, label: titleOf(e) })),
  )
  let holder = $state('')
  let kind = $state('')
  let role = $state('')
  let period = $state('')
  let periodKey = $state(0)
  let problem = $state('')
  const chosen = $derived(ws.entries.find((e) => e.path === holder))
  const choices = $derived<Option[]>([...fits(chosen && typeOf(chosen)).map(([key, spec]) => ({ value: key, label: spec.label })), { value: OTHER, label: 'Andere Art …' }])
  const ready = $derived(chosen !== undefined && (kind === OTHER ? role.trim() !== '' : kind !== ''))

  async function add() {
    problem = ''
    if (!holder || !ready) return
    try {
      await ws.ensure([holder])
      const now = ws.entries.find((e) => e.path === holder)
      if (!now) return
      ws.setTextOf(now.path, withRelation(now, { ...(kind === OTHER ? { role } : { kind }), with: id, period }))
      holder = ''
      kind = ''
      role = ''
      period = ''
      periodKey++
    } catch (error) {
      problem = (error as Error).message
    }
  }
</script>

{#if readonly && incoming.length === 0}{:else}
<section class="incoming">
  <h2>Relationen von anderen Einträgen</h2>
  <ul>
    {#each incoming as { from, relation }, i (from.path + i)}
      <li>
        <button type="button" class="link" onclick={() => ws.select(from.path)}>{titleOf(from)}</button>
        <span>{relationLabel(relation, from.data)} {titleOf(entry)}</span>
        {#if relation.period}<span class="when">{periodText(relation.period)}</span>{/if}
      </li>
    {/each}
  </ul>
  {#if !readonly}
  <div class="add">
    <Combobox options={holders} value={holder} label="Eintrag" placeholder="Eintrag" onpick={(path) => { holder = path; kind = ''; role = '' }} />
    {#if chosen}
      <Combobox options={choices} value={kind} label="Art" placeholder="Art" onpick={(choice) => (kind = choice)} />
      {#if kind === OTHER}<input type="text" placeholder="Art" autocomplete="off" bind:value={role} aria-label="Art" />{/if}
      {#key periodKey}<PeriodInput value={period || undefined} onchange={(next) => (period = next ?? '')} />{/key}
      <button type="button" onclick={add} disabled={!ready} title="Hinzufügen" aria-label="Hinzufügen">+</button>
    {/if}
  </div>
  {/if}
  {#if problem}<div class="issue">{problem}</div>{/if}
</section>
{/if}

<style>
  .incoming { margin-top: 24px; padding-top: 12px; border-top: 1px solid var(--line); }
  h2 { font-size: 1.1rem; margin: 0 0 8px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 8px; align-items: baseline; padding: 2px 0; }
  .link { border: 0; background: none; padding: 0; color: var(--accent); font: inherit; cursor: pointer; text-align: left; }
  .when { white-space: nowrap; color: var(--muted); }
  .add { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
  .add input { width: 10rem; }
  .issue { color: var(--bad); font-size: 0.8667rem; margin-top: 3px; }
</style>
