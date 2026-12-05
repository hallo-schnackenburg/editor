<script lang="ts">
  import { MODEL, type EntryType } from '@editor/core'
  import { idOf, namesOf, titleOf, typeOf, type Entry } from './logic.js'
  import Combobox from './Combobox.svelte'
  import { getContext } from 'svelte'
  import { fold } from './combo.js'
  import { slugify } from '@editor/core'
  import { REF_CREATE, type RefCreate } from './refcreate.js'
  import type { Option } from './combo.js'

  let { value, targets, max, entries, exclude = [], placeholder = '', kinds, locked = false, top, onchange }: { value: string[]; targets: readonly string[]; max?: number; entries: Entry[]; exclude?: readonly string[]; placeholder?: string; kinds?: readonly string[]; locked?: boolean; top?: string; onchange: (ids: string[]) => void } = $props()

  // Where an entry can be made on the fly (set by the form of an entry that can be edited).
  const maker = getContext<RefCreate | undefined>(REF_CREATE)
  const makeable = $derived((targets as readonly EntryType[]).filter((t) => MODEL.types[t].class === 'entity'))
  /** What the typed text offers to make: nothing when an entry of these types has exactly this title already, or the text gives no name. */
  function creates(query: string) {
    const name = query.trim()
    if (!maker || !maker.allowed() || !name || !slugify(name)) return []
    if (entries.some((e) => (targets as readonly (string | undefined)[]).includes(typeOf(e)) && fold(titleOf(e)) === fold(name))) return []
    return makeable.map((type) => ({
      label: `${name} anlegen${makeable.length > 1 ? ` · ${MODEL.types[type].label}` : ''}`,
      run: () => onchange([...value, maker.make(type, name)]),
    }))
  }
  const byId = $derived(new Map(entries.map((e) => [idOf(e), e])))
  /** What can be added: grouped by type when there is more than one type to choose from. */
  const options = $derived<Option[]>(
    (targets as readonly EntryType[]).flatMap((type) =>
      entries
        .filter((e) => typeOf(e) === type && !value.includes(idOf(e)) && !exclude.includes(idOf(e)) && (!kinds || !e.data?.kind || kinds.includes(String(e.data.kind))))
        .sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'de'))
        .map((e) => ({ value: idOf(e), label: titleOf(e), also: namesOf(e).slice(1), ...(targets.length > 1 ? { group: MODEL.types[type].label } : {}) })),
    ),
  )
</script>

<div class="chips">
  {#each value as id (id)}
    {@const target = byId.get(id)}
    {@const kind = target ? typeOf(target) : undefined}
    <span class="chip" class:missing={!target}>
      {target ? titleOf(target) : `${id} (fehlt)`}
      {#if kind && targets.length > 1}<small>{MODEL.types[kind].label}</small>{/if}
      {#if !locked}<button type="button" title="Entfernen" onclick={() => onchange(value.filter((v) => v !== id))}>×</button>{/if}
    </span>
  {/each}
  {#if locked && value.length === 0 && top}<span class="chip top">{top}</span>{/if}
  {#if !locked && (max === undefined || value.length < max)}
  <Combobox {options} {creates} label={placeholder || 'Hinzufügen'} {placeholder} onpick={(id) => id && onchange([...value, id])} />
  {/if}
</div>

<style>
  .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 4px; background: var(--accent-wash); color: var(--accent); border-radius: 999px; padding: 2px 4px 2px 10px; font-size: 0.9333rem; }
  .chip small { opacity: 0.65; font-size: 0.8rem; }
  .chip.top { padding-right: 10px; }
  .chip.missing { background: var(--bad-wash); color: var(--bad); }
  .chip button { border: 0; background: none; padding: 0 6px; color: inherit; font-size: 1.0667rem; line-height: 1; }
</style>
