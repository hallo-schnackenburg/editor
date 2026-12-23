<script lang="ts">
  import type { Source, Sources } from '@editor/core'
  import { tick } from 'svelte'
  import Combobox from './Combobox.svelte'
  import { fold, type Option } from './combo.js'
  import { sourceOptions, titleOfId, type Entry } from './logic.js'
  import { noNewline } from './text.js'

  // The list of sources of an entry, each once: an entry or a free text, with a note (the page). The values refer to them by key.
  let { value, entries, make, onchange }: { value: Sources; entries: Entry[]; make: (source: Source) => string; onchange: (sources: Sources) => void } = $props()

  const list = $derived(Object.entries(value))
  let adding = $state(false)
  let box: HTMLElement | undefined
  const options = $derived<Option[]>(sourceOptions(entries, new Set(list.flatMap(([, s]) => (s.entry ? [s.entry] : [])))))
  async function add() {
    adding = true
    await tick()
    box?.querySelector<HTMLElement>('.new input')?.focus()
  }
  /** The source is in the list: the cursor goes to its note. */
  async function put(source: Source) {
    make(source)
    adding = false
    await tick()
    const notes = box?.querySelectorAll<HTMLElement>('.note')
    notes?.[notes.length - 1]?.focus()
  }
  const creates = (query: string) => {
    const text = query.trim()
    return text && !options.some((o) => fold(o.label) === fold(text)) ? [{ label: `„${text}“`, run: () => void put({ text }) }] : []
  }
  /** One part of a source; an empty note goes, an empty text stays until the field is left. */
  function change(key: string, part: 'text' | 'note', text: string) {
    const { note, ...rest } = value[key]
    const next: Source = part === 'text' ? { ...value[key], text } : { ...rest, ...(text.trim() ? { note: text } : {}) }
    void note
    onchange({ ...value, [key]: next })
  }
  const remove = (key: string) => onchange(Object.fromEntries(list.filter(([k]) => k !== key)))
</script>

{#snippet plus()}<button type="button" onclick={add} title="Hinzufügen" aria-label="Quelle hinzufügen">+</button>{/snippet}

<div class="rows" bind:this={box}>
  {#each list as [key, source], i (key)}
    <div class="row">
      {#if source.entry}
        <span class="entry">{titleOfId(source.entry, entries) ?? `${source.entry} (fehlt)`}</span>
      {:else}
        <textarea class="text wrap" rows="1" placeholder="Quelle" aria-label="Quelle" value={source.text ?? ''} onkeydown={noNewline} oninput={(event) => change(key, 'text', event.currentTarget.value)}></textarea>
      {/if}
      <textarea class="note wrap" rows="1" placeholder="Notiz" aria-label="Notiz" value={source.note ?? ''} onkeydown={noNewline} oninput={(event) => change(key, 'note', event.currentTarget.value)}></textarea>
      <span class="tail">
        <button type="button" class="remove" title="Entfernen" aria-label="Quelle entfernen" onclick={() => remove(key)}>×</button>
        {#if !adding && i === list.length - 1}{@render plus()}{/if}
      </span>
    </div>
  {/each}
  {#if adding}
    <div class="row new">
      <Combobox {options} {creates} label="Quelle" placeholder="Quelle" onpick={(id) => void put({ entry: id })} />
      <span class="tail"><button type="button" class="remove" title="Entfernen" aria-label="Quelle entfernen" onclick={() => (adding = false)}>×</button></span>
    </div>
  {:else if list.length === 0}{@render plus()}{/if}
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; max-width: 100%; }
  .text, .new :global(.combo) { width: 16rem; max-width: 100%; }
  .note { width: 9rem; }
  .entry { display: inline-flex; align-items: center; min-height: 2.5rem; max-width: 24rem; box-sizing: border-box; background: var(--accent-wash); color: var(--accent); border-radius: 20px; padding: 4px 14px; font-size: 0.9333rem; overflow-wrap: anywhere; }
  .tail { display: flex; gap: 6px; align-items: center; }
  .remove { border: 0; background: none; font-size: 1.2rem; line-height: 1; padding: 2px 6px; color: var(--muted); }
</style>
