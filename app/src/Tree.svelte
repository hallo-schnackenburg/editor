<script lang="ts">
  import { groupIndex, holds, idOf, isDirty, isGroup, isTopic, newContextFor, newContextBelow, namesOf, moveOf, parentIdOf, parentsIn, shortName, siblingTarget, titleOf, typeOf, type DropTarget, type Entry, type NewContext, type ParentsMove } from './logic.js'

  let { entries, selected, filter = '', hint, repeating, canMove = false, onselect, oncreate, onmove, onfiles, ontag, pills }: { entries: Entry[]; selected?: string; filter?: string; hint?: (entry: Entry) => string; repeating?: (entry: Entry) => boolean; canMove?: boolean; onselect: (path: string) => void; oncreate?: (context: NewContext) => void; onmove?: (path: string, move: ParentsMove) => void; onfiles?: (path: string, ids: number[]) => void; ontag?: (tag: string) => void; pills?: (entry: Entry) => { text: string; type?: boolean }[] } = $props()

  /** A node of the tree: a type of entities (below "Entitäten"), or a place that holds others (named after it, opens on its click). */
  interface Node { name: string; path: string; count: number; folders: Node[]; entries: Entry[]; entry?: Entry }
  type Item = { label: string; node: Node } | { label: string; entry: Entry }

  // What the nodes are called on screen (plural).
  const NAMES: Record<string, string> = {
    entities: 'Entitäten',
    'entities/events': 'Ereignisse',
    'entities/organizations': 'Organisationen',
    'entities/people': 'Personen',
    'entities/places': 'Orte',
    'entities/things': 'Dinge',
  }
  const TYPE_OF: Record<string, string> = { 'entities/events': 'event', 'entities/organizations': 'organization', 'entities/people': 'person', 'entities/things': 'thing' }
  /** What a node is called: the entry that stands for it, else the fixed name. */
  const labelOf = (node: Node) => (node.entry ? titleOf(node.entry) : (NAMES[node.path] ?? node.name))

  const needle = $derived(filter.trim().toLowerCase())
  /** What the search finds: the names, the id, and the tags (also the internal ones). */
  const tagsOf = (e: Entry): string[] => (Array.isArray(e.data?.tags) ? e.data.tags.filter((t): t is string => typeof t === 'string') : [])
  /** `#Tag` filters by exactly that tag (what a click on a tag sets); any other text searches names, id and tags. */
  const wantedTag = $derived(needle.startsWith('#') ? needle.slice(1).trim() : undefined)
  const matches = (e: Entry) => {
    if (!needle) return true
    if (wantedTag !== undefined) return tagsOf(e).some((t) => t.toLowerCase() === wantedTag)
    return namesOf(e).some((n) => n.toLowerCase().includes(needle)) || idOf(e).includes(needle) || tagsOf(e).some((t) => t.toLowerCase().includes(needle))
  }
  const byPath = $derived(new Map(entries.map((e) => [e.path, e])))

  /** The places that match, with the places they lie in, as nodes: a place with others in it is a node (its entry), the others are entries. */
  function placeTree(): { folders: Node[]; entries: Entry[]; count: number } {
    const places = entries.filter((e) => typeOf(e) === 'place')
    const byId = new Map(places.map((e) => [idOf(e), e]))
    const up = (e: Entry) => {
      const p = parentIdOf(e)
      return p && p !== idOf(e) ? byId.get(p) : undefined
    }
    const show = new Set<string>()
    for (const e of places) {
      if (!matches(e)) continue
      for (let at: Entry | undefined = e; at && !show.has(idOf(at)); at = up(at)) show.add(idOf(at))
    }
    const kids = new Map<string, Entry[]>()
    const rootList: Entry[] = []
    for (const e of places) {
      if (!show.has(idOf(e))) continue
      const p = up(e)
      if (p) kids.set(idOf(p), [...(kids.get(idOf(p)) ?? []), e])
      else rootList.push(e)
    }
    const make = (e: Entry, seen: Set<string>): Node => {
      const below = (kids.get(idOf(e)) ?? []).filter((k) => !seen.has(idOf(k)))
      const next = new Set(seen).add(idOf(e))
      const nodes = below.filter((k) => kids.has(idOf(k))).map((k) => make(k, next))
      return { name: e.path, path: e.path, count: below.length + nodes.reduce((n, f) => n + f.count, 0), folders: nodes, entries: below.filter((k) => !kids.has(idOf(k))), entry: e }
    }
    const nodes = rootList.filter((k) => kids.has(idOf(k))).map((k) => make(k, new Set()))
    return { folders: nodes, entries: rootList.filter((k) => !kids.has(idOf(k))), count: show.size }
  }

  /** "Entitäten": a node for each type, the places as a tree by `parents`. Only what matches the search; each node counts what is below it. */
  const entitiesNode = $derived.by((): Node => {
    const top: Node = { name: 'entities', path: 'entities', count: 0, folders: [], entries: [] }
    for (const path of Object.keys(NAMES).filter((p) => p !== 'entities')) {
      const node: Node = { name: path.split('/')[1], path, count: 0, folders: [], entries: [] }
      if (path === 'entities/places') {
        const places = placeTree()
        node.folders = places.folders
        node.entries = places.entries
        node.count = places.count
      } else {
        node.entries = entries.filter((e) => typeOf(e) === TYPE_OF[path] && matches(e))
        node.count = node.entries.length
      }
      // While searching, only what has something to find is there.
      if (needle && node.count === 0) continue
      top.folders.push(node)
      top.count += node.count
    }
    return top
  })

  /** What a node shows: its nodes and entries together, by name. */
  const itemsOf = (node: Node): Item[] => {
    const items: Item[] = [...node.folders.map((f): Item => ({ label: labelOf(f), node: f })), ...node.entries.map((e): Item => ({ label: titleOf(e), entry: e }))]
    return items.sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true }))
  }

  // Everything starts closed. A search opens what it finds.
  let opened = $state<Record<string, boolean>>({})
  const isOpen = (path: string) => (needle ? true : !!opened[path])
  const toggle = (path: string) => (opened[path] = !opened[path])

  // --- the objects and the contents: trees of groups (an entry can be in several), by `parents` ---
  const trees = $derived({ object: groupIndex(entries, 'object'), content: groupIndex(entries, 'content') })
  const treeOf = (e: Entry) => (typeOf(e) === 'object' ? trees.object : trees.content)
  /** With a search: what matches and the groups above it. */
  const visibleIn = (tree: ReturnType<typeof groupIndex>): Set<string> | undefined => {
    if (!needle) return undefined
    const found = new Set<string>()
    const add = (id: string) => {
      if (found.has(id)) return
      found.add(id)
      for (const up of tree.up.get(id) ?? []) add(up)
    }
    for (const e of tree.byId.values()) if (matches(e)) add(idOf(e))
    return found
  }
  const visible = $derived({ object: visibleIn(trees.object), content: visibleIn(trees.content) })
  const shown = (e: Entry) => {
    const v = typeOf(e) === 'object' ? visible.object : visible.content
    return !v || v.has(idOf(e))
  }
  const childrenOf = (e: Entry) => (treeOf(e).members.get(idOf(e)) ?? []).filter(shown)
  /** What is below a group (not the groups), each once. */
  const sizeOf = (e: Entry): number => {
    const tree = treeOf(e)
    const v = typeOf(e) === 'object' ? visible.object : visible.content
    const seen = new Set<string>()
    const walk = (group: string) => {
      for (const m of tree.members.get(group) ?? []) if (!seen.has(idOf(m))) (seen.add(idOf(m)), walk(idOf(m)))
    }
    walk(idOf(e))
    return [...seen].filter((id) => !(isGroup(tree.byId.get(id)!) || isTopic(tree.byId.get(id)!)) && (!v || v.has(id))).length
  }
  const rootsOf = (kind: 'object' | 'content') => trees[kind].roots.filter(shown)
  const looseOf = (kind: 'object' | 'content') => trees[kind].loose.filter(shown)
  const totalOf = (kind: 'object' | 'content') => [...trees[kind].byId.values()].filter((e) => !(isGroup(e) || isTopic(e)) && shown(e)).length
  let objectsOpen = $state(false)
  let contentsOpen = $state(false)
  let tagsOpen = $state(false)
  let tagsByCount = $state(false)
  /** Every tag with the number of entries that have it: alphabetical, or the most used first; the internal ones (underscore) last. */
  const allTags = $derived.by((): [string, number][] => {
    const count = new Map<string, number>()
    for (const e of entries) for (const t of tagsOf(e)) count.set(t, (count.get(t) ?? 0) + 1)
    const internal = (t: string) => t.startsWith('_')
    return [...count].sort((a, b) => Number(internal(a[0])) - Number(internal(b[0])) || (tagsByCount ? b[1] - a[1] : 0) || a[0].localeCompare(b[0], 'de'))
  })
  let looseOpen = $state<Record<string, boolean>>({ object: true, content: true })
  let openGroups = $state<Record<string, boolean>>({})
  const groupOpen = (id: string) => (needle ? true : !!openGroups[id])

  // An entry that is chosen somewhere else shows itself: the groups above it open.
  $effect(() => {
    const e = selected ? byPath.get(selected) : undefined
    if (!e) return
    const type = typeOf(e)
    if (type === 'object') objectsOpen = true
    else if (type === 'content' || type === 'topic') contentsOpen = true
    else if (type === 'place') {
      opened['entities'] = true
      opened['entities/places'] = true
      const byId = new Map(entries.map((x) => [idOf(x), x]))
      for (let at = byId.get(parentIdOf(e) ?? ''), n = 0; at && n < 50; at = byId.get(parentIdOf(at) ?? ''), n++) opened[at.path] = true
      return
    } else {
      opened['entities'] = true
      for (const [path, t] of Object.entries(TYPE_OF)) if (t === type) opened[path] = true
      return
    }
    const tree = treeOf(e)
    const seen = new Set<string>()
    const up = (id: string) => {
      for (const p of tree.up.get(id) ?? []) if (!seen.has(p)) (seen.add(p), (openGroups[p] = true), up(p))
    }
    up(idOf(e))
  })

  function pickGroup(e: Entry) {
    const id = idOf(e)
    openGroups[id] = selected === e.path ? !openGroups[id] : true
    onselect(e.path)
  }

  // --- moving: an entry is dragged onto what it is to lie in (a street, a square, a locality, a topic, a group) or onto the top of its tree ---
  let dragging = $state<string>()
  /** The group an entry is dragged out of (it is in the tree under every group it is in). */
  let draggingFrom = $state<string>()
  /** Where the dragged entry would go if it were dropped here: the key of the row it is over, and whether it would be its sibling (dropped at its edge) or lie in it. */
  let over = $state<string>()
  let overBeside = $state<false | 'top' | 'bottom'>(false)
  let openTimer: ReturnType<typeof setTimeout> | undefined
  const dragged = $derived(dragging ? byPath.get(dragging) : undefined)
  /** What dropping the thing that is dragged on a target does, if anything. */
  const moveFor = (target: DropTarget): ParentsMove | undefined => (dragged ? moveOf(dragged, target, entries, draggingFrom) : undefined)

  /** What a node is as a target: its own place, or "Orte". */
  function targetOf(node: Node): DropTarget | undefined {
    if (node.entry) return holds(node.entry) ? { parent: node.entry } : undefined
    if (node.path === 'entities/places') return { places: true }
    return undefined
  }
  const movableOf = (e?: Entry) => canMove && !!e && ['place', 'topic', 'content', 'object'].includes(typeOf(e) ?? '')
  /**
   * What a row is as a target at the place of the pointer: in the middle of an entry that holds others, the entry itself (the dragged one
   * lies in it); at its upper or lower edge, and anywhere on one that holds none, what it lies in (the dragged one becomes its sibling).
   */
  function aim(event: DragEvent, primary: DropTarget | undefined, own: Entry | undefined): { target: DropTarget | undefined; beside: false | 'top' | 'bottom' } {
    const beside = siblingTarget(own, entries)
    if (!beside) return { target: primary, beside: false }
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const at = box.height > 0 ? (event.clientY - box.top) / box.height : 0.5
    if (primary && at >= 0.28 && at <= 0.72) return { target: primary, beside: false }
    return { target: beside, beside: at < 0.5 ? 'top' : 'bottom' }
  }
  const dragProps = (e: Entry | undefined) => (movableOf(e) ? { draggable: true } : {})

  function start(event: DragEvent, key: string, from?: string) {
    draggingFrom = from
    if (!event.dataTransfer) return
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', key)
    dragging = key
  }
  function end() {
    dragging = undefined
    draggingFrom = undefined
    over = undefined
    clearTimeout(openTimer)
  }
  // --- files: a tile of the pane of the staged files is dropped on an object, which then has it ---
  const STAGED = 'application/x-staged'
  const carriesFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes(STAGED)
  /** Whether an object takes files: any but a group. */
  const takesFiles = (own?: Entry) => canMove && !!own && typeOf(own) === 'object' && own.data?.kind !== undefined && own.data.kind !== 'group'

  /** Over a row that can take the dragged entry: it shows that, and a closed folder opens after a moment. */
  function hover(event: DragEvent, key: string, primary: DropTarget | undefined, own: Entry | undefined, node?: Node, reveal?: () => void) {
    if (carriesFiles(event)) {
      if (takesFiles(own)) {
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
        over = key
        overBeside = false
      } else if (over === key) over = undefined
      return
    }
    const { target, beside } = aim(event, primary, own)
    if (!dragged || !target || !moveFor(target)) {
      if (over === key) over = undefined
      return
    }
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    if (over !== key || overBeside !== beside) {
      over = key
      overBeside = beside
      clearTimeout(openTimer)
      if (!beside && node && node.folders.length + node.entries.length > 0 && !isOpen(node.path)) openTimer = setTimeout(() => (opened[node.path] = true), 700)
      else if (!beside && reveal) openTimer = setTimeout(reveal, 700)
    }
  }
  function drop(event: DragEvent, primary: DropTarget | undefined, own: Entry | undefined) {
    event.preventDefault()
    if (carriesFiles(event)) {
      over = undefined
      try {
        const ids = JSON.parse(event.dataTransfer?.getData(STAGED) ?? '[]') as number[]
        if (own && takesFiles(own) && Array.isArray(ids)) onfiles?.(own.path, ids)
      } catch {
        // not ours
      }
      return
    }
    const { target } = aim(event, primary, own)
    const move = target ? moveFor(target) : undefined
    const path = dragging
    end()
    if (move && path) onmove?.(path, move)
  }

  function pick(node: Node) {
    if (!node.entry) return toggle(node.path)
    opened[node.path] = selected === node.entry.path ? !opened[node.path] : true
    onselect(node.entry.path)
  }
