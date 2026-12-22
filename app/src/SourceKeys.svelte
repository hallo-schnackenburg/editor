<script lang="ts">
  import type { Source, Sources } from '@editor/core'
  import Combobox from './Combobox.svelte'
  import { fold, type Option } from './combo.js'
  import { sourceOptions, sourceText, titleOfId, type Entry } from './logic.js'

  // `tight`: in one line with other fields. The sources a value or relation is known from: one of the entry, a content or an object, or a free text. What is new goes into the list of the entry (`make`).
  let { value, sources, entries, make, tight = false, onchange }: { tight?: boolean; value: readonly string[]; sources: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (keys: string[]) => void } = $props()

  const names = (id: string) => titleOfId(id, entries)
  const KEY = 'key:'
  const own = $derived(Object.entries(sources).filter(([key]) => !value.includes(key)))
  const options = $derived<Option[]>([
    ...own.map(([key, source]) => ({ value: `${KEY}${key}`, label: sourceText(source, names), group: 'Dieser Eintrag' })),
    ...sourceOptions(entries, new Set(Object.values(sources).flatMap((s) => (s.entry ? [s.entry] : [])))),
  ])
  const add = (key: string) => !value.includes(key) && onchange([...value, key])
  const pick = (chosen: string) => add(chosen.startsWith(KEY) ? chosen.slice(KEY.length) : make({ entry: chosen }))
  const creates = (query: string) => {
    const text = query.trim()
    return text && !options.some((o) => fold(o.label) === fold(text)) ? [{ label: `„${text}“`, run: () => add(make({ text })) }] : []
  }
</script>

<div class="chips" class:tight class:one={value.length <= 2}>
  {#each value as key (key)}
    <span class="chip" class:missing={!sources[key]}>
      <span class="text">{sources[key] ? sourceText(sources[key], names) : `${key} (fehlt)`}</span>
      <button type="button" title="Entfernen" aria-label="Quelle entfernen" onclick={() => onchange(value.filter((k) => k !== key))}>×</button>
    </span>
  {/each}
  <Combobox {options} {creates} label="Quelle" placeholder="Quelle" onpick={pick} />
</div>

<style>
  .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
  .chips :global(.combo) { width: 16rem; max-width: 100%; }
  .tight { flex: 0 1 auto; }
  .tight.one { flex-wrap: nowrap; }
  .tight :global(.combo) { flex: 0 1 11rem; width: 11rem; min-width: 5rem; }
  .tight .chip { flex: 0 1 auto; max-width: 14rem; min-width: 5rem; }
  .tight .chip ~ :global(.combo) { flex-basis: 5.5rem; width: 5.5rem; }
  .chip { display: inline-flex; align-items: center; gap: 4px; min-height: 2.25rem; box-sizing: border-box; max-width: 24rem; min-width: 0; background: var(--accent-wash); color: var(--accent); border-radius: 999px; padding: 2px 4px 2px 10px; font-size: 0.9333rem; }
  .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip.missing { background: var(--bad-wash); color: var(--bad); }
  .chip button { border: 0; background: none; padding: 0 6px; color: inherit; font-size: 1.0667rem; line-height: 1; }
</style>
