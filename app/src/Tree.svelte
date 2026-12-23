<script lang="ts">
  import { arrowList } from './keys.js'
  import { tick, untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { FOLDER_KINDS, FOLDER_TITLES, filedAs, folderIndex, holds, hostOf, idOf, isDirty, isFolder, newContextBelow, newContextFor, newContextIn, namesOf, moveOf, parentIdOf, shortName, siblingTarget, titleOf, typeOf, writtenOn, type DropTarget, type Entry, type FolderKind, type GroupIndex, type NewContext, type ParentMove } from './logic.js'

  let { entries, selected, filter = '', written, hint, repeating, made, canMove = false, onselect, onclose, oncreate, onmove, onfiles, onpicked, pills }: { entries: Entry[]; selected?: string; filter?: string; written?: ReadonlyMap<string, string>; hint?: (entry: Entry) => string; repeating?: (entry: Entry) => boolean; made?: (entry: Entry) => boolean; canMove?: boolean; onselect: (path: string) => void; onclose?: () => void; oncreate?: (context: NewContext) => void; onmove?: (moves: { path: string; move: ParentMove }[]) => void; onfiles?: (path: string, ids: number[]) => void; onpicked?: (paths: string[]) => void; pills?: (entry: Entry) => { text: string; type?: boolean }[] } = $props()

  /** A node of the tree of places: a place that holds others (named after it, opens on its click), or "Orte" itself. */
  interface Node { name: string; path: string; count: number; folders: Node[]; entries: Entry[]; entry?: Entry }
  type Item = { label: string; node: Node } | { label: string; entry: Entry }

  /** The trees of folders: what they hold, what they are called on screen (plural), the node they stand for, how deep they stand. */
  const SECTIONS: Record<FolderKind, { title: string; path: string; depth: number }> = {
    content: { title: FOLDER_TITLES.content, path: 'contents', depth: 0 },
    object: { title: FOLDER_TITLES.object, path: 'objects', depth: 0 },
    thing: { title: FOLDER_TITLES.thing, path: 'entities/things', depth: 1 },
    event: { title: FOLDER_TITLES.event, path: 'entities/events', depth: 1 },
    organization: { title: FOLDER_TITLES.organization, path: 'entities/organizations', depth: 1 },
    person: { title: FOLDER_TITLES.person, path: 'entities/people', depth: 1 },
  }
  /** What the entities are listed as, by name: the places are a tree of their own. */
  const ENTITY_ROWS: (FolderKind | 'places')[] = ['thing', 'event', 'organization', 'places', 'person']
  const PLACES = 'entities/places'
  /** What a node is called: the entry that stands for it, else the fixed name. */
  /** A content whose moment of publication has not come yet. */
  const scheduled = (e: Entry) => {
    const at = e.data?.published_at
    return typeof at === 'string' && Date.parse(at) > Date.now()
  }
  const labelOf = (node: Node) => (node.entry ? titleOf(node.entry) : node.name)

  const needle = $derived(filter.trim().toLowerCase())
  /** What the search finds: the names, the id, the tags (also the internal ones), and what is written on a picture (from three letters on). */
  const tagsOf = (e: Entry): string[] => (Array.isArray(e.data?.tags) ? e.data.tags.filter((t): t is string => typeof t === 'string') : [])
  /** `#Tag` filters by exactly that tag (what a click on a tag sets); any other text searches names, id and tags. */
  const wantedTag = $derived(needle.startsWith('#') ? needle.slice(1).trim() : undefined)
  const matches = (e: Entry) => {
    if (!needle) return true
    if (wantedTag !== undefined) return tagsOf(e).some((t) => t.toLowerCase() === wantedTag)
    return namesOf(e).some((n) => n.toLowerCase().includes(needle)) || idOf(e).includes(needle) || tagsOf(e).some((t) => t.toLowerCase().includes(needle)) || (needle.length > 2 && writtenOn(e, written).toLowerCase().includes(needle))
  }
  /** Files that cannot be read (no data): listed by their file name, so that they do not vanish. */
  const brokenEntries = $derived(entries.filter((e) => !e.data && (!needle || e.path.toLowerCase().includes(needle))))
  const byPath = $derived(new Map(entries.map((e) => [e.path, e])))
  const byIdAll = $derived(new Map(entries.map((e) => [idOf(e), e])))
  const findId = (id: string) => byIdAll.get(id)

  /** The places that match, with the places they lie in, as nodes: a place with others in it is a node (its entry), the others are entries. */
  function placeTree(): { folders: Node[]; entries: Entry[]; count: number } {
    const places = entries.filter((e) => typeOf(e) === 'place')
    const byId = new Map(places.map((e) => [idOf(e), e]))
    const upRaw = (e: Entry) => {
      const p = parentIdOf(e)
      return p && p !== idOf(e) ? byId.get(p) : undefined
    }
    // Places that lie in each other (a loop) would vanish from the tree: they stand at the top instead.
    const looped = new Set<string>()
    for (const e of places) {
      let at = upRaw(e)
      for (let step = 0; at && step < 64 && at !== e; step++) at = upRaw(at)
      if (at === e) looped.add(idOf(e))
    }
    const up = (e: Entry) => (looped.has(idOf(e)) ? undefined : upRaw(e))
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

  /** "Orte": the places as a tree by `parent`. Only what matches the search; each node counts what is below it. */
  const placesNode = $derived.by((): Node => {
    const places = placeTree()
    return { name: 'Orte', path: PLACES, count: places.count, folders: places.folders, entries: places.entries }
  })

  /** What a node shows: its nodes and entries together, by name. */
  const itemsOf = (node: Node): Item[] => {
    const items: Item[] = [...node.folders.map((f): Item => ({ label: labelOf(f), node: f })), ...node.entries.map((e): Item => ({ label: titleOf(e), entry: e }))]
    return items.sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true }))
  }

  // Everything starts closed. A search opens what it finds.
  let opened = $state<Record<string, boolean>>({})
  const isOpen = (path: string) => (needle ? true : !!opened[path])
  /** The node (Objekte, a group of places, ...) that is the active one: a click on it makes it that, and opens or closes it. */
  let heading = $state<string>()
  $effect(() => {
    if (selected) untrack(() => (heading = undefined))
  })
  /**
   * A click on a node without an entry of its own: it becomes the active one and opens or closes (other folders stay as they are).
   * Cursor keys (`step`) only make it the active one.
   */
  function head(path: string, step = false) {
    if (!step) {
      opened[path] = !opened[path]
      if (opened[path]) {
        const kind = FOLDER_KINDS.find((k) => SECTIONS[k].path === path)
        showAlso(path === 'entities' ? [path] : path === PLACES || (kind && SECTIONS[kind].depth > 0) ? ['entities', path] : [path], [])
      }
    }
    if (!selected) {
      heading = path
      return
    }
    onclose?.()
    void tick().then(() => {
      if (!selected) heading = path
    })
  }

  // --- the trees of folders (contents, objects, and each type of entities), by `parent` ---
  const trees = $derived(Object.fromEntries(FOLDER_KINDS.map((kind) => [kind, folderIndex(entries, kind)])) as Record<FolderKind, GroupIndex>)
  /** With a search: what matches and the folders above it. */
  const visibleIn = (tree: GroupIndex): Set<string> | undefined => {
    if (!needle) return undefined
    const found = new Set<string>()
    for (const e of tree.byId.values()) {
      if (!matches(e)) continue
      for (let at: string | undefined = idOf(e); at !== undefined && !found.has(at); at = tree.up.get(at)) found.add(at)
    }
    return found
  }
  const visible = $derived(Object.fromEntries(FOLDER_KINDS.map((kind) => [kind, visibleIn(trees[kind])])) as Record<FolderKind, Set<string> | undefined>)
  const shown = (kind: FolderKind) => (e: Entry) => !visible[kind] || visible[kind]!.has(idOf(e))
  const childrenOf = (kind: FolderKind, e: Entry) => (trees[kind].members.get(idOf(e)) ?? []).filter(shown(kind))
  /** What is below a folder (not the folders), each once. */
  const sizeOf = (kind: FolderKind, e: Entry): number => {
    const tree = trees[kind]
    const seen = new Set<string>()
    const walk = (folder: string) => {
      for (const m of tree.members.get(folder) ?? []) if (!seen.has(idOf(m))) (seen.add(idOf(m)), walk(idOf(m)))
    }
    walk(idOf(e))
    return [...seen].filter((id) => !isFolder(tree.byId.get(id)!) && (!visible[kind] || visible[kind]!.has(id))).length
  }
  /** What is shown as a group that opens: a folder, or an event with parts. */
  const isGroup = (kind: FolderKind, e: Entry) => isFolder(e) || trees[kind].members.has(idOf(e))
  const rootsOf = (kind: FolderKind) => trees[kind].roots.filter(shown(kind))
  const totalOf = (kind: FolderKind) => [...trees[kind].byId.values()].filter((e) => !isFolder(e) && shown(kind)(e)).length
  const entitiesCount = $derived(placesNode.count + (['thing', 'event', 'organization', 'person'] as const).reduce((n, kind) => n + totalOf(kind), 0))

  /** Who signs in: a plain list at the end, nothing is made or filed there. */
  const ACCOUNTS = 'accounts'
  const accounts = $derived(entries.filter((e) => typeOf(e) === 'account' && matches(e)).sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'de')))

  let openGroups = $state<Record<string, boolean>>({})
  const groupOpen = (id: string) => (needle ? true : !!openGroups[id])

  // What lies above an entry:
  function above(e: Entry): { nodes: string[]; groups: string[] } {
    if (typeOf(e) === 'place') {
      const byId = new Map(entries.map((x) => [idOf(x), x]))
      const nodes = ['entities', PLACES]
      for (let at = byId.get(parentIdOf(e) ?? ''), n = 0; at && n < 50; at = byId.get(parentIdOf(at) ?? ''), n++) nodes.push(at.path)
      return { nodes, groups: [] }
    }
    if (typeOf(e) === 'account') return { nodes: [ACCOUNTS], groups: [] }
    const kind = filedAs(e)
    if (!kind) return { nodes: [], groups: [] }
    const groups: string[] = []
    const tree = trees[kind]
    const seen = new Set<string>()
    for (let up = tree.up.get(idOf(e)); up !== undefined && !seen.has(up); up = tree.up.get(up)) (seen.add(up), groups.push(up))
    return { nodes: [...(SECTIONS[kind].depth > 0 ? ['entities'] : []), SECTIONS[kind].path], groups }
  }
  /** Opens these nodes and folders; nothing is closed (a folder closes only when it is clicked). */
  function showAlso(nodes: string[], groups: string[]) {
    for (const k of nodes) opened[k] = true
    for (const k of groups) openGroups[k] = true
  }
  /** What lies above this entry is open, and the entry itself (a folder, a place that holds others). */
  function openOnly(e: Entry) {
    const a = above(e)
    if (typeOf(e) === 'place') showAlso([...a.nodes, e.path], a.groups)
    else showAlso(a.nodes, [...a.groups, idOf(e)])
  }
  $effect(() => {
    const e = selected ? byPath.get(selected) : undefined
    if (!e) return
    const a = above(e)
    untrack(() => showAlso(a.nodes, a.groups))
  })

  // --- several entries: cmd/ctrl-click adds or takes one away, shift-click takes the rows between the last one and this one ---
  const picked = new SvelteSet<string>()
  // What is picked is told on: the chat is about it.
  $effect(() => {
    const paths = [...picked]
    untrack(() => onpicked?.(paths))
  })
  let anchor: string | undefined
  let treeEl: HTMLElement | undefined = $state()
  /** Handles a click with a modifier key (true: nothing else is to be done); a click without one makes that entry the only one. */
  function modified(ev: MouseEvent, path: string): boolean {
    if (!canMove) return false
    if (!(ev.metaKey || ev.ctrlKey || ev.shiftKey)) {
      picked.clear()
      anchor = path
      return false
    }
    ev.preventDefault()
    const base = anchor ?? selected
    if (ev.shiftKey && base && treeEl) {
      const rows = [...treeEl.querySelectorAll<HTMLElement>('.row[data-path]')].map((r) => r.dataset.path!)
      const a = rows.indexOf(base)
      const b = rows.indexOf(path)
      if (a >= 0 && b >= 0) {
        picked.clear()
        for (const p of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(p)
        return true
      }
    }
    if (picked.size === 0 && base && base !== path) picked.add(base)
    if (picked.has(path)) picked.delete(path)
    else picked.add(path)
    anchor = path
    return true
  }

  function pickGroup(e: Entry) {
    const id = idOf(e)
    openGroups[id] = !openGroups[id]
    if (openGroups[id]) openOnly(e)
    onselect(e.path)
  }

  // --- moving: an entry is dragged onto what it is to lie in (a street, a square, a locality, a folder) or onto the top of its tree ---
  let dragging = $state<string>()
  /** The row that is shown faded: set after the browser took the picture of the row, else the picture is faded too (and the redraw of all rows delays the start). */
  let faded = $state<string[]>([])
  /** What is dragged: the entry that was taken, or all the picked ones if it is one of them. */
  let draggedList: Entry[] = []
  /** Where the dragged entry would go if it were dropped here: the key of the row it is over, and whether it would be its sibling (dropped at its edge) or lie in it. */
  // Not reactive: the highlight is put on the row itself, so that moving over the rows does not draw all of them again.
  let over: string | undefined
  let overBeside: false | 'top' | 'bottom' = false
  let overEl: HTMLElement | null = null
  function setOver(el: HTMLElement | null, key?: string, beside: false | 'top' | 'bottom' = false) {
    if (overEl && overEl !== el) overEl.classList.remove('drop', 'beside-top', 'beside-bottom')
    overEl = el
    over = key
    overBeside = beside
    if (!el) return
    el.classList.toggle('drop', !beside)
    el.classList.toggle('beside-top', beside === 'top')
    el.classList.toggle('beside-bottom', beside === 'bottom')
  }
  let openTimer: ReturnType<typeof setTimeout> | undefined
  /** What was open when the pointer took an entry, and where it was dropped: what the drag opened closes again, except the folder it was dropped in. */
  let before: { nodes: Record<string, boolean>; groups: Record<string, boolean> } | undefined
  let dropped: DropTarget | undefined
  function settle() {
    const target = dropped
    const snapshot = before
    dropped = undefined
    before = undefined
    const folder = target?.parent ?? target?.folder ?? target?.event
    if (folder) {
      openOnly(folder)
      onselect(folder.path)
    } else if (target?.places || target?.root) {
      const path = target.root ? SECTIONS[target.root].path : PLACES
      opened[path] = false
      head(path)
    } else if (snapshot) {
      for (const k of Object.keys(opened)) opened[k] = !!snapshot.nodes[k]
      for (const k of Object.keys(openGroups)) openGroups[k] = !!snapshot.groups[k]
    }
  }
  /** What dropping what is dragged on a target does to each of the entries, as far as it can be done. */
  const movesFor = (target: DropTarget) => draggedList.flatMap((e) => { const m = moveOf(e, target, entries); return m ? [{ path: e.path, move: m }] : [] })

  /** What a node is as a target: its own place, or "Orte". */
  function targetOf(node: Node): DropTarget | undefined {
    if (node.entry) return holds(node.entry) ? { parent: node.entry } : undefined
    if (node.path === PLACES) return { places: true }
    return undefined
  }
  /** An event that is no part of another takes events as its parts. */
  const eventTarget = (e: Entry): DropTarget | undefined => (typeOf(e) === 'event' && !hostOf(e, findId) ? { event: e } : undefined)
  const movableOf = (e?: Entry) => canMove && !!e && typeOf(e) !== undefined && typeOf(e) !== 'account'
  /**
   * What a row is as a target at the place of the pointer: in the middle of an entry that holds others, the entry itself (the dragged one
   * lies in it); at its upper or lower edge, and anywhere on one that holds none, what it lies in (the dragged one becomes its sibling).
   */
  function aim(event: DragEvent, primary: DropTarget | undefined, own: Entry | undefined): { target: DropTarget | undefined; beside: false | 'top' | 'bottom' } {
    const beside = siblingTarget(own, entries)
    if (!beside) return { target: primary, beside: false }
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const at = box.height > 0 ? (event.clientY - box.top) / box.height : 0.5
    if (primary && (at >= 0.28 && at <= 0.72 || movesFor(beside).length === 0)) return { target: primary, beside: false }
    return { target: beside, beside: at < 0.5 ? 'top' : 'bottom' }
  }
  /**
   * Moving an entry is done with the pointer, not with the drag and drop of the browser (which shows a picture of the row, and in
   * Safari does not start at a button): after a few pixels the entry is dragged, and what is under the pointer is told with the same
   * events as a drag would send (dragover, dragleave, drop), so that the rows below need one way only.
   */

  let stopMoving: (() => void) | undefined
  function press(event: PointerEvent, key: string) {
    if (event.button !== 0 || !canMove) return
    stopMoving?.()
    const x0 = event.clientX
    const y0 = event.clientY
    const keys = picked.has(key) && picked.size > 1 ? [...picked].filter((k) => movableOf(byPath.get(k))) : [key]
    const row0 = (event.target as HTMLElement).closest('.row') as HTMLElement | null
    const box0 = row0?.getBoundingClientRect()
    /** The copy of the row that follows the pointer, held where it was taken. */
    let copy: HTMLElement | undefined
    let active = false
    let last: Element | null = null
    let accepted = false
    const fire = (row: Element | null, type: string, y: number): boolean => {
      if (!row) return false
      const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown; clientY: number }
      e.dataTransfer = { effectAllowed: '', dropEffect: '', types: [] as string[], setData() {}, getData: () => '' }
      e.clientY = y
      row.dispatchEvent(e)
      return e.defaultPrevented
    }
    const noSelect = (e: Event) => e.preventDefault()
    const scroll = (y: number) => {
      const box = (event.target as HTMLElement).closest('.tree')?.getBoundingClientRect()
      if (!box) return
      const tree = (event.target as HTMLElement).closest('.tree')!
      if (y < box.top + 28) tree.scrollTop -= 12
      else if (y > box.bottom - 28) tree.scrollTop += 12
    }
    const move = (e: PointerEvent) => {
      if (!active) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0) < 5) return
        active = true
        if (!picked.has(key)) picked.clear()
        dragging = key
        before = { nodes: { ...opened }, groups: { ...openGroups } }
        draggedList = keys.map((k) => byPath.get(k)).filter((e): e is Entry => !!e)
        faded = keys
        document.addEventListener('selectstart', noSelect)
        document.documentElement.classList.add('tree-moving')
      }
      if (row0 && box0 && !copy) {
        const plain = (el: HTMLElement) => {
          el.classList.remove('dragging', 'active', 'picked', 'drop', 'beside-top', 'beside-bottom')
          el.removeAttribute('draggable')
          el.style.contentVisibility = 'visible'
          el.style.setProperty('background', 'white', 'important')
          return el
        }
        if (keys.length < 2) {
          copy = plain(row0.cloneNode(true) as HTMLElement)
          Object.assign(copy.style, { position: 'fixed', left: `${box0.left}px`, top: `${box0.top}px`, willChange: 'transform', width: `${box0.width}px`, height: `${box0.height}px`, margin: '0', zIndex: '100', pointerEvents: 'none', boxShadow: '0 4px 14px rgb(0 0 0 / 0.18)' })
        } else {
          // Several: the rows in a stack below and right of the pointer, as the Finder shows them, and the number at its corner.
          copy = document.createElement('div')
          const width = Math.min(box0.width, 260)
          Object.assign(copy.style, { position: 'fixed', left: `${x0 + 16}px`, top: `${y0 + 12}px`, willChange: 'transform', width: `${width}px`, height: `${box0.height}px`, zIndex: '100', pointerEvents: 'none' })
          const found = keys.map((k) => treeEl?.querySelector<HTMLElement>(`.row[data-path="${CSS.escape(k)}"]`)).filter((r): r is HTMLElement => !!r)
          found.sort((p, q) => (p.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
          found.slice(0, 8).forEach((r, j) => {
            const item = plain(r.cloneNode(true) as HTMLElement)
            Object.assign(item.style, { position: 'absolute', left: '0', top: `${j * box0.height}px`, width: `${width}px`, height: `${box0.height}px`, margin: '0', boxShadow: '0 1px 4px rgb(0 0 0 / 0.2)' })
            copy!.append(item)
          })
          const badge = document.createElement('span')
          badge.textContent = String(keys.length)
          Object.assign(badge.style, { position: 'absolute', left: '-12px', top: '-10px', minWidth: '22px', height: '22px', padding: '0 6px', boxSizing: 'border-box', borderRadius: '11px', background: 'var(--bad)', color: 'white', fontSize: '0.8rem', fontWeight: '600', lineHeight: '22px', textAlign: 'center' })
          copy.append(badge)
        }
        copy.setAttribute('aria-hidden', 'true')
        document.body.append(copy)
      }
      // The copy follows at once (only a transform: no layout); what is under the pointer is looked at once per frame.
      if (copy && box0) copy.style.transform = `translate(${e.clientX - x0}px, ${e.clientY - y0}px)`
      at = { x: e.clientX, y: e.clientY }
      frame ??= requestAnimationFrame(() => {
        frame = undefined
        probe()
      })
    }
    let at = { x: x0, y: y0 }
    let frame: number | undefined
    const probe = () => {
      scroll(at.y)
      const row = document.elementFromPoint(at.x, at.y)?.closest('.row') ?? null
      if (row === last && row === lastProbed && at.y === lastY) return
      if (last && last !== row) fire(last, 'dragleave', at.y)
      last = row
      lastProbed = row
      lastY = at.y
      accepted = fire(row, 'dragover', at.y)
    }
    let lastProbed: Element | null = null
    let lastY = -1
    const finish = (e: PointerEvent) => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      if (active && e.type === 'pointerup') {
        at = { x: e.clientX, y: e.clientY }
        probe()
      }
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      document.removeEventListener('selectstart', noSelect)
      document.documentElement.classList.remove('tree-moving')
      stopMoving = undefined
      copy?.remove()
      if (!active) return
      // What was dragged is not clicked as well.
      window.addEventListener('click', stop, true)
      setTimeout(() => window.removeEventListener('click', stop, true), 0)
      if (accepted && e.type === 'pointerup' && last) fire(last, 'drop', e.clientY)
      end()
      settle()
    }
    const stop = (c: Event) => c.stopPropagation()
    stopMoving = () => {
      if (active) end()
      finish(new PointerEvent('pointercancel'))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }
  function end() {
    dragging = undefined
    faded = []
    draggedList = []
    setOver(null)
    clearTimeout(openTimer)
  }
  // --- files: a tile of the pane of the staged files is dropped on an object, which then has it ---
  const STAGED = 'application/x-staged'
  const carriesFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes(STAGED)
  /** Whether an entry takes files: an object. */
  const takesFiles = (own?: Entry) => canMove && !!own && typeOf(own) === 'object'

  /** Over a row that can take the dragged entry: it shows that, and a closed folder opens after a moment. */
  function hover(event: DragEvent, key: string, primary: DropTarget | undefined, own: Entry | undefined, node?: Node, reveal?: () => void) {
    if (carriesFiles(event)) {
      if (takesFiles(own)) {
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
        setOver(event.currentTarget as HTMLElement, key)
      } else if (over === key) setOver(null)
      return
    }
    const { target, beside } = aim(event, primary, own)
    if (!target || movesFor(target).length === 0) {
      if (over === key) setOver(null)
      return
    }
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    if (over !== key || overBeside !== beside) {
      setOver(event.currentTarget as HTMLElement, key, beside)
      clearTimeout(openTimer)
      if (!beside && node && node.folders.length + node.entries.length > 0 && !isOpen(node.path)) openTimer = setTimeout(() => (opened[node.path] = true), 700)
      else if (!beside && reveal) openTimer = setTimeout(reveal, 700)
    }
  }
  function drop(event: DragEvent, primary: DropTarget | undefined, own: Entry | undefined) {
    event.preventDefault()
    if (carriesFiles(event)) {
      setOver(null)
      try {
        const ids = JSON.parse(event.dataTransfer?.getData(STAGED) ?? '[]') as number[]
        if (own && takesFiles(own) && Array.isArray(ids)) onfiles?.(own.path, ids)
      } catch {
        // not ours
      }
      return
    }
    const { target } = aim(event, primary, own)
    const moves = target ? movesFor(target) : []
    end()
    if (moves.length > 0) {
      dropped = target
      onmove?.(moves)
    }
  }

  /** The cursor keys select a folder that has an entry of its own without opening or closing it (a click does that). */
  function selectOnly(row: HTMLElement): boolean {
    const headingPath = row.closest<HTMLElement>('.row')?.dataset.heading
    if (headingPath && row.matches('button.folder')) {
      head(headingPath, true)
      return true
    }
    const path = row.closest<HTMLElement>('.row')?.dataset.path
    if (!path || !row.matches('button.entry[aria-expanded]')) return false
    onselect(path)
    return true
  }

  /** Left on an entry: the folder it lies in is selected and closed, and has the focus. */
  function closeParent(row: HTMLElement): boolean {
    const path = row.closest<HTMLElement>('.row')?.dataset.path
    const entry = path ? byPath.get(path) : undefined
    const parentId = parentIdOf(entry)
    const parent = parentId ? entries.find((x) => idOf(x) === parentId) : undefined
    if (!parent) return false
    if (typeOf(parent) === 'place') opened[parent.path] = false
    else openGroups[idOf(parent)] = false
    onselect(parent.path)
    void tick().then(() => treeEl?.querySelector<HTMLElement>(`.row[data-path="${CSS.escape(parent.path)}"] > button.entry`)?.focus())
    return true
  }

  function pick(node: Node) {
    if (!node.entry) return head(node.path)
    opened[node.path] = !opened[node.path]
    if (opened[node.path]) openOnly(node.entry)
    onselect(node.entry.path)
  }
