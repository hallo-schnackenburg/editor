<script lang="ts">
  // Free keywords: the ones the entry has, as chips (internal ones, those that start with an underscore, in a quieter look), and a field to add one,
  // with the tags that are used elsewhere as suggestions.
  let { value, suggestions, onchange }: { value: string[]; suggestions: string[]; onchange: (tags: string[]) => void } = $props()

  import { sortedTags } from './logic.js'

  let draft = $state('')
  let focused = $state(false)
  let active = $state(0)
  /** Escape hides the suggestions, so that what is typed can be added as it is. */
  let hidden = $state(false)
  const id = `tags-${Math.random().toString(36).slice(2, 8)}`

  /** The suggestions that fit what is typed, alphabetical: those that start with it first, then those that contain it. */
  const matches = $derived.by(() => {
    const rest = suggestions.filter((t) => !value.includes(t)).sort((a, b) => a.localeCompare(b, 'de'))
    const q = draft.trim().toLowerCase()
    if (!q) return rest.slice(0, 50)
    return [...rest.filter((t) => t.toLowerCase().startsWith(q)), ...rest.filter((t) => !t.toLowerCase().startsWith(q) && t.toLowerCase().includes(q))].slice(0, 50)
  })
  const open = $derived(focused && !hidden && matches.length > 0)
  /** Whether a suggestion is marked: when something is typed or an arrow key was used; the list of an empty field is only to look through. */
  let arrowed = $state(false)
  const marked = $derived(open && (draft.trim() !== '' || arrowed))

  function add(text: string) {
    const tag = text.trim().replace(/,+$/, '').trim()
    draft = ''
    active = 0
    hidden = false
    arrowed = false
    if (tag && !value.includes(tag)) onchange([...value, tag])
  }

  function key(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (matches.length === 0) return
      event.preventDefault()
      hidden = false
      arrowed = true
      active = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      // The suggestion that is marked is taken (Tab and Return alike); without one, what is typed is a new tag.
      if (marked) {
        event.preventDefault()
        add(matches[active])
      } else if (event.key === 'Enter') {
        event.preventDefault()
        add(draft)
      }
    } else if (event.key === ',') {
      event.preventDefault()
      add(draft)
    } else if (event.key === 'Escape') {
      if (open) event.stopPropagation()
      hidden = true
    } else if (event.key === 'Backspace' && draft === '' && value.length > 0) onchange(value.slice(0, -1))
  }
</script>

<div class="tags">
  {#each sortedTags(value) as tag (tag)}
    <span class="tag" class:internal={tag.startsWith('_')}>{tag}<button type="button" aria-label={`${tag} entfernen`} onclick={() => onchange(value.filter((t) => t !== tag))}>×</button></span>
  {/each}
  <div class="field">
    <input
      type="text"
      role="combobox"
      autocomplete="off"
      aria-label="Tag hinzufügen"
      aria-expanded={open}
      aria-controls={id}
      bind:value={draft}
      oninput={() => { active = 0; hidden = false; arrowed = false }}
      onfocus={() => (focused = true)}
      onblur={() => { focused = false; add(draft) }}
      onkeydown={key}
    />
    {#if open}
      <ul {id} role="listbox">
        {#each matches as tag, i (tag)}
          <li role="option" aria-selected={marked && i === active} class:active={marked && i === active} onmousedown={(event) => { event.preventDefault(); add(tag) }}>{tag}</li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .tags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .tag { display: inline-flex; align-items: center; gap: 4px; padding: 1px 4px 1px 10px; border: 1px solid var(--line); border-radius: 12px; font-size: 0.8667rem; }
  .tag.internal { color: var(--muted); border-style: dashed; }
  .tag button { border: 0; background: none; padding: 0 4px; color: var(--muted); }
  .field { position: relative; flex: 1; min-width: 120px; }
  input { width: 100%; box-sizing: border-box; border: 0; outline: 0; background: none; }
  ul { position: absolute; z-index: 20; top: 100%; left: 0; min-width: 100%; max-height: 260px; overflow: auto; margin: 2px 0 0; padding: 4px; list-style: none; background: var(--bg, white); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 4px 14px rgb(0 0 0 / 0.1); }
  li { padding: 4px 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
  li.active { background: var(--accent-wash); }
</style>
