<script lang="ts">
  import IncomingRelations from './IncomingRelations.svelte'
  import LabelReview from './LabelReview.svelte'
  import { imagePathsOf } from './labeling.js'
  import { isChecked } from './labeling.svelte.js'
  import { fieldChanges } from './diff.js'
  import { untrack } from 'svelte'
  import { MODEL, TEXT_ROLES, berlinLocal, leadsTo, functionText, nameLabel, namesIn, rolesOf, periodText, sourcesIn, statementsIn, transcriptOf, valuesIn, type ValuesSpec, relationLabel, type EntryType, type FunctionRef } from '@editor/core'
  import { asSeen, isSomebody, fieldLabel, foundParts, freeTextsIn, incomingRelations, isPhotoAlbum, onlyRelates, idOf, isFolder, newLinkVersion, renewedLinks, setValue, nextDates, programmeOf, occurrenceText, parentIdOf, refsIn, shownTitle, sortedTags, sourceText, dayOfWhen, timeOfWhen, titleOf, typeOf, whenText, type Entry, type NewContext, type ParentMove } from './logic.js'
  import { ruleText } from './ruletext.js'
  import { renderMarkdown } from './markdown.js'
  import Linked from './Linked.svelte'
  import TranscriptText from './TranscriptText.svelte'
  import { bucketPreview } from './viewer.js'
  import { look as showPictures, tilesOf } from './pictures.svelte.js'
  import Chat from './Chat.svelte'
  import Splitter from './Splitter.svelte'
  import LogPane from './LogPane.svelte'
  import ProblemsPane from './ProblemsPane.svelte'
  import EntryForm from './EntryForm.svelte'
  import UploadLinks from './UploadLinks.svelte'
  import NewForm from './NewForm.svelte'
  import LeaveDialog from './LeaveDialog.svelte'
  import ConfirmDialog from './ConfirmDialog.svelte'
  import SubmissionDetail from './SubmissionDetail.svelte'
  import StagedPane from './StagedPane.svelte'
  import SubmissionsPane from './SubmissionsPane.svelte'
  import Tree from './Tree.svelte'
  import { formatRoute, parseRoute, sameStep, type Route } from './route.js'
  import type { Workspace } from './workspace.svelte.js'

  /** A new link for an album, put into the version at once (the old one stops working when the version is accepted). */
  async function renewUploadLink(entry: Entry) {
    const links = Array.isArray(entry.data?.upload_links) ? entry.data.upload_links : []
    ws.edit(setValue(entry, 'upload_links', 'uploadlinks', renewedLinks(links, newLinkVersion(), berlinToday, ws.user?.login)))
    await ws.finish(undefined, { wait: false })
  }

  // The day in Berlin, as the Worker counts it: an upload link does not work after its last day.
  const berlinToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())

  let { ws }: { ws: Workspace } = $props()

  const types = Object.keys(MODEL.types) as EntryType[]
  let filter = $state('')
  // The search also looks into what is written on the pictures: those texts are read when it is used.
  $effect(() => {
    if (filter.trim().length > 2 && !filter.trim().startsWith('#')) void ws.readWritten()
  })
  /** A submission is open: its details are shown in the middle instead of an entry. */
  const reviewing = $derived(ws.review.detailOpen && ws.review.selected !== undefined)
  /** Where a new entry is being made (the "+" at a folder): the form for it is shown instead of an entry. */
  let creating = $state<NewContext>()
  /** The entry that is open in the form (else it is shown to read); its path follows when the entry is renamed. */
  let editingPath = $state<string>()
  /** The entry whose YAML is shown (to read) instead of its fields. */
  let yamlPath = $state<string>()
  // What fails is in the log too.
  $effect(() => {
    if (ws.error) untrack(() => ws.journal.warn('Editor', ws.error!))
  })
  // The open entry that is known from the index only (it was replaced meanwhile, e.g. by a refresh) is read again; once for each version.
  let readFor = ''
  $effect(() => {
    const path = ws.selectedPath
    const entry = path ? ws.entries.find((e) => e.path === path) : undefined
    if (!path || !entry?.unloaded) return
    const key = `${path}:${entry.sha}`
    if (key === readFor) return
    readFor = key
    untrack(() => void ws.ensure([path], true))
  })
  // What the helper made is marked until the person has opened it.
  $effect(() => {
    if (ws.selectedPath) ws.assistant.seen(ws.selectedPath)
  })
  $effect(() => {
    // Worked out here and only written: reading ws.formOpen back would make this effect depend on what it writes (and its clean-up resets it).
    const open = !!creating || (!!selected && (!!model || !selected.data) && editingPath === selected.path && ws.editable)
    ws.formOpen = open
    ws.formPath = open ? selected?.path : undefined
    return () => {
      ws.formOpen = false
      ws.formPath = undefined
    }
  })
  /** The form stays as it is while its entry is renamed (and keeps the focus where it is going), and starts afresh for another entry. */
  let editingKey = $state(0)
  /** The entry in the form that has something typed and is not saved (a new one, or a changed one): leaving it asks first. */
  let leaving = $state<() => void>()
  const unsaved = $derived(ws.selected && editingPath === ws.selected.path && ws.editable && ws.dirty.some((e) => e.path === ws.selected!.path) && !ws.isUntouched(ws.selected.path) ? ws.selected : undefined)
  const leave = (next: () => void) => (unsaved ? void (leaving = next) : next())

  const show = (path: string | undefined) => {
    // Another entry is shown to read: the form of the one before is closed (it is not there again when it is opened later).
    editingPath = undefined
    creating = undefined
    yamlPath = undefined
    ws.review.detailOpen = false
    ws.select(path)
  }
  /** The right column while corrections are open: the corrections, or the versions (the list of the submissions). */
  let sideTab = $state<'corrections' | 'versions' | 'files' | 'problems'>('versions')
  const problemCount = $derived(ws.duplicateGroups.length + ws.accountMatches.length + ws.danglingRefs.length)
  /** The own words of the team, only to look at: they are no problems, so they are not counted. */
  const free = $derived(freeTextsIn(ws.entries))
  const toClear = $derived(problemCount > 0 || free.labels.length > 0 || free.types.length > 0)
  $effect(() => {
    if (!toClear) untrack(() => sideTab === 'problems' && (sideTab = 'versions'))
  })
  $effect(() => {
    if (ws.labeling.open) untrack(() => (sideTab = 'corrections'))
    else untrack(() => sideTab === 'corrections' && (sideTab = 'versions'))
  })
  // Files that are put in are shown at once.
  $effect(() => {
    if (ws.dropped > 0) untrack(() => (sideTab = 'files'))
  })
  // The files in the chat are the ones picked in the pane: they leave the chat when the pane is closed.
  $effect(() => {
    if (sideTab !== 'files') untrack(() => (ws.picked = []))
  })
  const pick = (path: string | undefined) => {
    if (path !== ws.selectedPath) leave(() => show(path))
  }
  /** The detail page of an entry (not its form), e.g. from the changes of a submission. */
  const look = (path: string) =>
    leave(() => {
      show(path)
      editingPath = undefined
    })
  const edit = (path: string) => {
    if (path === ws.selectedPath && editingPath === path) return
    leave(() => {
      show(path)
      editingPath = path
      editingKey++
    })
  }

  /**
   * The "+" at a folder: the entry is made at once, with a name to be replaced, and opens in the same form as any entry (the person
   * types the name there; "Verwerfen" takes it back). A new entry without a type still asks first.
   */
  /** Entries were dragged onto a place or a folder: they are there at once, saved together in the background; the reason it did not work is shown. */
  async function moveEntries(moves: { path: string; move: ParentMove }[]) {
    ws.review.detailOpen = false
    creating = undefined
    editingPath = undefined
    const error = await ws.moveMany(moves)
    if (error) ws.error = error
  }

  /** Staged files were dropped on an object: it has them, and is shown. */
  function attachFiles(path: string, ids: number[]) {
    const { taken, problems } = ws.attachStaged(path, ids)
    if (problems.length > 0) ws.error = problems.join(' ')
    if (taken.length > 0) pick(path)
  }

  function create(context: NewContext) {
    leave(() => make(context))
  }

  function make(context: NewContext) {
    ws.review.detailOpen = false
    if (!ws.editable) return void (creating = undefined)
    const type = context.type
    if (type === undefined) return void (creating = context)
    try {
      ws.create(type, 'Neu', { parent: context.parent, kind: context.kind, of: context.of, placeholder: true })
      creating = undefined
      editingPath = ws.selectedPath
      editingKey++
    } catch (error) {
      ws.error = (error as Error).message
    }
  }

  // The address: where the person is shows in it (every step is one in the history of the browser), and an address (typed, passed on,
  // back and forward) brings the person there. What the address says is the same for everybody.
  const current = $derived<Route>({
    submission: ws.branch === undefined ? undefined : ws.active?.number || undefined,
    ...(creating
      ? { view: 'new' as const, context: creating }
      : reviewing || (ws.branch !== undefined && !ws.selectedPath)
        ? { view: 'details' as const, focus: ws.review.focus }
        : ws.selectedPath
          ? { view: editingPath === ws.selectedPath && ws.editable ? ('edit' as const) : yamlPath === ws.selectedPath ? ('yaml' as const) : ('entry' as const), path: ws.selectedPath }
          : { view: 'none' as const }),
  })
  /** The first place is settled (the address that was opened with); until then the address is left as it is. */
  let ready = $state(false)
  /** An address is being applied (it may take a while to switch): what is passing through is not written to the address. */
  let applying = $state(false)
  let last: Route | undefined
  // Where the person is in the history of the browser (each step carries its number), and how far forward it goes: for the arrows.
  const startAt = (history.state as { i?: number } | null)?.i ?? 0
  let pos = $state(startAt)
  let top = $state(startAt)
  const stamp = (mode: 'push' | 'replace', hash: string) =>
    untrack(() => {
      if (mode === 'push') {
        pos += 1
        top = pos
        history.pushState({ i: pos }, '', hash)
      } else history.replaceState({ i: pos }, '', hash)
    })

  /** The middle as a route says it (the submission is the right one already). */
  function middle(route: Route, byLink = false) {
    const wrong = (message: string) => {
      if (byLink) ws.error = message
      creating = undefined
      editingPath = undefined
    }
    if (route.view === 'new' && route.context) {
      editingPath = undefined
      make(route.context)
    } else if ((route.view === 'entry' || route.view === 'edit' || route.view === 'yaml') && route.path) {
      if (ws.entries.length > 0 && !ws.entries.some((e) => e.path === route.path)) return wrong('Unter dieser Adresse gibt es keinen Eintrag.')
      if (route.view === 'edit' && !ws.editable) route = { ...route, view: 'entry' }
      creating = undefined
      editingPath = undefined
      show(route.path)
      if (route.view === 'edit') {
        editingPath = route.path
        editingKey++
      } else if (route.view === 'yaml') yamlPath = route.path
    } else if (route.view === 'details' && ws.branch !== undefined) {
      creating = undefined
      editingPath = undefined
      // An address never opens the details (diffs): only the button "Diffs" does.
      ws.review.focus = route.focus
    } else {
      creating = undefined
      editingPath = undefined
      show(undefined)
    }
  }

  async function apply(route: Route) {
    applying = true
    try {
      const have = ws.branch === undefined ? undefined : ws.active?.number
      if (route.submission !== have) {
        const target = route.submission === undefined ? undefined : ws.submissions.find((c) => c.number === route.submission && (c.state === 'draft' || c.state === 'submitted'))
        if (route.submission !== undefined && !target) {
          ws.error = `Die Fassung #${route.submission} gibt es nicht oder sie ist abgeschlossen.`
          route = { view: 'none' }
        }
        // What is not saved asks first (and the address goes back to where the person is).
        if (!(await (target ? ws.work(target) : ws.switchTo(undefined)))) return
      }
      leave(() => middle(route))
    } finally {
      applying = false
      stamp('replace', formatRoute(current))
    }
  }

  // Back and forward.
  $effect(() => {
    const onPop = () => {
      pos = (history.state as { i?: number } | null)?.i ?? 0
      top = Math.max(top, pos)
      const route = parseRoute(location.hash)
      if (route && ws.started) void apply(route)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  })

  // The address the page was opened with: what the start could not do by itself (the form of an entry, the form for a new one) is done here.
  $effect(() => {
    if (!ws.started || ready) return
    untrack(() => {
      const route = ws.route
      ws.route = undefined
      if (route && (route.view === 'edit' || route.view === 'new' || route.path)) middle(route, ws.routeByLink)
      ready = true
    })
  })

  // Every step of the person is one in the history; what the app does by itself (the first address, a draft getting its number, a rename) replaces the entry.
  $effect(() => {
    const route = current
    if (!ready || applying) return
    const hash = formatRoute(route)
    if (hash !== location.hash && !(hash === '#/' && (location.hash === '' || location.hash === '#'))) {
      stamp(last === undefined || sameStep(last, route) ? 'replace' : 'push', hash)
    } else if (hash === '#/' && location.hash === '') stamp('replace', hash)
    last = route
    try {
      sessionStorage.setItem('editor:address', hash)
    } catch {
      // not kept
    }
  })

  // The sizes of the panes, which the borders between them change; kept for this browser (the storage may be missing or full).
  const LAYOUT = 'editor.layout'
  const SIDE_MIN = 240
  const CENTER_MIN = 384
  const CHAT_MIN = 160
  const stored = (() => {
    try {
      return JSON.parse(localStorage.getItem(LAYOUT) ?? '{}') as Record<string, unknown>
    } catch {
      return {}
    }
  })()
  const size = (value: unknown, fallback: number) => (typeof value === 'number' && value > 0 ? value : fallback)
  let left = $state(size(stored.left, 352))
  let right = $state(size(stored.right, 448))
  let chatHeight = $state(size(stored.chat, 260))
  let chatOpen = $state(stored.chat_open !== false)
  // The log at the right: open (a column) or closed; only the person opens and closes it.
  let logOpen = $state(stored.log_open === true)
  const LOG_W = 280
  // The tab of the log in the row of tabs shows whether something is wrong.
  const worstLog = $derived(ws.journal.entries.some((e) => e.level === 'critical') ? 'critical' : ws.journal.entries.some((e) => e.level === 'warn') ? 'warn' : undefined)
  const logW = $derived(logOpen ? LOG_W + 8 : 0)
  // The block of changes in an entry: open or closed for all entries alike; a click on a change in the list opens it.
  let changesOpen = $state(stored.changes_open !== false)
  $effect(() => {
    if (ws.review.diffNow > 0) changesOpen = true
  })
  let width = $state(window.innerWidth)
  let height = $state(window.innerHeight)
  // The middle keeps at least what a form needs; the panes at the sides keep at least what a list needs.
  const leftMax = $derived(width - 56 - right - logW - CENTER_MIN)
  const rightMax = $derived(width - 56 - left - logW - CENTER_MIN)
  const chatMax = $derived(height * 0.7)
  $effect(() => {
    try {
      localStorage.setItem(LAYOUT, JSON.stringify({ left, right, chat: chatHeight, chat_open: chatOpen, changes_open: changesOpen, log_open: logOpen }))
    } catch {
      // not kept; the sizes stay as they are for now
    }
  })

  // Opens the form of an entry on request (`ws.openForm`).
  $effect(() => {
    const path = ws.openForm
    if (!path) return
    untrack(() => {
      ws.openForm = undefined
      if (ws.entries.some((e) => e.path === path) && (editingPath !== path || creating)) edit(path)
    })
  })

  // The entries as the browser sees them: parsed once, with what points at each of them.
  const index = $derived.by(() => {
    const byId = new Map<string, Entry>()
    const back = new Map<string, Entry[]>()
    for (const e of ws.entries) byId.set(idOf(e), e)
    for (const e of ws.entries) for (const id of refsIn(e)) back.set(id, [...(back.get(id) ?? []), e])
    return { byId, back }
  })

  /** A second line for the list: what tells entries of one type apart. */
  function hint(e: Entry): string {
    const d = e.data ?? {}
    const type = typeOf(e)
    if (type === 'place') return typeof d.address === 'string' ? d.address : ''
    return ''
  }

  /** What the list shows to the right of the title: the type of an object (colored). */
  function pills(e: Entry): { text: string; type?: boolean }[] {
    const d = e.data ?? {}
    const type = typeOf(e)
    if (type === 'object') {
      const label = MODEL.types.object.subtypes[d.subtype as keyof typeof MODEL.types.object.subtypes] ?? MODEL.types.object.kinds[d.kind as keyof typeof MODEL.types.object.kinds]?.label
      return label ? [{ text: String(label), type: true }] : []
    }
    return []
  }

  let searchInput: HTMLInputElement | undefined = $state()
  const selected = $derived(ws.selected)
  /** The pictures that "Hübschen" works on: the picture that is open, or the pictures of the folder that is open and of the folders below it, as far as it has not named them yet (those are corrected in the chat). */
  const labelPaths = $derived.by(() => {
    if (!selected) return []
    const named = (path: string) => isChecked(ws.entries.find((e) => e.path === path))
    return imagePathsOf(selected, ws.entries).filter((path) => !named(path))
  })
  /** The name of the entry an id leads to (the changes are told by names). */
  const dataOfId = (id: string) => index.byId.get(id)?.data
  const nameOfId = (id: string) => {
    const found = ws.entries.find((e) => idOf(e) === id)
    return found ? titleOf(found) : undefined
  }
  /** What the open Fassung changed in the open entry, field by field (before and after); none for a new entry or one it left alone. */
  const changedHere = $derived.by(() => {
    const item = selected && ws.active && ws.review.selected === ws.active.number ? ws.review.detail?.items.find((i) => i.path === selected.path) : undefined
    return item?.before !== undefined && item.kind === 'modified' ? fieldChanges(item.before, selected!.text, nameOfId, dataOfId) : []
  })
  /** The open entry was made in the open Fassung (it has nothing to compare with). */
  /** A content that is published later than now: the news feed does not show it yet. */
  const scheduled = $derived.by(() => {
    const at = selected?.data?.published_at
    return typeof at === 'string' && new Date(at).getTime() > Date.now()
  })
  const addedHere = $derived(Boolean(selected && ws.active && ws.review.selected === ws.active.number && ws.review.detail?.items.find((i) => i.path === selected.path)?.kind === 'added'))
  const type = $derived(selected ? typeOf(selected) : undefined)
  const model = $derived(type ? MODEL.types[type] : undefined)
  // The label of the kind of the selected entry (Straße, Gebäude): it is told in the header, not as a row.
  const kindLabelOf = $derived(
    selected?.data?.kind === 'other' && typeof selected.data.label === 'string' ? selected.data.label : selected && model ? (model.fields as unknown as Record<string, { options?: Record<string, string> }>).kind?.options?.[String(selected.data?.kind)] : undefined,
  )
  /** What refers to the open entry; an account only if it belongs to the person (it also names those it does not belong to). */
  const links = $derived(((selected && index.back.get(idOf(selected))) || []).filter((e) => typeOf(e) !== 'account' || e.data?.person === idOf(selected!)))
  /** The relations of the open entry, as they are written at it (what is shown below the fields, as a list). */
  const relations = $derived(
    Object.entries(model?.fields ?? {}).flatMap(([name, field]) => {
      const value = selected?.data?.[name]
      return field.kind === 'relations' && Array.isArray(value) ? value.filter((r): r is Record<string, any> => !!r && typeof r === 'object') : []
    }),
  )
  /** What other entries say of the open one, as it reads here. */
  const seen = $derived(selected && model && 'relations' in model.fields ? incomingRelations(selected, ws.entries) : [])
  /** Whether the names say more than the heading: several, or one with a kind, a period, a source. */
  const namesSay = (data: Record<string, unknown> | undefined): boolean => {
    const names = namesIn(data)
    return names.length > 1 || names.some((n) => n.kind || n.period || n.sources?.length || n.note)
  }
  /** The source with this key of the open entry, as people read it. */
  const sourceName = (key: string): string => {
    const source = sourcesIn(selected?.data)[key]
    return source ? sourceText(source, nameOfId) : ''
  }
  /** The programme of an event: the dates of its parts. They are listed here and not with the entries that point to it. */
  const programme = $derived(selected && typeOf(selected) === 'event' ? programmeOf(selected, ws.entries) : [])
  const parts = $derived(new Set(programme.map((p) => p.part)))
  /** Where the entry lies ("In") comes first among the fields. */
  const rank = (name: string) => (name === 'parent' ? 0 : 1)
  const incoming = $derived(types.map((t) => ({ type: t, entries: links.filter((e) => typeOf(e) === t && !parts.has(e) && !(seen.length > 0 && onlyRelates(e, idOf(selected!)))) })).filter((g) => g.entries.length > 0))

  const roleLabel = (role: string) => MODEL.textRoles[role as keyof typeof MODEL.textRoles]?.label ?? role
  const fmtBytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`)
  const open = (id: string) => {
    const target = index.byId.get(id)
    if (target) ws.select(target.path)
  }
  let role = $state<string>()
  // The pictures of a content are objects: their files are known from the objects themselves, which are read when the content is shown.
  $effect(() => {
    const ids = selected && typeOf(selected) === 'content' && Array.isArray(selected.data?.objects) ? (selected.data!.objects as unknown[]).filter((o): o is string => typeof o === 'string') : []
    if (ids.length > 0) void ws.ensure(ws.entries.filter((e) => ids.includes(idOf(e))).map((e) => e.path))
  })
  const pictureAddress = (id: string): string | undefined => {
    const file = (ws.entries.find((e) => idOf(e) === id)?.data?.files as { path?: string }[] | undefined)?.[0]
    const base = ws.user?.files
    return file?.path && base ? `${base.replace(/\/$/, '')}/${file.path}` : undefined
  }
  /** A click on a picture in a text opens it in the lightbox (the pictures of the text, in the order they appear). */
  function lookAtText(event: MouseEvent) {
    const img = event.target
    const base = ws.user?.files
    if (!(img instanceof HTMLImageElement) || !base || !selected) return
    const text = String((selected.data?.text as Record<string, string> | undefined)?.[activeRole ?? ''] ?? '')
    const ids = [...text.matchAll(/object:([0-9a-z]{26})/g)].map((m) => m[1])
    const tiles = ids.flatMap((id) => tilesOf(ws.entries.find((e) => idOf(e) === id), base).slice(0, 1))
    const at = tiles.findIndex((t) => img.src.endsWith(`/${String(t.entry.path)}`))
    if (at >= 0) showPictures(tiles, at, base)
  }
  const roles = $derived(selected?.data?.text && typeof selected.data.text === 'object' ? Object.keys(selected.data.text as object) : [])
  const activeRole = $derived(role && roles.includes(role) ? role : roles[0])
</script>

<svelte:window bind:innerWidth={width} bind:innerHeight={height} />

<div class="panes" style:--left="{Math.max(SIDE_MIN, Math.min(left, leftMax))}px" style:--right="{Math.max(SIDE_MIN, Math.min(right, rightMax))}px">
  <aside>
    <div class="tools">
      <div class="history">
        <button type="button" title="Zurück" aria-label="Zurück" disabled={pos <= 0} onclick={() => history.back()}>‹</button>
        <button type="button" title="Vor" aria-label="Vor" disabled={pos >= top} onclick={() => history.forward()}>›</button>
      </div>
      <div class="search">
        <input type="text" placeholder="{ws.entries.length} Einträge durchsuchen ..." bind:value={filter} bind:this={searchInput} onkeydown={(e) => e.key === 'Escape' && filter && (filter = '')} />
        {#if filter}<button class="clear" type="button" title="Leeren" aria-label="Suche leeren" onclick={() => { filter = ''; searchInput?.focus() }}>×</button>{/if}
      </div>
    </div>
    <!-- A version that is not known yet is on its way: grey rows in the shape of the tree stand in for it. -->
    {#if ws.loading && ws.entries.length === 0}
      <div class="tree-wait" role="status" aria-label="Lädt">{#each [62, 48, 55, 70, 40, 58, 66, 44, 52] as width, i (i)}<span class="skeleton" style:width="{width}%" style:margin-left={i % 3 ? '18px' : '0'}></span>{/each}</div>
    {:else}
    <!-- The new entry that is being made is not in the tree yet: until "Speichern" it only has its form. -->
    <Tree entries={ws.entries.filter((e) => !(ws.isNew(e.path) && e.path === ws.selectedPath && !ws.wasMadeHere(e.path)))} selected={ws.selectedPath} {filter} written={ws.written} {hint} {pills} repeating={(e) => typeOf(e) === 'event' && e.data?.recurring === true} made={(e) => !!ws.assistant.made[e.path]} canMove={ws.editable} onselect={pick} onclose={() => pick(undefined)} oncreate={create} onmove={moveEntries} onfiles={attachFiles} onpicked={(paths) => (ws.marked = paths)} />
    {/if}
  </aside>

  <Splitter direction="vertical" value={left} min={SIDE_MIN} max={leftMax} label="Breite der Liste ändern" onchange={(v) => (left = v)} />

  <section class="detail">
    {#if reviewing}
      <SubmissionDetail {ws} onopen={look} />
    {:else if creating}
      {#key creating}<NewForm {ws} context={creating} oncancel={() => (creating = undefined)} ondone={(path) => { creating = undefined; editingPath = path; editingKey++ }} />{/key}
    {:else if selected && (model || !selected.data) && editingPath === selected.path && ws.editable}
      {#key editingKey}<EntryForm {ws} ondone={() => (editingPath = undefined)} />{/key}
    {:else if selected && model}
      <article class:working={ws.opening || ws.changing}>
        <header>
          <div class="head-side">
          <div class="actions">
            <button class:on={yamlPath === selected.path} onclick={() => (yamlPath = yamlPath === selected.path ? undefined : selected.path)}>YAML</button>
            {#if ws.editable && ws.labeling.available && labelPaths.length > 0}<button onclick={() => void ws.labeling.run(labelPaths)} disabled={ws.labeling.running}>Hübschen</button>{/if}
            {#if ws.editable && typeOf(selected) === 'event' && ws.newsChangesOf(selected).length > 0}<button onclick={() => void ws.makeNews(selected.path)}>Neuigkeit</button>{/if}
            {#if ws.editable && ws.duplicatesOf(selected).length > 0}<button onclick={() => void ws.mergeInto(selected.path, ws.duplicatesOf(selected).map((e) => e.path))} disabled={ws.changing} aria-busy={ws.changing}>Zusammenführen</button>{/if}
            {#if changedHere.length > 0}<button class:on={changesOpen} aria-pressed={changesOpen} onclick={() => (changesOpen = !changesOpen)}>Diff</button>{/if}
            {#if ws.editable}<button class="primary" onclick={() => edit(selected.path)}>Bearbeiten</button>{/if}
          </div>
          </div>
          <div>
                        <div class="muted small">{model.label}{#if kindLabelOf && kindLabelOf !== model.label}{' · '}{kindLabelOf}{/if}{#if selected.data?.subtype}{' · '}{model.subtypes[selected.data.subtype as keyof typeof model.subtypes] ?? selected.data.subtype}{/if}</div>
            <h1>{titleOf(selected)}{#if addedHere}<span class="new">Neu</span>{/if}{#if scheduled}<span class="new planned" title="Erscheint erst dann im Newsfeed">Geplant</span>{/if}{#if selected.data?.recurring === true}<span class="recurring" title="Wiederkehrend" role="img" aria-label="Wiederkehrend">↻</span>{/if}</h1>
            <div class="muted mono small">{selected.path}</div>
          </div>
        </header>

        {#if yamlPath === selected.path}
          <pre class="yaml mono">{selected.text}</pre>
        {:else}
        {#if changedHere.length > 0 && changesOpen}
          <section class="changed">
            <h2>In dieser Fassung geändert</h2>
            {#each changedHere as field (field.field)}
              <div class="cf">
                <div class="cl">{field.label}</div>
                {#if field.list}
                  {#each field.list as line}<div class="cr {line.kind}">{line.text}</div>{/each}
                {:else if field.parts}
                  <div class="cr">{#each field.parts as part}{#if part.kind === 'same'}{part.text}{:else}<span class={part.kind}>{part.text}</span>{/if}{/each}</div>
                {:else}
                  {#if field.before !== undefined}<div class="cr del">{field.before}</div>{/if}
                  {#if field.after !== undefined}<div class="cr add">{field.after}</div>{/if}
                {/if}
              </div>
            {/each}
          </section>
        {/if}
        <dl>
          {#each Object.entries(model.fields).sort(([a], [b]) => rank(a) - rank(b)) as [name, field]}
            {@const value = selected.data?.[name]}
            {#if (field as { hidden?: boolean }).hidden}
              <!-- shown with the references it belongs to -->
            {:else if name === 'upload_links'}
              <!-- shown in the row of the upload link -->
            {:else if name === 'upload'}
              <!-- The links of the album take the place of the flag. -->
              {#if isPhotoAlbum(selected.data) && (value === true || (Array.isArray(selected.data?.upload_links) && selected.data.upload_links.length > 0))}
                <dt>{field.label}</dt>
                <dd><UploadLinks id={idOf(selected)} links={Array.isArray(selected.data?.upload_links) ? selected.data.upload_links : []} working={value === true && !(typeof selected.data?.upload_until === 'string' && selected.data.upload_until < berlinToday)} load={(id, version) => ws.albumLink(id, version, titleOf(selected))} renew={ws.editable ? () => renewUploadLink(selected) : undefined} /></dd>
              {/if}
            {:else if name === 'faces' || name === 'writing'}
              <!-- Only for the work, in the form. -->
            {:else if field.kind === 'group' && value && typeof value === 'object' && !Array.isArray(value)}
              <!-- A field made of parts: every part is a row of its own, the part's label in front (Von, Ort). -->
              {#each Object.entries((field as { parts?: Record<string, { label: string; kind: string }> }).parts ?? {}) as [part, spec]}
                {@const given = (value as Record<string, unknown>)[part]}
                {#if given !== undefined && given !== '' && !(Array.isArray(given) && given.length === 0)}
                  <dt>{spec.label}</dt>
                  <dd>
                    {#if spec.kind === 'ref'}
                      <span class="refs">
                        {#each [given].flat() as id}
                          {@const target = index.byId.get(String(id))}
                          {#if target}<button class="ref" onclick={() => open(String(id))}>{titleOf(target)}</button>{:else}<span class="ref broken" title="Diesen Eintrag gibt es nicht">{id}</span>{/if}
                        {/each}
                      </span>
                    {:else}
                      <Linked text={String(given)} />
                    {/if}
                  </dd>
                {/if}
              {/each}
            {:else if value !== undefined && field.kind !== 'text' && field.kind !== 'relations' && !(typeOf(selected) === 'place' && name === 'label') && !(name === 'kind' && (field as { options?: unknown }).options) && name !== 'title' && !(name === 'name' && !(field.kind === 'names' && namesSay(selected.data))) && !(name === 'recurring' && value === true)}
              <dt>{fieldLabel(selected.data, name, dataOfId)}</dt>
              <dd>
                {#if field.kind === 'ref' && (Array.isArray(value) || typeof value === 'string')}
                  <span class="refs">
                    {#each [value].flat() as id}
                      {@const target = index.byId.get(id)}
                      {#if target}
                        <button class="ref" onclick={() => open(id)}>{titleOf(target)}</button>
                      {:else}
                        <span class="ref broken" title="Diesen Eintrag gibt es nicht">{id}</span>
                      {/if}
                    {/each}
                  </span>
                {:else if field.kind === 'datetime' && typeof value === 'string'}
                  {berlinLocal(value)?.replace('T', ', ') ?? value}
                {:else if field.kind === 'tags' && Array.isArray(value)}
                  <span class="refs">{#each sortedTags(value.map(String)) as tag}<button class="ref tag" title="Nach diesem Tag suchen" onclick={() => (filter = `#${tag}`)}>{tag}</button>{/each}</span>
                {:else if field.kind === 'links' && Array.isArray(value)}
                  {#each value as l}<div><a href={l.url} title={l.url} target="_blank" rel="noreferrer">{l.label}</a></div>{/each}
                {:else if field.kind === 'values'}
                  {@const spec = field as unknown as ValuesSpec}
                  {@const values = spec.at ? asSeen(valuesIn(selected.data, name), ws.entries) : valuesIn(selected.data, name)}
                  {@const plain = values.every((v) => !v.period && !v.note && !v.sources?.length && foundParts(v).length === 0)}
                  <!-- Entries that say nothing more stand side by side; what has a period, a source or a note has a line of its own. -->
                  <div class={spec.of === 'ref' && plain ? 'refs' : undefined}>
                    {#each values as v}
                      {@const target = spec.of === 'ref' ? index.byId.get(v.value) : undefined}
                      {@const free = !leadsTo(spec, v.value)}
                      {@const about = [periodText(v.period), ...foundParts(v).filter((part) => target || part !== v.uri), v.note, ...(v.sources ?? []).map(sourceName)].filter(Boolean).join(' · ')}
                      <div class={spec.of === 'ref' ? 'rel' : undefined}>
                        {#if target}<button class="ref" onclick={() => open(v.value)}>{titleOf(target)}{#if v.as}, {functionText(v.as, target.data).label}{/if}</button>{:else if spec.of === 'ref' && !free}<span class="ref broken" title="Diesen Eintrag gibt es nicht">{v.value}</span>{:else if spec.of === 'edtf'}{periodText(v.value)}{:else if v.uri}<a href={v.uri} title={v.uri} target="_blank" rel="noreferrer">{v.label}</a>{:else if spec.at}<span class="who" class:muted={v.value === 'unknown'}>{v.label ?? 'Unbekannt'}</span>{:else}<Linked text={v.label ?? spec.options?.[v.value] ?? v.value} />{/if}
                        {#if about}{' '}<span class="muted small"><Linked text={about} /></span>{/if}
                      </div>
                    {/each}
                  </div>
                {:else if field.kind === 'dates' && Array.isArray(value)}
                  {#each value.filter((d) => d && typeof d === 'object') as d}
                    <div class:cancelled={d.cancelled}>{occurrenceText(d)}{#if d.note || d.sources?.length}{' '}<span class="muted small"><Linked text={[d.note, ...(d.sources ?? []).map(sourceName)].filter(Boolean).join(' · ')} /></span>{/if}{#if d.cancelled}{' '}<span class="muted small">ausgefallen</span>{/if}</div>
                  {/each}
                {:else if field.kind === 'rule' && typeof value === 'object' && value}
                  {@const rule = value as { rrule: string; start: string }}
                  {@const sentence = typeof rule.rrule === 'string' ? ruleText(rule.rrule) : undefined}
                  {#if sentence}<div>{sentence}</div>{:else}<div class="mono">{typeof rule.rrule === 'string' ? rule.rrule : ''}</div>{/if}
                  <div class="muted small">ab {whenText(rule.start)}{#if (rule as { days?: number }).days}{' · '}{(rule as { days?: number }).days} Tage{/if}</div>
                  {#each nextDates(rule) as o}<div>{occurrenceText(o)}</div>{/each}
                {:else if field.kind === 'location'}
                  <span>{(value as { lat: number; lon: number }).lat}, {(value as { lat: number; lon: number }).lon}</span>
                {:else if field.kind === 'choice'}
                  {(field as { options?: Record<string, string> }).options?.[String(value)] ?? String(value)}
                {:else if field.kind === 'names' && Array.isArray(value)}
                  {#each value.filter((n) => n && typeof n === 'object') as n}
                    {@const about = [nameLabel(n), periodText(n.period), n.note, ...(n.sources ?? []).map(sourceName)].filter(Boolean).join(' · ')}
                    <div>{n.value}{#if about}{' '}<span class="muted small"><Linked text={about} /></span>{/if}</div>
                  {/each}
                {:else if field.kind === 'statements'}
                  {#each statementsIn(selected.data) as s}
                    {@const about = [periodText(s.period), s.note, ...(s.sources ?? []).map(sourceName)].filter(Boolean).join(' · ')}
                    <div>{s.label}: <Linked text={s.value} />{#if about}{' '}<span class="muted small"><Linked text={about} /></span>{/if}</div>
                  {/each}
                {:else if field.kind === 'sources'}
                  {#each Object.values(sourcesIn(selected.data)) as s}
                    <div>{#if s.entry}{@const target = index.byId.get(s.entry)}{#if target}<button class="ref" onclick={() => open(s.entry!)}>{titleOf(target)}</button>{:else}<span class="ref broken" title="Diesen Eintrag gibt es nicht">{s.entry}</span>{/if}{:else}<Linked text={s.text ?? ''} />{/if}{#if s.note}{' '}<span class="muted small"><Linked text={s.note} /></span>{/if}</div>
                  {/each}
                {:else if field.kind === 'edtf'}
                  {periodText(String(value))}
                {:else if field.kind === 'boolean'}
                  {value ? 'Ja' : 'Nein'}
                {:else if field.kind === 'files' && Array.isArray(value)}
                  {#each value as f}
                    {@const picture = ws.user?.files ? bucketPreview(f, ws.user.files) : undefined}
                    {@const tiles = tilesOf(selected, ws.user?.files)}
                    <div class="file">
                      {#if picture}<button type="button" class="thumb" onclick={() => showPictures(tiles, tiles.findIndex((t) => t.sha256 === f.sha256), ws.user?.files, valuesIn(selected?.data, 'about').filter(isSomebody(ws.entries)))} aria-label="Vergrößern"><img src={picture} alt={String(value.length > 1 ? f.original_name ?? '' : shownTitle(selected))} loading="lazy" /></button>{/if}
                      <span class="mono small path">{f.sha256}</span>
                      <span class="muted small">{f.mime} · {fmtBytes(f.bytes)}{#if f.width}{' · '}{f.width}×{f.height}{/if}{#if f.variants?.length}{' · '}{f.variants.length} Variante{f.variants.length > 1 ? 'n' : ''}{/if}</span>
                      {#if transcriptOf(f)}<TranscriptText transcript={transcriptOf(f)!} />{/if}
                    </div>
                  {/each}
                {:else}
                  <Linked text={String(value)} />
                {/if}
              </dd>
            {/if}
          {/each}
        </dl>
        {#if relations.length > 0 || seen.length > 0}
          <div class="relations">
            <h2>Relationen</h2>
            {#each relations as r}
              {@const target = r.with ? index.byId.get(r.with) : undefined}
              <div class="rel">
                {relationLabel(r, selected?.data)}
                {#if r.with}{#if target}<button class="ref" onclick={() => open(r.with)}>{titleOf(target)}</button>{:else}<span class="ref broken" title="Diesen Eintrag gibt es nicht">{r.with}</span>{/if}{/if}
                {#if r.note} <span class="muted small"><Linked text={r.note} /></span>{/if}
                {#if r.period} <span class="muted small">{periodText(r.period)}</span>{/if}
                {#if r.sources?.length} <span class="muted small"><Linked text={r.sources.map(sourceName).filter(Boolean).join(' · ')} /></span>{/if}
              </div>
            {/each}
            <IncomingRelations {ws} rows={seen} />
          </div>
        {/if}
        {/if}

        {#if roles.length > 0}
          <div class="texts">
            <div class="tabs">
              {#each TEXT_ROLES as r}
                {#if roles.includes(r)}<button class:on={activeRole === r} onclick={() => (role = r)}>{roleLabel(r)}</button>{/if}
              {/each}
              {#each rolesOf(selected?.data?.kind).filter((r) => !roles.includes(r)) as r}<span class="missing" title="Fehlt; wird aus einer anderen Rolle abgeleitet, wenn möglich">{roleLabel(r)}</span>{/each}
            </div>
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div class="body markdown" onclick={lookAtText}>{@html renderMarkdown((selected.data!.text as Record<string, string>)[activeRole!] ?? '', pictureAddress)}</div>
          </div>
        {/if}

        {#if programme.length > 0}
          <div class="incoming">
            <h2>Teile</h2>
            <table class="parts">
              <tbody>
                {#each programme as p, i (`${p.part.path} ${p.start}`)}
                  {@const on = dayOfWhen(p.start)}
                  {@const first = i === 0 || dayOfWhen(programme[i - 1].start) !== on}
                  <tr class:first>
                    <td class="day">{#if first && on}{whenText(on)}{/if}</td>
                    <td class="time">{timeOfWhen(p.start)}{#if timeOfWhen(p.end)}–{timeOfWhen(p.end)}{/if}</td>
                    <td><button class="link" onclick={() => ws.select(p.part.path)}>{titleOf(p.part)}</button></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}

        {#if incoming.length > 0 && !isFolder(selected)}
          <div class="incoming">
            <h2>Verweise hierher</h2>
            {#each incoming as g}
              <h3>{MODEL.types[g.type].label}</h3>
              <div class="refs">
                {#each g.entries as e (e.path)}
                  <button class="ref" onclick={() => ws.select(e.path)}>{titleOf(e)}</button>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      </article>
    {/if}
  </section>

  <Splitter direction="vertical" value={right} min={SIDE_MIN} max={rightMax} invert label="Breite der Änderungen ändern" onchange={(v) => (right = v)} />

  <div class="side">
    <div class="sidetabs" role="tablist">
      {#if ws.labeling.open}<button role="tab" aria-selected={sideTab === 'corrections'} class:on={sideTab === 'corrections'} onclick={() => (sideTab = 'corrections')}>Hübschen <span class="n">{ws.labeling.items.length}</span></button>{/if}
      <button role="tab" aria-selected={sideTab === 'versions'} class:on={sideTab === 'versions'} onclick={() => (sideTab = 'versions')}>Fassungen</button>
      <button role="tab" aria-selected={sideTab === 'files'} class:on={sideTab === 'files'} onclick={() => (sideTab = 'files')}>Dateien{#if ws.listed.length > 0} <span class="n">{ws.listed.length}</span>{/if}</button>
      {#if toClear}<button role="tab" aria-selected={sideTab === 'problems'} class:on={sideTab === 'problems'} onclick={() => (sideTab = 'problems')}>Klären{#if problemCount > 0} <span class="n">{problemCount}</span>{/if}</button>{/if}
      {#if sideTab === 'files'}
        <label class="add" title="Dateien hinzufügen" aria-label="Dateien hinzufügen">
          +
          <input type="file" multiple hidden onchange={(event) => { ws.stage([...(event.currentTarget.files ?? [])]); event.currentTarget.value = '' }} />
        </label>
      {/if}
      {#if !logOpen}<button class="logtab" title="Log öffnen" onclick={() => (logOpen = true)}>Log{#if worstLog}<span class="dot {worstLog}">●</span>{/if}</button>{/if}
    </div>
    {#if ws.labeling.open && sideTab === 'corrections'}
      <LabelReview {ws} onopen={pick} />
    {:else if sideTab === 'files'}
      <StagedPane {ws} />
    {:else if sideTab === 'problems'}
      <ProblemsPane {ws} {free} onopen={look} />
    {:else}
      <SubmissionsPane {ws} onopen={() => (creating = undefined)} onlook={look} />
    {/if}
    {#if chatOpen}
      <Splitter direction="horizontal" value={chatHeight} min={CHAT_MIN} max={chatMax} invert label="Höhe des Chats ändern" onchange={(v) => (chatHeight = v)} />
    {:else}
      <div class="gap"></div>
    {/if}
    <Chat {ws} height={chatHeight} bind:open={chatOpen} />
  </div>

  <div class="logcol" style:width="{logW}px"><LogPane log={ws.journal} bind:open={logOpen} /></div>
</div>

{#if leaving && unsaved}
  <LeaveDialog
    name={titleOf(unsaved)}
    saving={ws.saving}
    onsave={async () => {
      const next = leaving!
      if (await ws.finish(undefined, { wait: false })) {
        leaving = undefined
        next()
      }
    }}
    ondiscard={() => {
      const next = leaving!
      ws.revert()
      leaving = undefined
      next()
    }}
    oncancel={() => (leaving = undefined)}
  />
{/if}

{#if ws.newsOffer}
  <ConfirmDialog title="Neuigkeit anlegen?" text={ws.newsOffer.lines.join('\n')} confirm="Ja, Neuigkeit anlegen" cancel="Nein" abort="Abbrechen" onconfirm={() => ws.newsOffer?.answer(true)} oncancel={() => ws.newsOffer?.answer(false)} onabort={() => ws.newsOffer?.answer('abort')} />
{/if}

{#if ws.switching}
  <LeaveDialog
    name={ws.unsavedWork.map(shownTitle).join(', ')}
    saving={ws.saving}
    onsave={() => void ws.answerSwitch('save')}
    ondiscard={() => void ws.answerSwitch('discard')}
    oncancel={() => void ws.answerSwitch('stay')}
  />
{/if}

<style>
  .cancelled { text-decoration: line-through; opacity: 0.6; }
  .side { display: flex; flex-direction: column; min-height: 0; min-width: 0; container-type: inline-size; }
  .gap { height: 12px; flex: none; }
  /* The tabs of the right column: a grey bar, the open tab is a white pill. */
  .sidetabs { display: flex; align-items: center; gap: 2px; margin: 0 0 8px; padding: 3px; flex: none; border-radius: 999px; background: #f0f0ee; }
  .sidetabs button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 1.8rem; padding: 0 16px; border: 1px solid transparent; border-radius: 999px; background: none; color: #666; font-weight: 600; font-size: 0.82rem; }
  .sidetabs button:hover:not(.on) { color: var(--accent); }
  .sidetabs button.on { background: #fff; border-color: var(--line); color: var(--accent); cursor: default; box-shadow: 0 1px 2px rgb(0 0 0 / 0.06); }
  @container (max-width: 290px) { .sidetabs button { padding: 0 9px; } }
  .sidetabs .logtab { margin-left: auto; }
  .sidetabs .add ~ .logtab { margin-left: 0; }
  .sidetabs .add { margin-left: auto; margin-right: 2px; width: 1.6rem; height: 1.6rem; display: grid; place-items: center; border-radius: 50%; color: var(--accent); font-size: 1.3rem; line-height: 1; cursor: pointer; }
  .sidetabs .add:hover { background: var(--accent-wash); }
  .sidetabs .dot.warn { color: #d98a00; }
  .sidetabs .dot.critical { color: var(--bad); }
  .sidetabs .n { font-size: 0.7rem; min-width: 1.2rem; padding: 0 5px; border-radius: 999px; background: #fdebd7; color: #a85408; line-height: 1.2rem; text-align: center; }
  .logcol { display: flex; flex-direction: column; min-height: 0; }
  .logcol > :global(*) { flex: 1; }
  .panes { flex: 1; display: grid; grid-template-columns: var(--left) 12px minmax(0, 1fr) 12px var(--right) auto; padding: 12px 16px; min-height: 0; }
  aside { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; min-height: 0; }
  .tools { padding: 10px; position: relative; display: flex; align-items: center; gap: 6px; }
  .history { display: flex; gap: 2px; flex: none; }
  .history button { width: 1.7rem; height: 1.9rem; padding: 0; font-size: 1.2rem; line-height: 1; }
  .history button:disabled { opacity: 0.35; }
  .detail { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; overflow: auto; }
  article { padding: 18px 22px 28px; }
  /* The buttons stand in the top right corner and the title flows around them: its first lines end before them, the later ones use the whole width. */
  .head-side { float: right; max-width: 100%; margin: 0 0 8px 16px; }
  .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
  .actions .on { background: var(--accent-wash); border-color: var(--accent); }
  .yaml { margin: 0; padding: 12px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 0.8667rem; background: var(--wash); border-radius: 6px; }
  article > header > div:last-child { overflow-wrap: anywhere; }
  article > header { display: flow-root; margin-bottom: 14px; }
  h1 { margin: 2px 0 4px; font-size: 1.5rem; }
  .planned { background: var(--accent-wash); color: var(--accent); }
  .new { margin-left: 12px; padding: 1px 12px; border-radius: 999px; background: #cfeed7; color: #1d5a2e; font-size: 0.9333rem; font-weight: 500; line-height: 1.5; vertical-align: 0.15em; }
  .recurring { margin-left: 10px; color: var(--muted); font-size: 1.2rem; font-weight: 400; vertical-align: 0.1em; }
  h2 { font-size: 0.8667rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin: 24px 0 6px; }
  h3 { font-size: 0.8667rem; margin: 10px 0 4px; }
  .small { font-size: 0.8rem; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 10px 14px; margin: 0; align-items: start; }
  .path { overflow-wrap: anywhere; }
  dt { color: var(--muted); font-size: 0.8667rem; }
  dd { margin: 0; font-size: 0.9333rem; }
  dd a { color: var(--accent); text-decoration: none; }
  dd a:hover { text-decoration: underline; }
  .rel { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0 0 6px; }
  .refs { display: flex; flex-wrap: wrap; gap: 6px; }
  /* Somebody without an entry, beside those who have one. */
  .who { display: inline-block; padding: 2px 10px; border: 1px solid var(--line); border-radius: 999px; font-size: 0.9333rem; }
  .parts { border-collapse: collapse; font-size: 0.9333rem; }
  .parts td { padding: 4px 18px 4px 0; vertical-align: top; }
  .parts tr.first:not(:first-child) td { padding-top: 12px; }
  .parts .day { color: var(--muted); white-space: nowrap; }
  .parts .time { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .parts .link { background: none; border: 0; padding: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; }
  .parts .link:hover { text-decoration: underline; }
  .ref { display: inline-flex; gap: 6px; align-items: center; border-radius: 999px; padding: 2px 10px; font-size: 0.8667rem; background: var(--wash); }
  .ref.tag { background: none; border: 1px solid var(--line); }
  .ref.broken { color: var(--bad); background: var(--bad-wash); padding: 2px 10px; border-radius: 999px; }
  .file { display: flex; flex-direction: column; margin-bottom: 4px; }
  .thumb { display: block; margin-bottom: 6px; padding: 0; border: 0; background: none; cursor: zoom-in; }
  .markdown :global(img) { cursor: zoom-in; }
  .thumb img { display: block; max-width: min(100%, 28rem); max-height: 24rem; border-radius: 6px; border: 1px solid var(--line); }
  .texts { margin-top: 22px; }
  .tabs { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--line); }
  .tabs button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; padding: 5px 10px; }
  .tabs button.on { border-bottom-color: var(--accent); color: var(--accent); }
  .missing { font-size: 0.8667rem; padding: 5px 10px; color: var(--muted); opacity: 0.6; }
  .body { padding: 12px 2px; }
  .markdown :global(> :first-child) { margin-top: 0; }
  .markdown :global(h1), .markdown :global(h2), .markdown :global(h3), .markdown :global(h4) { margin: 1.4em 0 0.4em; line-height: 1.3; text-transform: none; letter-spacing: normal; color: inherit; }
  .markdown :global(h1) { font-size: 1.5rem; }
  .markdown :global(h2) { font-size: 1.2rem; }
  .markdown :global(h3) { font-size: 1.05rem; }
  .markdown :global(h4) { font-size: 1rem; }
  .markdown :global(p), .markdown :global(ul), .markdown :global(ol), .markdown :global(blockquote) { margin: 0 0 0.9em; }
  .markdown :global(ul), .markdown :global(ol) { padding-left: 1.4em; }
  .markdown :global(blockquote) { border-left: 3px solid var(--line); padding-left: 12px; color: var(--muted); }
  .markdown :global(img) { max-width: 100%; max-height: 22rem; width: auto; height: auto; object-fit: contain; border-radius: 6px; }
  .markdown :global(a) { color: var(--accent); }
  .markdown :global(code) { font-family: ui-monospace, 'SF Mono', Menlo, monospace; font-size: 0.8667rem; }
  .markdown :global(pre) { overflow: auto; background: var(--wash); padding: 8px 10px; border-radius: 6px; }
  .markdown :global(table) { border-collapse: collapse; }
  .markdown :global(th), .markdown :global(td) { border: 1px solid var(--line); padding: 4px 8px; }
  .changed { margin: 0 0 18px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--paper); }
  .changed h2 { margin: 0 0 8px; font-size: 0.9rem; }
  .cf { margin-bottom: 10px; }
  .cl { font-weight: 600; font-size: 0.8667rem; margin-bottom: 2px; }
  .cr { white-space: pre-wrap; overflow-wrap: anywhere; padding: 2px 8px; border-radius: 4px; }
  .cr.del { background: var(--bad-wash); text-decoration: line-through; color: var(--bad); }
  .cr.add { background: #e9f5ec; margin-top: 2px; }
  .cr span.del { background: var(--bad-wash); text-decoration: line-through; color: var(--bad); border-radius: 2px; }
  .cr span.add { background: #cfeed7; border-radius: 2px; }
  .search { position: relative; flex: 1; min-width: 0; }
  .search input { padding-right: 30px; }
  .clear { position: absolute; right: 7px; top: 50%; transform: translateY(-50%); width: 15px; height: 15px; padding: 0; border: 0; border-radius: 50%; background: #c5cbd6; color: #fff; font-size: 12px; line-height: 15px; text-align: center; }
  .clear:hover:not(:disabled) { background: var(--muted); border: 0; }
  .tree-wait { display: flex; flex-direction: column; gap: 14px; padding: 12px 14px; }
</style>