</script>

{#snippet plus(context: NewContext | undefined, what: string)}
  {#if oncreate && context}<button class="plus" title="Neu: {what}" aria-label="Neu anlegen: {what}" onclick={() => oncreate(context)}>+</button>{/if}
{/snippet}

{#snippet plusFolder(context: NewContext | undefined, what: string)}
  {#if oncreate && context}
    <button class="plus" title="Neuer Ordner: {what}" aria-label="Neuen Ordner anlegen: {what}" onclick={() => oncreate(context)}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 4a1 1 0 0 1 1-1h3.3l1.4 1.6h6.3a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" /></svg>
    </button>
  {/if}
{/snippet}

<!-- What can be made in a folder (or at the top of a tree of folders): an entry of what it holds, and a folder. Objects are not made by hand. -->
{#snippet makers(kind: FolderKind, folder: Entry | undefined, what: string)}
  {#if kind !== 'object'}{@render plus(newContextIn(kind, folder), what)}{/if}
  {@render plusFolder(newContextIn(kind, folder, true), what)}
{/snippet}

<!-- A folder, with what is in it. -->
{#snippet group(kind: FolderKind, e: Entry, depth: number, above: string[])}
  {@const id = idOf(e)}
  {@const aimed = isFolder(e) ? { folder: e } : eventTarget(e)}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="row" class:folder={isFolder(e)} class:made={made?.(e)} class:active={selected === e.path} style:--indent="{depth * 14 + 4}px" class:picked={picked.has(e.path)} class:dragging={faded.includes(e.path)} data-path={e.path} onpointerdown={(ev) => movableOf(e) && press(ev, e.path)} ondragover={(ev) => hover(ev, e.path, aimed, e, undefined, () => (openGroups[id] = true))} ondragenter={(ev) => dragging && ev.preventDefault()} ondragleave={() => over === e.path && setOver(null)} ondrop={(ev) => drop(ev, aimed, e)}>
    <button class="entry" style:padding-left="{depth * 14 + 20}px" onclick={(ev) => modified(ev, e.path) || pickGroup(e)} aria-expanded={groupOpen(id)}>
      <span class="what"><span class="line"><span class="t">{titleOf(e)}</span>{#if repeating?.(e)}<svg class="clock" viewBox="0 0 16 16" width="10" height="10" role="img" aria-label="Wiederkehrend"><title>Wiederkehrend</title><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>{/if}</span></span>
      
    </button>
    {#if isFolder(e)}{@render makers(kind, e, titleOf(e))}{:else}{@render plus(newContextBelow(e, findId), titleOf(e))}{/if}
    <button class="num" tabindex="-1" aria-hidden="true" onclick={() => pickGroup(e)}>{sizeOf(kind, e)}</button>
  </div>
  {#if groupOpen(id) && !above.includes(id)}
    {#each childrenOf(kind, e) as child (idOf(child))}
      {#if isGroup(kind, child)}{@render group(kind, child, depth + 1, [...above, id])}{:else}{@render entry(child, depth + 1)}{/if}
    {/each}
  {/if}
{/snippet}

<!-- "Orte" and a place that holds others. -->
{#snippet folder(node: Node, depth: number, parentLabel?: string)}
  {@const own = node.entry}
  {@const target = targetOf(node)}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="row" class:made={!!own && made?.(own)} class:active={(own && selected === own.path) || heading === node.path} style:--indent="{depth * 14 + 4}px" class:picked={!!own && picked.has(own.path)} class:dragging={!!own && faded.includes(own.path)} data-path={own?.path} data-heading={own ? undefined : node.path} onpointerdown={(ev) => own && movableOf(own) && press(ev, own.path)} ondragover={(e) => hover(e, node.path, target, own, node)} ondragenter={(ev) => dragging && ev.preventDefault()} ondragleave={() => over === node.path && setOver(null)} ondrop={(e) => drop(e, target, own)}>
    <button class={own ? 'entry' : 'folder'} style:padding-left="{depth * 14 + 20}px" onclick={(ev) => (own && modified(ev, own.path)) || pick(node)} aria-expanded={isOpen(node.path)}>
      <span class="what"><span class="t">{shortName(labelOf(node), parentLabel)}</span></span>
      
    </button>
    <!-- The plus sits left of the number, so that the numbers stand in one column whether a row has a plus or not. -->
    {@render plus(newContextFor(node.path, node.entry, findId), labelOf(node))}
    <button class="num" tabindex="-1" aria-hidden="true" onclick={() => pick(node)}>{node.count}</button>
  </div>
  {#if isOpen(node.path)}
    {#each itemsOf(node) as item ('node' in item ? item.node.path : item.entry.path)}
      {#if 'node' in item}{@render folder(item.node, depth + 1, own ? titleOf(own) : undefined)}{:else}{@render entry(item.entry, depth + 1, own ? titleOf(own) : undefined)}{/if}
    {/each}
  {/if}
{/snippet}

{#snippet entry(e: Entry, depth: number, parentLabel?: string)}
  {@const target = holds(e) ? { parent: e } : eventTarget(e)}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="row" class:made={made?.(e)} class:active={selected === e.path} style:--indent="{depth * 14 + 4}px" class:picked={picked.has(e.path)} class:dragging={faded.includes(e.path)} data-path={e.path} onpointerdown={(ev) => movableOf(e) && press(ev, e.path)} ondragover={(ev) => hover(ev, e.path, target, e)} ondragenter={(ev) => dragging && ev.preventDefault()} ondragleave={() => over === e.path && setOver(null)} ondrop={(ev) => drop(ev, target, e)}>
    <button class="entry" style:padding-left="{depth * 14 + 20}px" onclick={(ev) => modified(ev, e.path) || onselect(e.path)}>
      <span class="what">
        <span class="line">
          <span class="t" class:planned={scheduled(e)} class:broken={!e.data} title={scheduled(e) ? 'Noch nicht veröffentlicht: erscheint erst später im Newsfeed' : undefined}>{e.data ? shortName(titleOf(e), parentLabel) : e.path.split('/').pop()}</span>
          {#if repeating?.(e)}<svg class="clock" viewBox="0 0 16 16" width="10" height="10" role="img" aria-label="Wiederkehrend"><title>Wiederkehrend</title><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>{/if}
          {#each pills?.(e) ?? [] as pill}<span class="pill" class:type={pill.type}>{pill.text}</span>{/each}
        </span>
        {#if hint?.(e)}<span class="muted h">{hint(e)}</span>{/if}
      </span>
      
    </button>
    {@render plus(newContextBelow(e, findId), titleOf(e))}
  </div>
{/snippet}

<!-- A tree of folders of one kind (Inhalte, Objekte, Personen, ...): its top row, the folders at the top and what lies in none. -->
{#snippet section(kind: FolderKind)}
  {@const info = SECTIONS[kind]}
  {@const top = { root: kind }}
  {@const total = totalOf(kind)}
  {#if (trees[kind].byId.size > 0 && (!needle || total > 0 || rootsOf(kind).length > 0)) || !needle}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="row" class:active={heading === info.path} data-heading={info.path} ondragover={(ev) => hover(ev, kind, top, undefined, undefined, () => (opened[info.path] = true))} ondragenter={(ev) => dragging && ev.preventDefault()} ondragleave={() => over === kind && setOver(null)} ondrop={(ev) => drop(ev, top, undefined)}>
      <button class="folder" style:padding-left="{info.depth * 14 + 20}px" onclick={() => head(info.path)} aria-expanded={isOpen(info.path)}>
        <span class="what"><span class="t">{info.title}</span></span>
      </button>
      {@render makers(kind, undefined, info.title)}
      <button class="num" tabindex="-1" aria-hidden="true" onclick={() => head(info.path)}>{total}</button>
    </div>
    {#if isOpen(info.path)}
      {#each rootsOf(kind) as e (idOf(e))}{#if isGroup(kind, e)}{@render group(kind, e, info.depth + 1, [])}{:else}{@render entry(e, info.depth + 1)}{/if}{/each}
    {/if}
  {/if}
{/snippet}

<svelte:window onkeydown={(e) => e.key === 'Escape' && picked.size > 0 && picked.clear()} />

<div class="tree" bind:this={treeEl} use:arrowList={{ selector: '.row > button.entry, .row > button.folder', current: '.row.active', select: selectOnly, back: closeParent }}>
  <div class="row" class:active={heading === 'entities'} data-heading="entities">
    <button class="folder" style:padding-left="20px" onclick={() => head('entities')} aria-expanded={isOpen('entities')}>
      <span class="what"><span class="t">Entitäten</span></span>
    </button>
    <button class="num" tabindex="-1" aria-hidden="true" onclick={() => head('entities')}>{entitiesCount}</button>
  </div>
  {#if isOpen('entities')}
    {#each ENTITY_ROWS as row (row)}
      {#if row === 'places'}
        {#if !needle || placesNode.count > 0}{@render folder(placesNode, 1)}{/if}
      {:else}
        {@render section(row)}
      {/if}
    {/each}
  {/if}
  {@render section('content')}
  {@render section('object')}
  {#if accounts.length > 0}
    <div class="row" class:active={heading === ACCOUNTS} data-heading={ACCOUNTS}>
      <button class="folder" style:padding-left="20px" onclick={() => head(ACCOUNTS)} aria-expanded={isOpen(ACCOUNTS)}>
        <span class="what"><span class="t">Konten</span></span>
      </button>
      <button class="num" tabindex="-1" aria-hidden="true" onclick={() => head(ACCOUNTS)}>{accounts.length}</button>
    </div>
    {#if isOpen(ACCOUNTS)}{#each accounts as e (idOf(e))}{@render entry(e, 1)}{/each}{/if}
  {/if}
  {#if brokenEntries.length > 0}
    <div class="row" class:active={heading === 'broken'} data-heading="broken">
      <button class="folder" style:padding-left="20px" onclick={() => head('broken')} aria-expanded={isOpen('broken')}>
        <span class="what"><span class="t broken">Defekt</span></span>
      </button>
      <button class="num" tabindex="-1" aria-hidden="true" onclick={() => head('broken')}>{brokenEntries.length}</button>
    </div>
    {#if isOpen('broken')}{#each brokenEntries as e (e.path)}{@render entry(e, 1)}{/each}{/if}
  {/if}
  {#if needle && entitiesCount === 0 && totalOf('object') === 0 && totalOf('content') === 0 && accounts.length === 0}<p class="muted pad">Nichts gefunden.</p>{/if}
</div>

<style>
  /* In the space left of the names (the indentation), so that the names of folders and entries stand in one line. */
  /* While an entry is moved, no row looks hovered (the rows that are targets are marked instead). */
  :global(html.tree-moving) .row { background: none !important; }
  /* The mark between two rows reaches out of its row: no clipping while something is dragged. */
  :global(html.tree-moving) .row { content-visibility: visible; }
  :global(html.tree-moving) .row.active, :global(html.tree-moving) .row.picked, :global(html.tree-moving) .row:global(.drop) { background: var(--accent-wash) !important; }
  :global(html.tree-moving) .row:hover > .plus { opacity: 0; }
  .tree { padding: 4px 6px 12px; overflow: auto; flex: 1; min-height: 0; }
  .row { display: flex; align-items: center; border-radius: 6px; }
  /* A row that opens and closes has a small arrow in the 12px before its name (all rows have 20px before their name, so the arrow keeps a distance of 8px to the edge of the row). */
  .row > button[aria-expanded]::before { content: ''; flex: none; box-sizing: border-box; width: 5px; height: 5px; margin: 0 -1px 0 -12px; border-right: 1.5px solid color-mix(in srgb, var(--muted) 65%, transparent); border-bottom: 1.5px solid color-mix(in srgb, var(--muted) 65%, transparent); transform: translateY(-1px) rotate(-45deg); align-self: center; }
  .row > button[aria-expanded='true']::before { transform: translateY(-2px) rotate(45deg); }
  .row.made { background: rgba(236, 214, 70, 0.16); }
  .row.active, .row.picked { background: var(--accent-wash); color: var(--accent); }
  /* The cursor keys on a folder row: it looks selected like an entry, and the entry that is open gives way to it. The row shows the focus, not a ring. */
  .row > button.entry:focus-visible, .row > button.folder:focus-visible { outline: none; }
  .row:has(> button.folder:focus-visible) { background: var(--accent-wash); color: var(--accent); }
  .row:has(> button.folder:focus-visible) > .num { color: inherit; }
  .tree:has(button.folder:focus-visible) .row.active:not(:has(> button.folder:focus-visible)) { background: none; color: inherit; }
  .tree:has(button.folder:focus-visible) .row.active:not(:has(> button.folder:focus-visible)) > .num { color: var(--muted); }
  .row:global(.drop) { background: var(--accent-wash); outline: 2px solid var(--accent); outline-offset: -2px; }
  /* Dropped beside a place: a line with a small circle at its start, at the edge of the row (as in a list in the Finder). */
  /* Rows outside the window are not styled or laid out (the list has hundreds of them). */
  .row { position: relative; content-visibility: auto; contain-intrinsic-size: auto 28px; }
  .row:global(.beside-top)::after, .row:global(.beside-bottom)::after { content: ''; position: absolute; left: var(--indent); right: 0; height: 2px; background: var(--accent); pointer-events: none; }
  .row:global(.beside-top)::before, .row:global(.beside-bottom)::before { content: ''; position: absolute; left: calc(var(--indent) - 5px); box-sizing: border-box; width: 10px; height: 10px; border: 2px solid var(--accent); border-radius: 50%; background: var(--paper); pointer-events: none; z-index: 1; }
  .row:global(.beside-top)::after { top: 0; }
  .row:global(.beside-top)::before { top: -4px; }
  .row:global(.beside-bottom)::after { bottom: 0; }
  .row:global(.beside-bottom)::before { bottom: -4px; }
  .row.dragging { opacity: 0.45; }
  .row > button { display: flex; gap: 8px; align-items: center; flex: 1; min-width: 0; text-align: left; border: 0; background: none; border-radius: 6px; padding: 3px 6px; }
  .folder { min-height: 26px; }
  .row > .num { flex: none; min-width: 2.5em; justify-content: flex-end; color: var(--muted); font-size: 0.8rem; padding: 3px 6px 3px 0; }
  .row.active > .num { color: inherit; }
  /* The plus shows when the mouse is over the row (or the keyboard is on it). */
  .row > .plus { flex: none; width: 24px; height: 24px; padding: 0; justify-content: center; border-radius: 6px; color: var(--accent); opacity: 0; line-height: 1; font-size: 1.0667rem; }
  :global(html:not(.keys)) .row:hover > .plus, .row > .plus:focus-visible { opacity: 1; }
  .what { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .line { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .pill { flex: none; margin-left: auto; font-size: 0.75rem; line-height: 1.4; padding: 0 8px; border-radius: 999px; background: var(--wash); color: var(--muted); }
  .pill.type { background: var(--accent-wash); color: var(--accent); }
  .pill + .pill { margin-left: 0; }
  .t.broken { color: var(--bad); }
  .t.planned { color: var(--muted); font-style: italic; }
  .clock { flex: none; color: var(--muted); position: relative; top: 0.5px; }
  .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .h { font-size: 0.8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pad { padding: 10px; }
</style>