</script>

{#snippet plus(context: NewContext | undefined, what: string)}
  {#if oncreate && context}<button class="plus" title="Neu: {what}" aria-label="Neu anlegen: {what}" onclick={() => oncreate(context)}>+</button>{/if}
{/snippet}

<!-- A group of the objects or a topic of the contents, with what is in it. -->
{#snippet group(e: Entry, depth: number, above: string[])}
  {@const id = idOf(e)}
  {@const aimed = { group: e }}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="row" class:active={selected === e.path} class:drop={over === e.path} class:dragging={dragging === e.path} {...dragProps(e)} ondragstart={(ev) => start(ev, e.path, above[above.length - 1])} ondragend={end} ondragover={(ev) => hover(ev, e.path, aimed, e, undefined, () => (openGroups[id] = true))} ondragleave={() => over === e.path && (over = undefined)} ondrop={(ev) => drop(ev, aimed, e)}>
    <button class="entry" style:padding-left="{depth * 14 + 4}px" onclick={() => pickGroup(e)} aria-expanded={groupOpen(id)}>
      <span class="what"><span class="t">{titleOf(e)}</span></span>
      {#if isDirty(e)}<span class="dot" title="Nicht gespeichert">●</span>{/if}
    </button>
    {@render plus(newContextBelow(e), titleOf(e))}
    <button class="num" tabindex="-1" aria-hidden="true" onclick={() => pickGroup(e)}>{sizeOf(e)}</button>
  </div>
  {#if groupOpen(id) && !above.includes(id)}
    {#each childrenOf(e) as child (idOf(child))}
      {#if isGroup(child) || isTopic(child)}{@render group(child, depth + 1, [...above, id])}{:else}{@render entry(child, depth + 1, undefined, id)}{/if}
    {/each}
  {/if}
{/snippet}

{#snippet folder(node: Node, depth: number, parentLabel?: string)}
  {@const own = node.entry}
  {@const target = targetOf(node)}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="row" class:active={own && selected === own.path} class:drop={over === node.path && !overBeside} class:beside-top={over === node.path && overBeside === 'top'} class:beside-bottom={over === node.path && overBeside === 'bottom'} style:--indent="{depth * 14 + 4}px" class:dragging={own && dragging === own.path} {...dragProps(own)} ondragstart={(e) => own && start(e, own.path)} ondragend={end} ondragover={(e) => hover(e, node.path, target, own, node)} ondragleave={() => over === node.path && (over = undefined)} ondrop={(e) => drop(e, target, own)}>
    <button class={own ? 'entry' : 'folder'} style:padding-left="{depth * 14 + 4}px" onclick={() => pick(node)} aria-expanded={isOpen(node.path)}>
      <span class="what"><span class="t">{shortName(labelOf(node), parentLabel)}</span></span>
      {#if own && isDirty(own)}<span class="dot" title="Nicht gespeichert">●</span>{/if}
    </button>
    <!-- The plus sits left of the number, so that the numbers stand in one column whether a row has a plus or not. -->
    {@render plus(newContextFor(node.path, node.entry), labelOf(node))}
    <button class="num" tabindex="-1" aria-hidden="true" onclick={() => pick(node)}>{node.count}</button>
  </div>
  {#if isOpen(node.path)}
    {#each itemsOf(node) as item ('node' in item ? item.node.path : item.entry.path)}
      {#if 'node' in item}{@render folder(item.node, depth + 1, own ? titleOf(own) : undefined)}{:else}{@render entry(item.entry, depth + 1, own ? titleOf(own) : undefined)}{/if}
    {/each}
  {/if}
{/snippet}

{#snippet entry(e: Entry, depth: number, parentLabel?: string, from?: string)}
  {@const target = holds(e) ? { parent: e } : undefined}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="row" class:active={selected === e.path} class:drop={over === e.path && !overBeside} class:beside-top={over === e.path && overBeside === 'top'} class:beside-bottom={over === e.path && overBeside === 'bottom'} style:--indent="{depth * 14 + 4}px" class:dragging={dragging === e.path} {...dragProps(e)} ondragstart={(ev) => start(ev, e.path, from)} ondragend={end} ondragover={(ev) => hover(ev, e.path, target, e)} ondragleave={() => over === e.path && (over = undefined)} ondrop={(ev) => drop(ev, target, e)}>
    <button class="entry" style:padding-left="{depth * 14 + 4}px" onclick={() => onselect(e.path)}>
      <span class="what">
        <span class="line">
          <span class="t">{shortName(titleOf(e), parentLabel)}</span>
          {#if repeating?.(e)}<svg class="clock" viewBox="0 0 16 16" width="12" height="12" role="img" aria-label="Wiederkehrend"><title>Wiederkehrend</title><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>{/if}
          {#each pills?.(e) ?? [] as pill}<span class="pill" class:type={pill.type}>{pill.text}</span>{/each}
        </span>
        {#if hint?.(e)}<span class="muted h">{hint(e)}</span>{/if}
      </span>
      {#if isDirty(e)}<span class="dot" title="Nicht gespeichert">●</span>{/if}
    </button>
    {@render plus(newContextBelow(e), titleOf(e))}
  </div>
{/snippet}

<!-- "Inhalte" and "Objekte": the top of a tree of groups, with its roots and what is in none. -->
{#snippet section(kind: 'object' | 'content', title: string, open: boolean, toggleOpen: () => void)}
  {@const top = kind === 'object' ? { objects: true as const } : { contents: true as const }}
  {@const total = totalOf(kind)}
  {#if trees[kind].byId.size > 0 || !needle}
    {#if total > 0 || !needle || rootsOf(kind).length > 0}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="row" class:drop={over === kind} ondragover={(ev) => hover(ev, kind, top, undefined, undefined, toggleOpen)} ondragleave={() => over === kind && (over = undefined)} ondrop={(ev) => drop(ev, top, undefined)}>
        <button class="folder" onclick={toggleOpen} aria-expanded={needle ? true : open}>
          <span class="what"><span class="t">{title}</span></span>
        </button>
        {@render plus({ type: kind === 'object' ? 'object' : 'topic' }, title)}
        <button class="num" tabindex="-1" aria-hidden="true" onclick={toggleOpen}>{total}</button>
      </div>
      {#if needle || open}
        {#each rootsOf(kind) as g (idOf(g))}{@render group(g, 1, [])}{/each}
        {#if looseOf(kind).length > 0}
          <div class="row">
            <button class="folder" style:padding-left="18px" onclick={() => (looseOpen[kind] = !looseOpen[kind])} aria-expanded={looseOpen[kind]}>
              <span class="what"><span class="t">{kind === 'object' ? 'Ohne Gruppe' : 'Ohne Thema'}</span></span>
            </button>
            <button class="num" tabindex="-1" aria-hidden="true" onclick={() => (looseOpen[kind] = !looseOpen[kind])}>{looseOf(kind).length}</button>
          </div>
          {#if looseOpen[kind]}{#each looseOf(kind) as e (idOf(e))}{#if isGroup(e) || isTopic(e)}{@render group(e, 2, [])}{:else}{@render entry(e, 2)}{/if}{/each}{/if}
        {/if}
      {/if}
    {/if}
  {/if}
{/snippet}

<div class="tree">
  {@render folder(entitiesNode, 0)}
  {@render section('content', 'Inhalte', contentsOpen, () => (contentsOpen = !contentsOpen))}
  {@render section('object', 'Objekte', objectsOpen, () => (objectsOpen = !objectsOpen))}
  {#if needle && entitiesNode.count === 0 && totalOf('object') === 0 && totalOf('content') === 0}<p class="muted pad">Nichts gefunden.</p>{/if}
  {#if allTags.length > 0}
    <div class="row">
      <button class="folder" onclick={() => (tagsOpen = !tagsOpen)} aria-expanded={tagsOpen}>
        <span class="what"><span class="t">Tags</span></span>
      </button>
      {#if tagsOpen}<button class="sort" title={tagsByCount ? 'Nach Anzahl, zu A–Z wechseln' : 'A–Z, nach Anzahl sortieren'} onclick={() => (tagsByCount = !tagsByCount)}>{tagsByCount ? '1–9' : 'A–Z'}</button>{/if}
      <button class="num" tabindex="-1" aria-hidden="true" onclick={() => (tagsOpen = !tagsOpen)}>{allTags.length}</button>
    </div>
    {#if tagsOpen}
      {#each allTags as [tag, count] (tag)}
        <div class="row">
          <button class="folder" class:internal={tag.startsWith('_')} style:padding-left="18px" onclick={() => ontag?.(tag)}>
            <span class="what"><span class="t">{tag}</span></span>
          </button>
          <button class="num" tabindex="-1" aria-hidden="true" onclick={() => ontag?.(tag)}>{count}</button>
        </div>
      {/each}
    {/if}
  {/if}
</div>

<style>
  .tree { padding: 4px 6px 12px; overflow: auto; flex: 1; min-height: 0; }
  .row { display: flex; align-items: center; border-radius: 6px; }
  .row:hover { background: var(--wash); }
  .row.active { background: var(--accent-wash); color: var(--accent); }
  .row.drop { background: var(--accent-wash); outline: 2px solid var(--accent); outline-offset: -2px; }
  /* Dropped beside a place: a line with a small circle at its start, at the edge of the row (as in a list in the Finder). */
  .row { position: relative; }
  .row.beside-top::after, .row.beside-bottom::after { content: ''; position: absolute; left: var(--indent); right: 0; height: 2px; background: var(--accent); pointer-events: none; }
  .row.beside-top::before, .row.beside-bottom::before { content: ''; position: absolute; left: calc(var(--indent) - 5px); width: 6px; height: 6px; border: 2px solid var(--accent); border-radius: 50%; background: var(--paper); pointer-events: none; z-index: 1; }
  .row.beside-top::after { top: -1px; }
  .row.beside-top::before { top: -4px; }
  .row.beside-bottom::after { bottom: -1px; }
  .row.beside-bottom::before { bottom: -4px; }
  .row.dragging { opacity: 0.45; }
  .row > button { display: flex; gap: 8px; align-items: center; flex: 1; min-width: 0; text-align: left; border: 0; background: none; border-radius: 6px; padding: 3px 6px; }
  .folder { min-height: 26px; }
  .sort { border: 0; background: none; color: var(--muted); font-size: 0.8rem; padding: 2px 6px; }
  .folder.internal { color: var(--muted); }
  .row > .num { flex: none; min-width: 2.5em; justify-content: flex-end; color: var(--muted); font-size: 0.8rem; padding: 3px 6px 3px 0; }
  .row.active > .num { color: inherit; }
  /* The plus shows when the mouse is over the row (or the keyboard is on it). */
  .row > .plus { flex: none; width: 24px; height: 24px; padding: 0; justify-content: center; border-radius: 6px; color: var(--accent); opacity: 0; line-height: 1; font-size: 1.0667rem; }
  .row:hover > .plus, .row > .plus:focus-visible { opacity: 1; }
  .what { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .line { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .pill { flex: none; margin-left: auto; font-size: 0.75rem; line-height: 1.4; padding: 0 8px; border-radius: 999px; background: var(--wash); color: var(--muted); }
  .pill.type { background: var(--accent-wash); color: var(--accent); }
  .pill + .pill { margin-left: 0; }
  .clock { flex: none; color: var(--muted); position: relative; top: 0.5px; }
  .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .h { font-size: 0.8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { color: var(--bad); }
  .pad { padding: 10px; }
</style>
