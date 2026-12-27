<script lang="ts">
  import { cleanValue, isCurrent, type Source, type Sources, type Value, type ValuesSpec } from '@editor/core'
  import { tick, untrack } from 'svelte'
  import { type Entry } from './logic.js'
  import { noNewline } from './text.js'
  import PeriodInput from './PeriodInput.svelte'
  import RefField from './RefField.svelte'
  import Extra, { ONE_LINE } from './Extra.svelte'
  import SuggestField from './SuggestField.svelte'

  // The values of a field that can change or be disputed: dates, entries, texts, or a choice with free entry. One that says nothing more is a plain field;
  // with several each has its period, the sources and the note are behind "…". `locked`: what holds now is set in the tree, only the earlier ones here.
  let { width, value, id, spec, labels = [], locked = false, sources, entries, exclude = [], make, onchange }: { width: number; value: Value[]; id: string; spec: ValuesSpec; labels?: readonly string[]; locked?: boolean; sources: Sources; entries: Entry[]; exclude?: readonly string[]; make: (source: Source) => string; onchange: (values: Value[]) => void } = $props()

  const options = $derived(Object.entries(spec.options ?? {}).filter(([key]) => key !== 'other'))
  const suggestions = $derived([...options.map(([, label]) => label), ...labels.filter((label) => !options.some(([, l]) => l === label))])

  const filled = (values: Value[]): Value[] => (values.length > 0 ? values.map((v) => ({ ...v })) : [{ value: '' }])
  // The rows are kept here: a row without a value yet must stay while it is being filled in.
  // svelte-ignore state_referenced_locally
  let rows = $state<Value[]>(filled(value))
  let more = $state<Record<number, boolean>>({})
  let box: HTMLElement | undefined

  const hasMore = (row: Value) => Boolean(row.sources?.length || row.note)
  const several = $derived(rows.length > 1)
  /** What the tree says: the topmost value that holds now. */
  const fixed = $derived(locked ? rows.findIndex((r) => r.value !== '' && isCurrent(r.period)) : -1)

  async function add() {
    // What is added beside a value that only one can have at a time held earlier.
    rows.push({ value: '', ...(spec.period && !spec.many && rows.some((r) => r.value && isCurrent(r.period)) ? { period: '/' } : {}) })
    await tick()
    const made = box?.querySelectorAll(':scope > .row')
    made?.[made.length - 1]?.querySelector<HTMLElement>('input, textarea')?.focus()
  }
  /** The cursor goes to the next field of the row that is still empty. */
  async function advance(i: number) {
    await tick()
    const fields = [...(box?.querySelectorAll(':scope > .row')[i]?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.line:first-child input, .line:first-child textarea') ?? [])]
    fields.find((f) => f.value === '')?.focus()
  }
  const emit = () => onchange($state.snapshot(rows).filter((r) => r.value.trim()))

  function setText(row: Value, text: string) {
    if (spec.of === 'text') {
      row.value = text
      return emit()
    }
    const known = options.find(([, label]) => label.toLowerCase() === text.trim().toLowerCase())
    delete row.label
    row.value = known ? known[0] : text ? 'other' : ''
    if (!known && text) row.label = text
    emit()
  }
  const shown = (row: Value): string => (row.value === 'other' && spec.of !== 'text' ? (row.label ?? '') : (spec.options?.[row.value] ?? row.value))
  /** A name of its own; an address is where it is to be found, and its site the name. */
  function named(row: Value, text: string) {
    row.value = 'other'
    row.label = text
    if (!spec.find || !/^https?:\/\/\S+\.\S+$/.test(text)) return
    try {
      row.label = new URL(text).hostname.replace(/^www\./, '')
      row.uri = text
    } catch {
      // no address: it stays a name
    }
  }
  function set<K extends 'period' | 'note' | 'sources' | 'uri'>(row: Value, part: K, now: Value[K]) {
    if (now === undefined || now.length === 0) delete row[part]
    else row[part] = now
    emit()
  }
  function remove(i: number) {
    rows.splice(i, 1)
    if (rows.length === 0) rows.push({ value: '' })
    more = {}
    emit()
  }

  // Changed from outside (an undo, the assistant, the tree): what the entry has is shown. Rows without a value are not the entry's, they stay.
  const norm = (values: Value[]) => JSON.stringify(values.flatMap((v) => cleanValue($state.snapshot(v)) ?? []).map((v) => [v.value, v.label, v.period, v.sources, v.note, v.at, v.original, v.uri]))
  $effect(() => {
    const values = value
    untrack(() => {
      if (norm(values) === norm(rows)) return
      rows = filled(values)
      more = {}
    })
  })

  const moreLabel = $derived(spec.period ? 'Zeitraum, Quellen und Notiz' : 'Quellen und Notiz')
  const inline = $derived(width >= ONE_LINE && !spec.find)
  /** From this width on a place where something is to be found is one line: the name, the link (of a free name), the note and the buttons. */
  const FOUND_LINE = 480
</script>

{#snippet extra(row: Value)}
  <Extra keys={row.sources ?? []} note={row.note ?? ''} {sources} {entries} {inline} {make} onkeys={(keys) => set(row, 'sources', keys)} onnote={(note) => set(row, 'note', note)} />
{/snippet}

<div class="rows" bind:this={box}>
  {#each rows as row, i}
    <div class="row">
      <div class="line" class:inline class:find={spec.find && width >= FOUND_LINE}>
        <div class="value" class:date={spec.of === 'edtf'} class:address={spec.of === 'ref' && row.value === 'other' && !spec.at} class:ref={spec.of === 'ref' && row.value !== 'other'} class:entry={spec.of === 'ref' && row.value !== '' && row.value !== 'other' && row.value !== 'unknown'}>
          {#if spec.of === 'edtf'}
            <PeriodInput date={i === 0 ? id : `${id}-${i}`} value={row.value || undefined} onchange={(date) => { row.value = date ?? ''; emit() }} />
          {:else if spec.of === 'ref' && row.value === 'other'}
            <textarea id={i === 0 ? id : `${id}-${i}`} class="wrap" rows="1" autocomplete="off" aria-label={spec.label} value={row.label ?? ''} onkeydown={noNewline} oninput={(event) => { row.label = event.currentTarget.value; emit() }}></textarea>
          {:else if spec.of === 'ref'}
            {@const nobody = !!spec.at && row.value === 'unknown'}
            <RefField value={row.value && !nobody ? [row.value] : []} placeholder={nobody ? 'Unbekannt' : ''} textNote={spec.at ? 'nur als Name' : ''} targets={spec.ref ?? []} max={1} ontext={spec.free ? (text) => { named(row, text); emit(); void advance(i) } : undefined} locked={row.value !== '' && !nobody} {entries} exclude={[...exclude, ...rows.flatMap((r) => (r !== row && spec.many && r.value && isCurrent(r.period) ? [r.value] : []))]} onchange={(ids) => { if (!ids[0]) return; row.value = ids[0]; emit(); void advance(i) }} />
          {:else}
            <SuggestField label={spec.label} placeholder="" text={shown(row)} {suggestions} ontext={(text) => setText(row, text)} onpicked={() => void advance(i)} />
          {/if}
        </div>
        <!-- The period and the buttons of a row stay together: the "+" never stands alone on a line. -->
        {#if row.value || several || more[i]}<span class="tail" class:find={spec.find} class:shorter={spec.find && i < rows.length - 1}>
          {#if spec.find && row.value}
            <span class="texts">
              <!-- An entry (an office, a church, a person) has nothing to link to; what is online is a place of its own. A link that is there is shown, also while it is being changed. -->
              {#if row.value === 'other' || row.uri || more[i]}<input class="uri" type="text" inputmode="url" autocomplete="off" placeholder="Link zum Objekt" aria-label="Link" title={row.uri} value={row.uri ?? ''} onfocus={() => (more[i] = true)} oninput={(event) => set(row, 'uri', event.currentTarget.value.trim())} />{/if}
              <textarea class="wrap note" rows="1" autocomplete="off" placeholder="Notiz" aria-label="Notiz" value={row.note ?? ''} onkeydown={noNewline} oninput={(event) => set(row, 'note', event.currentTarget.value)}></textarea>
            </span>
            <label class="original"><input type="checkbox" checked={row.original === true} onchange={(event) => { if (event.currentTarget.checked) row.original = true; else delete row.original; emit() }} />Original</label>
          {/if}
          {#if spec.period && (several || row.period || more[i])}<PeriodInput value={row.period} onchange={(period) => set(row, 'period', period)} />{/if}
          {#if inline && (row.value && (more[i] || hasMore(row)))}{@render extra(row)}{/if}
          {#if row.value && !spec.find}<button type="button" class="more" class:on={more[i] || hasMore(row)} title={moreLabel} aria-label={moreLabel} aria-expanded={more[i] || hasMore(row)} onclick={() => (more[i] = !more[i])}>…</button>{/if}
          {#if i !== fixed && (several || (row.value && spec.of !== 'edtf'))}<button type="button" class="remove" title="Entfernen" aria-label="Angabe entfernen" onclick={() => remove(i)}>×</button>{/if}
          {#if i === rows.length - 1 && row.value}<button type="button" onclick={add} title="Hinzufügen" aria-label={`${spec.label}: weitere Angabe hinzufügen`}>+</button>{/if}
        </span>{/if}
      </div>
      {#if !inline && !spec.find && (row.value && (more[i] || hasMore(row)))}{@render extra(row)}{/if}
    </div>
  {/each}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 8px; }
  .row { display: flex; flex-direction: column; gap: 6px; }
  .line { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .value { flex: 0 1 16rem; min-width: 8rem; }
  .value.date { flex-basis: 12rem; }
  .value.address { flex: 1 1 18rem; max-width: 30rem; }
  .value textarea { display: block; width: 100%; box-sizing: border-box; }
  .value.ref { flex: 0 1 auto; }
  /* An entry is as wide as its name, what follows comes right after it; the least width is for a field to type in. */
  .value.entry { min-width: 0; }
  .line.inline { flex-wrap: nowrap; }
  .tail { display: flex; max-width: 100%; gap: 6px; align-items: center; min-height: 2.25rem; min-width: 0; }
  .tail :global(.period) { flex: 0 1 9rem; min-width: 5rem; }
  /* The name, the link and the note share the line; the rows above the last one keep the room of its "+", so that the columns stand under each other. */
  .tail.find { flex: 1 1 100%; flex-wrap: wrap; }
  .texts { display: flex; flex: 1 1 100%; flex-direction: column; gap: 6px; min-width: 0; max-width: 30rem; }
  .line.find, .line.find .tail { align-items: flex-start; }
  .line.find .original { min-height: 2.25rem; }
  .line.find { flex-wrap: nowrap; }
  /* The line takes the whole width of the form, its three fields the same (the basis is the room of the buttons). */
  .line.find .value { flex: 1 1 0; min-width: 0; max-width: none; }
  .line.find .value.ref { display: flex; align-items: center; min-height: 2.25rem; }
  .line.find .value.entry { flex: 0 1 auto; max-width: 33%; }
  .line.find .tail { flex: 2 1 10.5rem; flex-wrap: nowrap; }
  .line.find .texts { flex: 1 1 0; max-width: none; flex-direction: row; align-items: flex-start; }
  .line.find .note, .line.find .uri { flex: 1 1 0; width: 0; min-width: 0; }
  .line.find .tail.shorter::after { content: ''; flex: none; width: 35px; }
  .note, .uri { width: 100%; box-sizing: border-box; }
  .original { display: inline-flex; flex: none; gap: 6px; align-items: center; font-size: 0.8667rem; }
  .original input { width: auto; }
  .more, .remove { border: 0; background: none; line-height: 1; padding: 2px 6px; min-height: 2.25rem; color: var(--muted); }
  .more.on { color: var(--accent); }
  .remove { font-size: 1.2rem; }
</style>
