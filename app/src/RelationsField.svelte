<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { KINDS, kindSpec, kindsFor, nameSpec, namesFor, relationLabel, relationName, type Source, type Sources } from '@editor/core'
  import { cleanRelation, completeRelations, idOf, typeOf, type Entry, type Relation } from './logic.js'
  import Combobox from './Combobox.svelte'
  import type { Option } from './combo.js'
  import RefField from './RefField.svelte'
  import Extra, { ONE_LINE } from './Extra.svelte'
  import SuggestField from './SuggestField.svelte'
  import PeriodInput from './PeriodInput.svelte'

  let { width, value, entries, self, type, gender, used, sources, make, onchange }: { width: number; gender?: unknown; value: Relation[]; entries: Entry[]; self: string; type: string; used: readonly string[]; sources: Sources; make: (source: Source) => string; onchange: (relations: Relation[]) => void } = $props()

  // A relation has a kind, a name (known ones are offered, any text counts) and a counterpart. The sources and the note are behind "…".
  // A kind is also found by its names: "Mutter" offers "Mutter von", which chooses the kind and the name at once.
  const kinds = $derived<Option[]>(kindsFor(type).map(([key, spec]) => ({ value: key, label: spec.label })))
  // svelte-ignore state_referenced_locally
  let rows = $state<Relation[]>(value.map((r) => ({ ...r })))
  let more = $state<Record<number, boolean>>({})
  let box: HTMLElement | undefined
  /** A new row: the cursor goes to its first field. */
  async function add() {
    rows.push({})
    await tick()
    const made = box?.querySelectorAll(':scope > .row')
    made?.[made.length - 1]?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')?.focus()
  }
  /** The cursor goes to the next field of the row that is still empty (kind chosen: the counterpart; counterpart chosen: the period). */
  async function advance(i: number) {
    await tick()
    const row = box?.querySelectorAll(':scope > .row')[i]
    const fields = [...(row?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.line input, .line textarea') ?? [])]
    fields.find((f) => f.value === '' && !f.closest('.optional'))?.focus()
  }
  const emit = () => onchange(rows.map(cleanRelation))

  // Changed from outside (the assistant wrote one): what the entry has is shown. Rows that are not complete are not the entry's, they stay.
  $effect(() => {
    const list = value
    untrack(() => {
      if (JSON.stringify(list) !== JSON.stringify(completeRelations(type, rows))) rows = list.map((r) => ({ ...r }))
    })
  })
  const hasMore = (row: Relation) => Boolean(row.sources?.length || row.note)

  function pick(row: Relation, choice: string, name?: string) {
    row.kind = choice
    // A kind with one known name has it at once.
    const known = Object.keys(KINDS[choice].names)
    if (name ?? (!row.name && known.length === 1)) row.name = name ?? known[0]
    // A counterpart the kind does not take goes.
    if (row.with && !KINDS[choice].with.ref.includes(typeOf(entries.find((e) => idOf(e) === row.with) ?? { path: '', text: '', saved: '' }) ?? '')) delete row.with
    emit()
    void advance(rows.indexOf(row))
  }
  const named = (row: Relation, query: string) => {
    const text = query.trim().toLowerCase()
    if (text.length < 2) return []
    return kindsFor(type).flatMap(([kind, spec]) =>
      Object.keys(spec.names).flatMap((name) => {
        const label = relationLabel({ kind, name }, { gender })
        return [label, spec.names[name].label, ...Object.values(spec.names[name].forms ?? {})].some((l) => l.toLowerCase().includes(text)) ? [{ label: `${label} · ${spec.label}`, run: () => pick(row, kind, name) }] : []
      }),
    )
  }
  /** What the name of a relation of this kind can be: the known ones, then the texts used so far. */
  const namesOf = (kind: string): string[] => [...new Set([...namesFor(kind, { gender }), ...used.flatMap((u) => (u.startsWith(`${kind}:`) ? [u.slice(kind.length + 1)] : []))])]
  const clear = (row: Relation) => {
    // A name of the kind says nothing in another one.
    if (nameSpec(row)) delete row.name
    delete row.kind
    emit()
  }

  const inline = $derived(width >= ONE_LINE + 350)
</script>

{#snippet extra(row: Relation, inline: boolean)}
  <Extra keys={row.sources ?? []} note={row.note ?? ''} {sources} {entries} {inline} {make} onkeys={(keys) => { row.sources = keys; emit() }} onnote={(note) => { row.note = note; emit() }} />
{/snippet}

<div class="rows" class:inline bind:this={box}>
  {#each rows as row, i}
    {@const spec = kindSpec(row)}
    <div class="row">
      <div class="line">
        {#if row.kind && spec}
          <!-- What it is on one line, with whom and when on the next; side by side where there is room. -->
          <div class="what" class:inline>
          <button type="button" class="kind" title="Andere Art wählen" onclick={() => clear(row)}>{spec.label}</button>
          <div class="title" class:optional={spec.nameOptional}><SuggestField label="Bezeichnung" late text={row.name ? relationLabel(row, { gender }) : ''} suggestions={namesOf(row.kind)} ontext={(text) => { row.name = relationName(row.kind, text); emit() }} onpicked={() => void advance(i)} /></div>
          </div>
          <div class="slot"><RefField value={row.with ? [row.with] : []} targets={spec.with.ref} placeholder={spec.with.label} max={1} {entries} exclude={[self]} onchange={(ids) => { row.with = ids[0]; emit(); if (ids[0]) void advance(i) }} /></div>
        {:else}
          <Combobox options={kinds} label="Art" placeholder="Art" onpick={(choice) => pick(row, choice)} creates={(query) => named(row, query)} />
        {/if}
        <!-- The period and the buttons of a row stay together: the "+" never stands alone on a line. -->
        <span class="tail">
        {#if row.kind}
          <PeriodInput value={row.period} onchange={(period) => { row.period = period; emit() }} />
        {/if}
        {#if inline && (row.kind && (more[i] || hasMore(row)))}{@render extra(row, inline)}{/if}
        {#if row.kind}
          <button type="button" class="more" class:on={more[i] || hasMore(row)} title="Quellen und Notiz" onclick={() => (more[i] = !more[i])}>…</button>
        {/if}
        <button type="button" class="remove" title="Entfernen" onclick={() => { rows.splice(i, 1); more = {}; emit() }}>×</button>
        {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Relation hinzufügen">+</button>{/if}
        </span>
      </div>
      {#if !inline && (row.kind && (more[i] || hasMore(row)))}{@render extra(row, inline)}{/if}
    </div>
  {/each}
  {#if rows.length === 0}<button type="button" onclick={add} title="Hinzufügen" aria-label="Relation hinzufügen">+</button>{/if}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 18px; align-items: flex-start; }
  .rows.inline { gap: 8px; }
  .row { display: flex; flex-direction: column; gap: 6px; width: 100%; }
  .line { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; --h: 2.5rem; }
  .kind { border: 0; background: var(--accent-wash); color: var(--accent); border-radius: 999px; padding: 0 14px; min-height: var(--h); font: inherit; cursor: pointer; }
  /* The kind, the other entry and the text fields of a row are equally high. */
  .slot :global(.chip) { min-height: var(--h); padding-left: 14px; padding-right: 8px; box-sizing: border-box; }
  .line :global(textarea.wrap) { min-height: var(--h); box-sizing: border-box; }
  .slot { flex: 0 1 auto; }
  .slot :global(.combo) { width: 16rem; max-width: 100%; }
  .what { display: flex; flex: 1 1 100%; gap: 8px; align-items: center; min-width: 0; }
  .what.inline { flex: 0 0 auto; }
  .title { flex: 0 1 16rem; min-width: 0; }
  .inline > .title { flex: none; width: 13rem; }
  .tail { display: flex; max-width: 100%; min-width: 0; gap: 6px; align-items: center; }
  .tail :global(.period) { flex: 0 1 9rem; min-width: 5rem; }
  .more, .remove { border: 0; background: none; line-height: 1; padding: 2px 6px; color: var(--muted); }
  .more.on { color: var(--accent); }
  .remove { font-size: 1.2rem; }
</style>
