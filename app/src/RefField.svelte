<script lang="ts">
  import { MODEL, functionRefOf, functionText, periodText, relationLabel, type EntryType, type FunctionRef, type RelationData } from '@editor/core'
  import { idOf, namesOf, titleOf, typeOf, type Entry } from './logic.js'
  import Combobox from './Combobox.svelte'
  import { getContext } from 'svelte'
  import { fold } from './combo.js'
  import { slugify } from '@editor/core'
  import { REF_CREATE, type RefCreate } from './refcreate.js'
  import type { Option } from './combo.js'

  let { value, targets, max, entries, exclude = [], placeholder = '', kinds, locked = false, top, functions, ontext, textNote = '', quiet = false, onchange }: { value: string[]; targets: readonly string[]; max?: number; entries: Entry[]; exclude?: readonly string[]; placeholder?: string; kinds?: readonly string[]; locked?: boolean; top?: string; functions?: Record<string, FunctionRef>; ontext?: (text: string) => void; textNote?: string; quiet?: boolean; onchange: (ids: string[], functions?: Record<string, FunctionRef>) => void } = $props()

  // Where an entry can be made on the fly (set by the form of an entry that can be edited).
  const maker = getContext<RefCreate | undefined>(REF_CREATE)
  const makeable = $derived((targets as readonly EntryType[]).filter((t) => MODEL.types[t].class === 'entity'))
  /** A text can stand instead of an entry (an address): offered as it is typed, and taken when the field is left. */
  const offers = (query: string) => (ontext && query.trim() && !exact(query) ? [{ label: `„${query.trim()}“${textNote && ` ${textNote}`}`, run: () => ontext(query.trim()) }] : [])
  const exact = (query: string) => options.find((o) => fold(o.label) === fold(query.trim()))
  function leave(query: string) {
    const same = exact(query)
    if (same) pick(same.value)
    else ontext?.(query)
  }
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
  /** A person is offered once more for each of their functions (a relation to an organization or a place): the choice names the person and the function. */
  const SEP = '\u0001'
  const functionsOf = (e: Entry): { index: number; label: string; also: string }[] => {
    if (!functions || typeOf(e) !== 'person' || !Array.isArray(e.data?.relations)) return []
    return (e.data.relations as RelationData[]).flatMap((r, index) => {
      const other = r?.with ? byId.get(r.with) : undefined
      if (!r || (r.with && (!other || ['person', 'thing'].includes(String(typeOf(other)))))) return []
      const label = relationLabel(r, e.data)
      return label ? [{ index, label: `${label}${other ? ` (${titleOf(other)})` : ''}${r.period ? ` · ${periodText(r.period)}` : ''}`, also: '' }] : []
    })
  }
  /** The text of a function after the name of the person: the relation as it reads there now. */
  const functionOf = (id: string, person?: Entry): string => {
    const fn = functions?.[id]
    if (!fn) return ''
    return functionText(fn, person?.data).label
  }
  /** What can be added: grouped by type when there is more than one type to choose from. */
  const options = $derived<Option[]>(
    (targets as readonly EntryType[]).flatMap((type) =>
      entries
        .filter((e) => typeOf(e) === type && !value.includes(idOf(e)) && !exclude.includes(idOf(e)) && (!kinds || !e.data?.kind || kinds.includes(String(e.data.kind))))
        .sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'de'))
        .flatMap((e) => {
          const group = targets.length > 1 ? { group: MODEL.types[type].label } : {}
          return [
            { value: idOf(e), label: titleOf(e), also: namesOf(e).slice(1), ...group },
            ...functionsOf(e).map((f) => ({ value: `${idOf(e)}${SEP}${f.index}`, label: `${titleOf(e)} · ${f.label}`, also: namesOf(e).slice(1), ...group })),
          ]
        }),
    ),
  )
  function pick(chosen: string | undefined) {
    if (!chosen) return
    const [id, index] = chosen.split(SEP)
    const relation = index === undefined ? undefined : (byId.get(id)?.data?.relations as RelationData[] | undefined)?.[Number(index)]
    onchange([...value, id], functions === undefined ? undefined : relation ? { ...functions, [id]: functionRefOf(relation) } : functions)
  }
  const without = (id: string) => (functions === undefined ? undefined : Object.fromEntries(Object.entries(functions).filter(([k]) => k !== id)))
</script>

<div class="chips">
  {#each value as id (id)}
    {@const target = byId.get(id)}
    {@const kind = target ? typeOf(target) : undefined}
    <span class="chip" class:locked class:missing={!target}>
      <span>{target ? titleOf(target) : `${id} (fehlt)`}{#if functions?.[id]}, {functionOf(id, target)}{/if}</span>
      {#if kind && targets.length > 1}<small>{MODEL.types[kind].label}</small>{/if}
      {#if !locked}<button type="button" title="Entfernen" onclick={() => onchange(value.filter((v) => v !== id), without(id))}>×</button>{/if}
    </span>
  {/each}
  {#if locked && value.length === 0 && top}<span class="chip top">{top}</span>{/if}
  {#if !locked && (max === undefined || value.length < max)}
  <Combobox {options} creates={(query) => [...offers(query), ...creates(query)]} onleave={ontext && leave} {quiet} label={placeholder || 'Hinzufügen'} {placeholder} onpick={pick} />
  {/if}
</div>

<style>
  .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 4px; background: var(--accent-wash); color: var(--accent); border-radius: 999px; padding: 2px 4px 2px 10px; font-size: 0.9333rem; }
  .chip small { opacity: 0.65; font-size: 0.8rem; }
  .chip.top, .chip.locked { padding-right: 10px; }
  .chip.missing { background: var(--bad-wash); color: var(--bad); }
  .chip button { border: 0; background: none; padding: 0 6px; color: inherit; font-size: 1.0667rem; line-height: 1; }
</style>
