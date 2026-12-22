<script lang="ts">
  import { noNewline } from './text.js'
  import { tick, untrack } from 'svelte'
  import { KINDS, kindSpec, kindsFor, relationLabel, type Source, type Sources } from '@editor/core'
  import { cleanRelation, completeRelations, idOf, typeOf, type Entry, type Relation } from './logic.js'
  import Combobox from './Combobox.svelte'
  import type { Option } from './combo.js'
  import RefField from './RefField.svelte'
  import Extra, { ONE_LINE } from './Extra.svelte'
  import SuggestField from './SuggestField.svelte'
  import PeriodInput from './PeriodInput.svelte'

  let { width, value, entries, self, type, gender, anyTarget, titles, sources, make, onchange }: { width: number; gender?: unknown; value: Relation[]; entries: Entry[]; self: string; type: string; anyTarget: readonly string[]; titles: readonly string[]; sources: Sources; make: (source: Source) => string; onchange: (relations: Relation[]) => void } = $props()

  // A relation is read as a sentence: its kind brings the fields it needs ("Bürgermeister" "Ort" "Zeitraum"). What fits no kind is
  // written with a free role. The sources and the note are behind "…".
  const OTHER = '*'
  const kinds = $derived<Option[]>([...kindsFor(type).map(([key, spec]) => ({ value: key, label: spec.label })), { value: OTHER, label: 'Andere Art …' }])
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
    fields.find((f) => f.value === '')?.focus()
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

  function pick(row: Relation, choice: string) {
    if (choice === OTHER) {
      delete row.kind
      row.role = ''
    } else {
      row.kind = choice
      delete row.role
      const spec = KINDS[choice]
      // What the kind does not take goes.
      if (!spec.with) delete row.with
      else if (row.with && !spec.with.ref.includes(typeOf(entries.find((e) => idOf(e) === row.with) ?? { path: '', text: '', saved: '' }) ?? '')) delete row.with
      if (!spec.name) delete row.name
    }
    emit()
    void advance(rows.indexOf(row))
  }
  // What is typed and is no kind is an office: the kind `office`, with the text as its title.
  const office = (row: Relation, query: string) => {
    const text = query.trim()
    if (text.length < 2 || !kindsFor(type).some(([key]) => key === 'office') || kinds.some((o) => o.label.toLowerCase() === text.toLowerCase())) return []
    return [{ label: `Amt „${text}“`, run: () => {
      row.kind = 'office'
      row.name = text
      delete row.role
      emit()
      void advance(rows.indexOf(row))
    } }]
  }
  const clear = (row: Relation) => {
    delete row.kind
    delete row.role
    delete row.with
    emit()
  }

  /** An office has a title too: its row takes more. */
  const inlineOf = (row: Relation) => width >= (kindSpec(row)?.name ? ONE_LINE + 350 : ONE_LINE)
</script>

{#snippet extra(row: Relation, inline: boolean)}
  <Extra keys={row.sources ?? []} note={row.note ?? ''} {sources} {entries} {inline} {make} onkeys={(keys) => { row.sources = keys; emit() }} onnote={(note) => { row.note = note; emit() }} />
{/snippet}

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    {@const spec = kindSpec(row)}
    {@const inline = inlineOf(row)}
    <div class="row">
      <div class="line">
        {#if row.kind && spec}
          <button type="button" class="kind" title="Andere Art wählen" onclick={() => clear(row)}>{relationLabel({ kind: row.kind }, { gender })}</button>
          {#if spec.name}
            <div class="title" class:inline><SuggestField label={spec.name.label} text={row.name ?? ''} suggestions={titles} ontext={(text) => { row.name = text; emit() }} onpicked={() => void advance(i)} /></div>
          {/if}
          {#if spec.with}
            <div class="slot"><RefField value={row.with ? [row.with] : []} targets={spec.with.ref} kinds={spec.with.kinds} placeholder={spec.with.label} max={1} {entries} exclude={[self]} onchange={(ids) => { row.with = ids[0]; emit(); if (ids[0]) void advance(i) }} /></div>
          {/if}
        {:else if row.role !== undefined}
          <textarea class="role wrap" rows="1" autocomplete="off" placeholder="Art" aria-label="Art" bind:value={row.role} onkeydown={noNewline} oninput={emit}></textarea>
          <div class="slot"><RefField value={row.with ? [row.with] : []} targets={anyTarget} placeholder="Gegenüber" max={1} {entries} exclude={[self]} onchange={(ids) => { row.with = ids[0]; emit(); if (ids[0]) void advance(i) }} /></div>
        {:else}
          <Combobox options={kinds} label="Art" placeholder="Relation" onpick={(choice) => pick(row, choice)} creates={(query) => office(row, query)} />
        {/if}
        <!-- The period and the buttons of a row stay together: the "+" never stands alone on a line. -->
        <span class="tail">
        {#if row.kind ? spec?.period : row.role !== undefined}
          <PeriodInput value={row.period} onchange={(period) => { row.period = period; emit() }} />
        {/if}
        {#if inline && ((row.kind || row.role !== undefined) && (more[i] || hasMore(row)))}{@render extra(row, inline)}{/if}
        {#if row.kind || row.role !== undefined}
          <button type="button" class="more" class:on={more[i] || hasMore(row)} title="Quellen und Notiz" onclick={() => (more[i] = !more[i])}>…</button>
        {/if}
        <button type="button" class="remove" title="Entfernen" onclick={() => { rows.splice(i, 1); more = {}; emit() }}>×</button>
        {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Relation hinzufügen">+</button>{/if}
        </span>
      </div>
      {#if !inline && ((row.kind || row.role !== undefined) && (more[i] || hasMore(row)))}{@render extra(row, inline)}{/if}
    </div>
  {/each}
  {#if rows.length === 0}<button type="button" onclick={add} title="Hinzufügen" aria-label="Relation hinzufügen">+</button>{/if}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
  .row { display: flex; flex-direction: column; gap: 6px; width: 100%; }
  .line { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; --h: 2.5rem; }
  .kind { border: 0; background: var(--accent-wash); color: var(--accent); border-radius: 999px; padding: 0 14px; min-height: var(--h); font: inherit; cursor: pointer; }
  /* The kind, the other entry and the text fields of a row are equally high. */
  .slot :global(.chip) { min-height: var(--h); padding-left: 14px; padding-right: 8px; box-sizing: border-box; }
  .line :global(textarea.wrap) { min-height: var(--h); box-sizing: border-box; }
  .role { flex: 0 1 12rem; min-width: 8rem; }
  .slot { flex: 0 1 auto; }
  .slot :global(.combo), .title { width: 16rem; max-width: 100%; }
  .title.inline { width: 11rem; }
  .tail { display: flex; gap: 8px; align-items: center; }
  .more, .remove { border: 0; background: none; line-height: 1; padding: 2px 6px; color: var(--muted); }
  .more.on { color: var(--accent); }
  .remove { font-size: 1.2rem; }
</style>
