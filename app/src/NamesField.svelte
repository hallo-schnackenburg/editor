<script lang="ts">
  import { nameKindsFor, nameLabel, type NameValue, type Source, type Sources } from '@editor/core'
  import { tick, untrack } from 'svelte'
  import { cleanName, type Entry } from './logic.js'
  import PeriodInput from './PeriodInput.svelte'
  import Extra, { ONE_LINE } from './Extra.svelte'
  import SuggestField from './SuggestField.svelte'
  import { noNewline } from './text.js'

  // The names of an entry. One that says nothing more is a plain field, as long as it is the only one; otherwise each has its kind and its period,
  // the sources and the note are behind "…". `id` is the id of the first field, `onleave` runs when it is left.
  let { width, value, id, type, labels, sources, entries, make, onchange, onleave }: { width: number; value: NameValue[]; id: string; type: string; labels: readonly string[]; sources: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (names: NameValue[]) => void; onleave?: () => void } = $props()

  const kinds = $derived(nameKindsFor(type))
  const suggestions = $derived([...kinds.map(([, label]) => label), ...labels.filter((label) => !kinds.some(([, l]) => l === label))])

  const filled = (names: NameValue[]): NameValue[] => (names.length > 0 ? names.map((n) => ({ ...n })) : [{ value: '' }])
  // The rows are kept here: a row without a name yet must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<NameValue[]>(filled(value))
  let more = $state<Record<number, boolean>>({})
  let box: HTMLElement | undefined

  const says = (row: NameValue) => Boolean(row.kind || row.period || row.sources?.length || row.note)
  const hasMore = (row: NameValue) => Boolean(row.sources?.length || row.note)
  const plain = $derived(rows.length === 1 && !says(rows[0]) && !more[0])

  async function add() {
    rows.push({ value: '' })
    await tick()
    const made = box?.querySelectorAll(':scope > .row')
    made?.[made.length - 1]?.querySelector<HTMLElement>('textarea')?.focus()
  }
  /** The cursor goes to the next field of the row that is still empty. */
  async function advance(i: number) {
    await tick()
    const fields = [...(box?.querySelectorAll(':scope > .row')[i]?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.line:first-child input, .line:first-child textarea') ?? [])]
    fields.find((f) => f.value === '')?.focus()
  }
  const emit = () => onchange($state.snapshot(rows))

  function setKind(row: NameValue, text: string) {
    const known = kinds.find(([, label]) => label.toLowerCase() === text.trim().toLowerCase())
    delete row.kind
    delete row.label
    if (known) row.kind = known[0]
    else if (text) {
      row.kind = 'other'
      row.label = text
    }
    emit()
  }
  function set<K extends 'period' | 'note' | 'sources'>(row: NameValue, part: K, now: NameValue[K]) {
    if (now === undefined || now.length === 0) delete row[part]
    else row[part] = now
    emit()
  }

  // Changed from outside (an undo, a renaming): what the entry has is shown. Rows without a name are not the entry's, they stay.
  const norm = (names: NameValue[]) => JSON.stringify(names.flatMap((n) => { const c = cleanName(n); return c ? [[c.value.trim(), c.kind, c.label?.trim(), c.period, c.sources, c.note?.trim()]] : [] }))
  $effect(() => {
    const names = value
    untrack(() => {
      if (norm(names) === norm(rows)) return
      rows = filled(names)
      more = {}
    })
  })

  const inline = $derived(width >= ONE_LINE)
</script>

{#snippet extra(row: NameValue)}
  <Extra keys={row.sources ?? []} note={row.note ?? ''} {sources} {entries} {inline} {make} onkeys={(keys) => set(row, 'sources', keys)} onnote={(note) => set(row, 'note', note)} />
{/snippet}

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    <div class="row">
      <div class="line" class:inline>
        <textarea id={i === 0 ? id : undefined} class="value wrap" class:only={plain} rows="1" autocomplete="off" aria-label={i === 0 ? undefined : 'Name'} placeholder={i === 0 ? undefined : 'Name'} bind:value={row.value} onkeydown={noNewline} oninput={emit} onchange={() => onleave?.()}></textarea>
        {#if !plain}<div class="kind"><SuggestField label="Art" text={nameLabel(row)} {suggestions} ontext={(text) => setKind(row, text)} onpicked={() => void advance(i)} /></div>{/if}
        <!-- The period and the buttons of a row stay together: the "+" never stands alone on a line. -->
        <span class="tail">
          {#if !plain}<PeriodInput value={row.period} onchange={(period) => set(row, 'period', period)} />{/if}
          {#if inline && (more[i] || hasMore(row))}{@render extra(row)}{/if}
          <button type="button" class="more" class:on={more[i] || hasMore(row)} title="Quellen und Notiz" aria-label="Quellen und Notiz" aria-expanded={more[i] || hasMore(row)} onclick={() => (more[i] = !more[i])}>…</button>
          {#if rows.length > 1}<button type="button" class="remove" title="Entfernen" aria-label="Name entfernen" onclick={() => { rows.splice(i, 1); more = {}; emit() }}>×</button>{/if}
          {#if i === rows.length - 1}<button type="button" onclick={add} title="Hinzufügen" aria-label="Weiteren Namen hinzufügen">+</button>{:else}<button type="button" class="blank" disabled aria-hidden="true">+</button>{/if}
        </span>
      </div>
      {#if !inline && (more[i] || hasMore(row))}{@render extra(row)}{/if}
    </div>
  {/each}
</div>

<style>
  /* More space between two names than inside one that takes several lines. */
  .rows { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; flex-direction: column; gap: 6px; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; }
  .value { flex: 1 1 14rem; width: auto; min-width: 0; }
  .value.only { flex: 1 1 0; }
  .kind { flex: 0 1 11rem; min-width: 8rem; }
  .line.inline { flex-wrap: nowrap; }
  .tail { display: flex; max-width: 100%; gap: 6px; align-items: center; min-width: 0; }
  .tail :global(.period) { flex: 0 1 9rem; min-width: 5rem; }
  .more, .remove { border: 0; background: none; line-height: 1; padding: 2px 6px; min-height: 2.25rem; color: var(--muted); }
  .more.on { color: var(--accent); }
  /* The place of the "+" in the rows above the last one: the fields stand below each other. */
  .blank { visibility: hidden; }
  .remove { font-size: 1.2rem; }
</style>
