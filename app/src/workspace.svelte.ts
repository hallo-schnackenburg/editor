import { Activities, type Handle } from './activity.svelte.js'
import type { Exif } from './exif.js'
import { Labeling } from './labeling.svelte.js'
import { Transcriber } from './transcriber.svelte.js'
import { shrink } from './labeling.js'
import { bucketPreview } from './viewer.js'
// The state of the editor: who is signed in, the entries as loaded and as changed, which one is open, and the submissions (a branch
// and a pull request each). The work is done on the active submission, which anybody may change: with none (a new draft), the first
// thing that is saved makes its branch and its draft pull request (named by the day until it is named), and everything finished
// ("Fertig") is one more commit on the active branch. What is being typed is only in the editor until then. The changes shown are
// what the active branch differs from the base branch in. Another submission is chosen with `switchTo`, which asks about what is not
// saved. The screens only show all this and call these methods.

import { SvelteSet } from 'svelte/reactivity'
import { writtenIn, MODEL, MODEL_ID, absorb, storedSha, valuesOf, duplicateGroups, replaceRefs, eventChanges, eventStanding, keepsText, plainNews, mergeObject, newsOf, nameOf, readObject, setField, setText, submissionBranch, validateEntryYaml, type Choice, type EntryType, type EventChange, type NewsDraft, type IndexEntry as Line, type Issue } from '@editor/core'
import type { TreeConflict } from '@editor/core'
import { ASSIST_VERSION_NEEDED, type Agent, type AppState, type IndexEntry, type TrailStep } from './agent.js'
import { Assistant } from './assistant.svelte.js'

/** How many times the assistant may look things up for one message. */
const MAX_STEPS = 8
import { carryOut, type ChatMessage } from './chat.js'
import { ApiError, PENDING, SignedOut, type Api, type StagedChange, type RemoteEntry, type Submission, type SubmissionItem, type SubmissionRef, type Comment, type Listener, type News, type User } from './api.js'
import { hostOf, accountMatches, autoAddress, calledOf, withTitle, withValues, planAddresses, idOf, migrated, setValue, shownValue, withFile, describeIssue, isMarker, issuesOf, makeEntry, makeStub, marker, nameFieldOf, newEntry, parentIdOf, planRemoval, planRemovalOf, refsIn, shownTitle, titleOf, typeOf, withText, type Entry, type ParentMove } from './logic.js'
import { prepareFile, type FileEntry } from './prepare.js'
import { MemoryTextStore, type TextStore } from './texts.js'
import { Known, MemoryStore, type Listed, type Store, type View } from './known.js'
import { Log } from './log.svelte.js'
import { Review, type Host } from './review.svelte.js'
import type { Route } from './route.js'
import { inboxOf, unreadOf, type ActivityEvent, type Doing, type Present, type TeamMessage } from './team.js'

/** A save that is on its way: what is written, where, and how things were before (to take it back if it fails). */
interface Job {
  writes: { path: string; text: string }[]
  removals: string[]
  ref: SubmissionRef
  made: boolean
  /** It goes straight into the base branch (`ref` is not used), see `Workspace.direct`. */
  direct?: boolean
  /** The commit of the base branch the texts are changes of: a submission that is made instead starts there. */
  from?: string
  /** The saved texts before it (an entry save takes them back if it fails). */
  before?: Map<string, string>
  /** What to take back if it fails, when it is not entries (a topic). */
  undo?: () => void
  message?: string
  /** Made in the background (nobody waits for it): the lists are read again later, once nothing is being saved. */
  quick?: boolean
}

/** One thing the person did: made an entry, changed one, or deleted one. */
export interface Change {
  kind: 'new' | 'changed' | 'removed'
  /** The entry as it is now (for a deleted one: as it was). */
  entry: Entry
}

/** How often the server is asked for news while the page is visible and the live connection is not there. */
export const POLL_MS = 60_000
/** How long the news of the live connection are gathered before they are read: a CI run sends several at once. */
export const NEWS_GATHER_MS = 500

/** The name of a submission when the person gives none: who made it (first name only), the day and the time, so that several in a day can be told apart. */
export const defaultName = (who?: string): string => {
  const now = new Date()
  const day = now.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })
  const time = now.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })
  const first = who?.trim().split(/\s+/)[0]
  return `Fassung${first ? ` von ${first}` : ''} vom ${day} ${time}`
}

/** A submission that can still be changed: a draft, or one that is handed in and waits. */
const isOpen = (c: Submission): boolean => c.state === 'draft' || c.state === 'submitted'

const texts = (entries: { path: string; text: string }[]): Map<string, string> => new Map(entries.map((e) => [e.path, e.text]))

/** How many entries are read in one request. */
const READ_BATCH = 100

const VIEW_KEY = 'editor:view'
/** The texts that are typed and not on the server yet (also what is on its way), kept in the browser: a reload does not lose them. */
const UNSAVED_KEY = 'editor:unsaved'

interface Kept {
  login: string
  branch: string | null
  /** `from` is the text the server had when it was changed here (none: the entry is new). */
  writes: { path: string; text: string; from?: string }[]
  removals: string[]
}

/** Where the person was last (kept at once, in the browser's storage), if it is theirs. */
function lastView(login: string): View | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as { login?: string; view?: View } | null
    return kept?.login === login ? kept.view : undefined
  } catch {
    return undefined
  }
}

/** A file in the pane of the staged files. `entry` is there when it is uploaded and on the list: the entry for the `files` of an object. */
export interface StagedFile {
  id: number
  name: string
  fraction: number
  /** The hash, as soon as it is known. */
  sha256?: string
  /** What the file is (hash, type, size, dimensions): known as soon as it is read here, long before it is uploaded. */
  entry?: FileEntry
  /** Uploaded and on the list in the repository: saving an object that has the file waits for this. */
  registered?: boolean
  error?: string
  /** The pictures made here, until the page is left (the bucket has them afterwards). */
  preview?: Blob
  web?: Blob
  added: string
  /** The id of the object that holds the file. */
  object?: string
  /** What the camera wrote into the file (read when it was dropped; gone after a reload). */
  exif?: Exif
}

/** One drop of files: what became of them, told in one message. */
interface Drop {
  total: number
  uploaded: number
  failed: string[]
  duplicates: string[]
  message: ChatMessage
  /** Uploaded, and waiting to be put on the list with the others. */
  waiting: { id: number; name: string; entry: FileEntry; exif?: Exif }[]
  /** On their way to the list. */
  committing: number
  timer?: ReturnType<typeof setTimeout>
}

/** The files of one drop are put on the list together: when the last is uploaded, when this many are, or after this long (nothing waits for a slow file for ever). */
const STAGED_BATCH = 50
const STAGED_WAIT = 6000

/** The pauses before a failed save is tried again; the last one repeats. */
const RETRY_PAUSES = [2000, 6000, 20_000, 60_000]
/** The lists are read again this long after the last save of a burst. */
const REFRESH_QUIET = 2000

/** How long a text that was committed here stays as it is while the index still shows an older version. */
const HOLD_COMMITTED = 3 * 60_000
/** A save that is not finished (it may wait for uploads) holds its texts this long. */
const HOLD_PENDING = 20 * 60_000

/** The changes to the list are sent together when nothing more comes for this long. */
const STAGED_DELAY = 250
/** The most the Worker takes of one kind in one request. */
const STAGED_CHUNK = 100

/** The entries at one moment, with the original texts of what was read since. */
export interface Snapshot {
  entries: Entry[]
  originals: Map<string, Entry>
}

export class Workspace implements Host {
  /** `undefined` until it is known whether somebody is signed in. */
  user = $state<User | null | undefined>(undefined)
  /** The entries as the person sees them: the ones of their draft (or of the base), with what they are typing laid over them. */
  entries = $state<Entry[]>([])
  /** Counts the saves that are done (a read that was under way while one finished may have read the state before it). */
  #savesDone = 0
  /** The branch that is worked on; none: a new draft (it shows the base branch, and the first save makes the branch). */
  branch = $state<string>()
  /**
   * What is done on the base branch is saved straight into it, without a submission (the switch "Direkt" at the Hauptfassung). Only for this
   * page: it is off again after a reload, so that nobody forgets it. While a submission is worked on it does nothing.
   */
  direct = $state(false)
  /** What is done now goes straight into the base branch. */
  straight = $derived(this.direct && this.branch === undefined)
  /** A switch to another branch (or to a new draft) that waits for the answer about what is not saved. */
  switching = $state<{ branch: string | undefined }>()
  /** The submissions as the server has them. */
  submissions = $state<Submission[]>([])
  selectedPath = $state<string>()
  loading = $state(false)
  /** The open entry is being read. */
  opening = $state(false)
  /** Entries are being read from the server (to open, rename, delete or take back). */
  reading = $state(false)
  #reads = 0
  #readHandle?: Handle
  #saveHandle?: Handle
  /** What is going on in the background: the header shows it. */
  readonly busy = new Activities()
  /** Something is being written to the draft. */
  saving = $state(false)
  /** Something went wrong that the person should read. */
  error = $state<string>()
  /** The problems the server found when it refused an entry (the editor shows its own while typing). */
  refused = $state<Issue[]>([])
  /** Whether the live connection is open (if not, the server is asked now and then). */
  liveOpen = $state(false)
  /** Who has the editor open, and what they work on (told by the hub). */
  present = $state<Present[]>([])
  /** The activity stream, the newest first, and the id up to which the person has read it. */
  activity = $state<ActivityEvent[]>([])
  activitySeen = $state(0)
  /** What the team did that the person has not read yet (not counting their own). */
  unread = $derived(unreadOf(this.activity, this.activitySeen, this.user?.login ?? ''))
  /** What concerns the person: their own submissions. The whole stream is every line. */
  inbox = $derived(
    inboxOf(this.activity, (branch, number) => this.submissions.some((s) => s.author === this.user?.login && ((branch !== null && s.branch === branch) || (number !== null && s.number === number))), this.user?.login ?? ''),
  )
  /** Where the person wants an entry to go (its folder, by path), until they are done with it. */
  /** The name the draft is to get when it is made (the person changed it before the first save). */
  #wanted = $state('')
  /** The name of the new submission that is begun and has nothing in it yet: it is on GitHub with the first save. */
  get planned(): string | undefined {
    return this.branch === undefined && this.#wanted ? this.#wanted : undefined
  }
  /** The submission that was begun is dropped (there is nothing in it). */
  unplan(): void {
    this.#wanted = ''
  }
  /** The name of the new draft whose branch is made, until the pull request exists. */
  #named = ''
  /** The person chose a branch (or a new draft) themselves: the draft they worked on last is not chosen again for them. */
  #picked = false
  /** How many saves are on their way or wait for their turn. */
  #pending = 0
  /** Changes came in while a save was on its way (or waits to be tried again): the next save takes all of them. */
  #saveAgain = false
  #failures = 0
  #retryTimer: ReturnType<typeof setTimeout> | undefined
  #refreshTimer: ReturnType<typeof setTimeout> | undefined
  /** The last save failed and will be tried again by itself. */
  saveFailed = $state(false)
  /** The commits this editor made itself (the newest ones): the news about them is nothing new. */
  #own: string[] = []
  /** What is on its way to the server and not confirmed yet: the text, and the one the server had. */
  readonly #inFlight = new Map<string, { text: string; from?: string }>()
  readonly #inFlightGone = new Set<string>()
  /** The newest commit this editor made on a branch: the next save says which commit it saw (the server then asks nothing before it). Forgotten when the lists are read again. */
  readonly #heads = new Map<string, string>()
  /** Texts this editor committed, until the index shows them (an index that is read right after can still be older). */
  readonly #committed = new Map<string, { sha: string | undefined; text: string; at: number; branch: string | undefined }>()
  /** Entries this editor deleted, until the index no longer lists them (an index that is read right after can still be older). */
  readonly #deleted = new Map<string, { at: number; branch: string | undefined }>()
  /** The submission that takes what could not go straight into the base branch, as long as saves that were meant for it are on their way. */
  #instead: SubmissionRef | undefined
  /** The conversation with the assistant; it lasts as long as the page. */
  chat = $state<ChatMessage[]>([])
  /** What the assistant did, in words, with the time: the chat only says "Erledigt.". */
  log = $state<{ time: string; text: string }[]>([])
  /** The assistant is working on a message. */
  thinking = $state(false)
  /** An entry the assistant changed or made: its form is to be opened, so that the person sees the changes and finishes them. */
  openForm = $state<string>()
  /** A form for making or editing an entry is open (set by the screen): handing in waits until it is closed. */
  formOpen = $state(false)
  /** The entry whose form is open (set by the screen): what is changed in it stays in the form, unsaved, until "Speichern"; every other change is saved at once. */
  formPath = $state<string>()

  readonly review: Review
  readonly #api: Api
  /** What the draft has (or the base, while there is no draft), by path: what is not in it is not saved yet. */
  #saved = $state.raw(new Map<string, string>())
  /** What the base branch has: the changes are the difference to it. */
  #base = $state.raw(new Map<string, string>())
  /** The lines of the index the base branch has, by path (what the changes show of an entry that is gone). */
  #baseLines = $state.raw(new Map<string, Line>())
  /** Whether the base was read (it is not asked for again when another submission is opened; news says when it changed). */
  #baseKnown = false
  /** What was read of the repository (also kept in the browser): shown at once, then looked at again. */
  readonly #known = new Known()
  readonly #store: Store
  readonly #texts: TextStore
  /** Whether a copy of all texts is made in the background (off in tests that count what is read). */
  mirror = true
  /** From this many missing texts on, the bundle is downloaded instead of reading them in blocks. */
  bundleFrom = 300
  /** From this many versions on that neither the base branch nor the branch in use knows, the store is cleared of them (and of no fewer than the ones it needs). */
  forgetFrom = 1000
  /** Counts the runs of the background copy: a new start or a sign-out ends the old one. */
  #mirrorRun = 0
  #saveTimer: ReturnType<typeof setTimeout> | undefined
  /** The place the person is at is only kept once the start has restored the old one. */
  #viewReady = false
  /** The address the page was opened with, if it had one: it decides where the person starts (before what was last seen). Set before `start`. */
  route: Route | undefined
  /** Whether `route` comes from a link that was followed (see `openedByLink`). */
  routeByLink = false
  /** The start is over: the place the person is at is known (and the address may show it). */
  started = $state(false)
  #warming = false
  #warmAgain = false
  #listener: Listener | undefined
  #poll: ReturnType<typeof setInterval> | undefined
  #loading = 0
  #stopWatching: (() => void) | undefined
  /** Writes one after the other. */
  #queue: Promise<unknown> = Promise.resolve()
  /** The branch of the submission that is shown before the server has made it (see `#hold`). */
  #held: string | undefined

  readonly #agent: Agent | undefined
  /** What happened that is worth knowing (shown in the log column at the right; `log` is what the assistant did). */
  readonly journal = new Log()
  /** Fills in the open form while the person types. */
  readonly assistant: Assistant
  readonly labeling: Labeling
  /** Has the writing on pictures read. */
  readonly transcriber: Transcriber

  constructor(api: Api, agent?: Agent, store: Store = new MemoryStore(), texts: TextStore = new MemoryTextStore()) {
    this.#api = api
    this.#texts = texts
    this.#agent = agent
    this.assistant = new Assistant(this, agent)
    this.labeling = new Labeling(this, agent)
    this.transcriber = new Transcriber(this, agent)
    this.#store = store
    this.review = new Review(api, this)
  }

  /** The files the person put into the object store (the pane lists them). They stay until the person takes them out. */
  staged = $state<StagedFile[]>([])
  /** What the pane shows: the files no object has taken. A file leaves it when an object has it, and the list when that is saved. */
  get listed(): StagedFile[] {
    if (!this.staged.some((s) => s.object)) return this.staged
    // A file whose object is gone (its submission was thrown away) is free again.
    const ids = new Set(this.entries.map((e) => idOf(e)))
    return this.staged.filter((s) => !s.object || !ids.has(s.object))
  }

  /** The files the chat and the pane work with: the listed ones that are done (they have their entry). */
  get free(): StagedFile[] {
    return this.listed.filter((s) => s.entry && !s.error)
  }
  /** The entries marked in the tree (several of them): what a message in the chat is about, instead of the open one. */
  marked = $state<string[]>([])
  /** The ones that are picked in the pane (what a message in the chat is about). */
  picked = $state<number[]>([])
  /** Counts the drops: the screen shows the pane when it changes. */
  dropped = $state(0)
  #stagedId = 0
  /** Files that an object on main has already, as the server told (sha256 → title of the object). */
  readonly #existing = new Map<string, string>()
  /** What a failed file needs to be tried again. */
  readonly #again = new Map<number, { file: File; drop: Drop }>()
  readonly #dropQueue: { file: File; id: number; drop: Drop }[] = []
  #preparing = false
  #changes: StagedChange = {}
  #waiting: { resolve: () => void; reject: (error: unknown) => void }[] = []
  #changeTimer: ReturnType<typeof setTimeout> | undefined
  #sending: Promise<void> = Promise.resolve()

  /** What a message in the chat is about: the picked files (files that are put in are picked at once). */
  get stagedTarget(): StagedFile[] {
    return this.free.filter((s) => this.picked.includes(s.id))
  }

  /** Reads the list of the person (when somebody is signed in); what is on its way here stays. */
  /** Tells everybody when the Worker that is deployed is older than the app needs (it then lacks what Auto and others use). */
  async checkWorker(): Promise<void> {
    if (!this.#agent?.assistInfo) return
    const info = await this.#agent.assistInfo()
    const version = info?.version
    if (version === undefined || version < ASSIST_VERSION_NEEDED) {
      this.journal.critical('Worker', `Der Worker ist veraltet (Version ${version ?? 'unbekannt'}, nötig ${ASSIST_VERSION_NEEDED}): Auto und anderes arbeitet nur teilweise. Der Worker muss neu deployt werden.`)
    } else if (info?.model !== MODEL_ID) {
      this.journal.critical('Worker', 'Der Worker hat ein anderes Modell als die App (contents.yaml): Prüfung und Auto können abweichen. Der Worker muss neu deployt werden.')
    }
  }

  async loadStaged(): Promise<void> {
    try {
      const items = await this.#api.staged()
      const known = new Map(this.staged.flatMap((s) => (s.sha256 ? [[s.sha256, s] as const] : [])))
      const listed = items.map((item): StagedFile => {
        const have = known.get(item.entry.sha256 as string)
        return { ...(have ?? { id: ++this.#stagedId, fraction: 1 }), name: item.name, added: item.added, sha256: item.entry.sha256 as string, entry: item.entry, exif: item.exif ?? have?.exif, registered: true, object: item.object, error: undefined }
      })
      this.staged = [...listed, ...this.staged.filter((s) => !s.registered && (!s.sha256 || !listed.some((l) => l.sha256 === s.sha256)))]
    } catch (error) {
      this.#fail(error)
    }
  }

  /** Takes files: each is hashed (one after the other), gets its pictures and is uploaded and put on the list, in the background. */
  stage(files: File[]): void {
    const list = [...files].sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })) // scans are numbered
    if (list.length === 0) return
    this.dropped++
    this.chat.push({ role: 'status', text: '' })
    const drop: Drop = { total: list.length, uploaded: 0, failed: [], duplicates: [], waiting: [], committing: 0, message: this.chat[this.chat.length - 1] }
    for (const file of list) {
      const id = ++this.#stagedId
      this.staged.push({ id, name: file.name, fraction: 0, added: new Date().toISOString() })
      // A file that is put in is picked: the chat is about it.
      this.picked = [...this.picked, id]
      this.#dropQueue.push({ file, id, drop })
      this.#again.set(id, { file, drop })
    }
    this.#report(drop)
    void this.#prepareNext()
  }

  /** The one message of a drop, kept up to date. */
  #report(drop: Drop): void {
    const parts: string[] = []
    const done = drop.uploaded + drop.failed.length + drop.duplicates.length
    if (drop.uploaded) parts.push(`${drop.uploaded} hochgeladen`)
    if (drop.duplicates.length) parts.push(`${drop.duplicates.length} schon vorhanden`)
    if (drop.failed.length) parts.push(`${drop.failed.length} fehlgeschlagen`)
    if (done < drop.total) parts.push(`${drop.total - done} in Arbeit`)
    drop.message.text = `${drop.total} ${drop.total === 1 ? 'Datei' : 'Dateien'} abgelegt: ${parts.join(', ')}`
  }

  /** Hashes one file after the other (a big scan needs memory); the uploads run on beside it. */
  async #prepareNext(): Promise<void> {
    if (this.#preparing) return
    this.#preparing = true
    for (let next = this.#dropQueue.shift(); next; next = this.#dropQueue.shift()) await this.#take(next.file, next.id, next.drop)
    this.#preparing = false
  }

  async #take(file: File, id: number, drop: Drop): Promise<void> {
    const mine = () => this.staged.find((s) => s.id === id)
    try {
      const prepared = await prepareFile(file, (f) => mine() && (mine()!.fraction = f / 2))
      const sha = prepared.entry.sha256 as string
      // The same file is not put in twice (one that failed may be tried again).
      if (this.staged.some((s) => s.id !== id && s.sha256 === sha && !s.error)) {
        this.staged = this.staged.filter((s) => s.id !== id)
        drop.duplicates.push(file.name)
        this.#report(drop)
        this.#settle(drop)
        return
      }
      const item = mine()
      if (!item) return // taken out meanwhile
      this.staged = this.staged.filter((s) => s.id === id || s.sha256 !== sha)
      item.sha256 = sha
      item.preview = prepared.preview
      item.exif = prepared.exif
      item.web = prepared.web
      // From here on the assistant can work with the file; the upload and the registration go on beside it.
      item.entry = prepared.entry
      void this.#put(file, prepared.entry, id, drop)
    } catch (error) {
      this.#failed(id, error, file.name, drop)
    }
  }

  async #put(file: File, entry: FileEntry, id: number, drop: Drop): Promise<void> {
    const mine = () => this.staged.find((s) => s.id === id)
    try {
      const item = mine()
      const result = await this.upload(file, entry, (f) => mine() && (mine()!.fraction = 0.5 + f / 2), { preview: item?.preview, web: item?.web })
      if (result.status === 'conflict') throw new Error(result.message ?? 'Der Speicher hat schon eine andere Datei unter diesem Pfad.')
      // The reference is on GitHub before the file counts as done (nothing stays in the store that nobody knows of), in one commit for the drop.
      drop.waiting.push({ id, name: file.name, entry, exif: item?.exif })
      this.#settle(drop)
    } catch (error) {
      this.#failed(id, error, file.name, drop)
    }
  }

  /** Decides whether the files that wait are put on the list now. */
  #settle(drop: Drop): void {
    if (drop.waiting.length === 0) return
    const left = drop.total - drop.uploaded - drop.failed.length - drop.duplicates.length - drop.waiting.length - drop.committing
    if (left <= 0 || drop.waiting.length >= STAGED_BATCH) void this.#flush(drop)
    else if (!drop.timer) drop.timer = setTimeout(() => void this.#flush(drop), STAGED_WAIT)
  }

  async #flush(drop: Drop): Promise<void> {
    clearTimeout(drop.timer)
    drop.timer = undefined
    const batch = drop.waiting.splice(0)
    if (batch.length === 0) return
    drop.committing += batch.length
    // Files that were taken out meanwhile are not put on the list.
    const alive = batch.filter((b) => this.staged.some((s) => s.id === b.id))
    try {
      if (alive.length > 0) await this.#change({ add: alive.map((b) => ({ name: b.name, entry: b.entry, ...(b.exif ? { exif: b.exif } : {}) })) })
      for (const b of alive) {
        const existing = this.#existing.get(b.entry.sha256 as string)
        if (existing !== undefined) {
          this.staged = this.staged.filter((s) => s.id !== b.id)
          drop.duplicates.push(`${b.name}“ als Objekt „${existing}`)
          continue
        }
        const now = this.staged.find((s) => s.id === b.id)
        if (now) {
          now.fraction = 1
          now.entry = b.entry
          now.registered = true
          // An object took the file while it was on its way: the list learns of it now.
          if (now.object) void this.#change({ assign: [{ sha256: b.entry.sha256 as string, object: now.object }] }).catch((error) => this.#fail(error))
        }
        drop.uploaded++
      }
    } catch (error) {
      for (const b of alive) this.#failed(b.id, error, b.name, drop)
    } finally {
      drop.committing -= batch.length
    }
    this.#report(drop)
    this.#settle(drop)
  }

  #failed(id: number, error: unknown, name: string, drop: Drop): void {
    const item = this.staged.find((s) => s.id === id)
    if (item) item.error = error instanceof Error ? error.message : String(error)
    drop.failed.push(name)
    this.#report(drop)
    this.#settle(drop)
  }

  /** Puts a change of the list into the next request (changes that come close together are sent as one) and waits for it. */
  #change(change: StagedChange): Promise<void> {
    const have = this.#changes
    if (change.add) have.add = [...(have.add ?? []), ...change.add]
    if (change.remove) have.remove = [...(have.remove ?? []), ...change.remove]
    if (change.assign) have.assign = [...(have.assign ?? []), ...change.assign]
    if (change.release) have.release = [...(have.release ?? []), ...change.release]
    return new Promise<void>((resolve, reject) => {
      this.#waiting.push({ resolve, reject })
      clearTimeout(this.#changeTimer)
      this.#changeTimer = setTimeout(() => void this.#sendChanges(), STAGED_DELAY)
    })
  }

  #sendChanges(): Promise<void> {
    const changes = this.#changes
    const waiting = this.#waiting
    this.#changes = {}
    this.#waiting = []
    const chunks = (list: readonly unknown[] = []) => Math.max(1, Math.ceil(list.length / STAGED_CHUNK))
    const part = <T,>(list: T[] | undefined, i: number) => list?.slice(i * STAGED_CHUNK, (i + 1) * STAGED_CHUNK)
    this.#sending = this.#sending.then(async () => {
      try {
        for (let i = 0; i < Math.max(chunks(changes.add), chunks(changes.remove), chunks(changes.assign), chunks(changes.release)); i++) {
          const change: StagedChange = { add: part(changes.add, i), remove: part(changes.remove, i), assign: part(changes.assign, i), release: part(changes.release, i) }
          if ((change.add?.length ?? 0) + (change.remove?.length ?? 0) + (change.assign?.length ?? 0) + (change.release?.length ?? 0) > 0) {
            const answer = await this.#api.changeStaged(change)
            for (const [sha, title] of Object.entries(answer.duplicates)) this.#existing.set(sha, title)
          }
        }
        for (const w of waiting) w.resolve()
      } catch (error) {
        for (const w of waiting) w.reject(error)
      }
    })
    return this.#sending
  }

  /** Puts staged files into the `files` of an object. Says which it took (and which not, with the reason). */
  attachStaged(path: string, ids: number[]): { taken: StagedFile[]; problems: string[] } {
    const entry = this.entries.find((e) => e.path === path)
    if (!entry?.data) return { taken: [], problems: ['Der Eintrag ist noch kein gültiges YAML.'] }
    let list = (Array.isArray(entry.data.files) ? entry.data.files : []) as FileEntry[]
    const taken: StagedFile[] = []
    const problems: string[] = []
    for (const id of ids) {
      const staged = this.staged.find((s) => s.id === id)
      if (!staged?.entry) continue
      const next = withFile(list, staged.entry, String(entry.data.kind), entry.data.storage === 'external')
      if ('problem' in next) problems.push(`„${staged.name}“: ${next.problem}`)
      else {
        list = next.files
        taken.push(staged)
      }
    }
    if (taken.length > 0) {
      this.setTextOf(path, setValue(entry, 'files', 'files', list))
      this.assignStaged(taken.map((s) => s.id), idOf(entry))
    }
    return { taken, problems }
  }

  /** Tries a failed file again (an upload that went through before is not sent twice). */
  retryStaged(id: number): void {
    const item = this.staged.find((s) => s.id === id)
    const kept = this.#again.get(id)
    if (!item?.error || !kept) return
    const { file, drop } = kept
    const at = drop.failed.indexOf(file.name)
    if (at >= 0) drop.failed.splice(at, 1)
    item.error = undefined
    item.fraction = item.entry ? 0.5 : 0
    this.#report(drop)
    if (item.entry) void this.#put(file, item.entry, id, drop)
    else {
      this.#dropQueue.push({ file, id, drop })
      void this.#prepareNext()
    }
  }

  /** Takes files off the list (and out of the pane) and out of the object store, unless something still refers to them. */
  unstage(ids: number[]): void {
    const gone = this.listed.filter((s) => ids.includes(s.id))
    this.staged = this.staged.filter((s) => !gone.includes(s))
    for (const s of gone) this.#again.delete(s.id)
    this.picked = this.picked.filter((id) => !ids.includes(id))
    const done = gone.filter((s) => s.registered && s.sha256)
    // A file that still names an object that is gone (a submission thrown away) is freed first: the store keeps what an object has.
    const freed = done.filter((s) => s.object)
    const shas = done.map((s) => s.sha256!)
    if (shas.length === 0) return
    const removing = () => this.#change({ remove: shas })
    void (freed.length > 0 ? this.#change({ assign: freed.map((s) => ({ sha256: s.sha256!, object: null })) }).then(removing) : removing()).catch((error) => this.#fail(error))
  }

  /** Files that an object has taken (or lost again, with `null`). */
  assignStaged(ids: number[], object: string | null): void {
    const mine = this.staged.filter((s) => ids.includes(s.id) && s.entry && s.sha256)
    for (const s of mine) s.object = object ?? undefined
    const known = mine.filter((s) => s.registered)
    if (known.length > 0) void this.#change({ assign: known.map((s) => ({ sha256: s.sha256!, object })) }).catch((error) => this.#fail(error))
  }

  /** A click on a file in the pane. */
  pick(id: number, { range = false, toggle = false } = {}): void {
    if (toggle) this.picked = this.picked.includes(id) ? this.picked.filter((p) => p !== id) : [...this.picked, id]
    else if (range && this.picked.length > 0) {
      const last = this.staged.findIndex((s) => s.id === this.picked[this.picked.length - 1])
      const here = this.staged.findIndex((s) => s.id === id)
      const [from, to] = [Math.min(last, here), Math.max(last, here)]
      this.picked = this.staged.slice(from, to + 1).map((s) => s.id)
    } else this.picked = this.picked.length === 1 && this.picked[0] === id ? [] : [id]
  }

  /** Puts a file into the object store (see Api.upload). */
  upload: Api['upload'] = (...args) => this.#api.upload(...args)
  albumLink: Api['albumLink'] = (...args) => this.#api.albumLink(...args)

  /** The open entry, once it is read (an entry that is known from the index only is read when it is opened). */
  selected = $derived.by(() => {
    const found = this.entries.find((e) => e.path === this.selectedPath)
    return found && !found.unloaded ? found : undefined
  })
  /** What is typed and not saved yet. */
  dirty = $derived(this.entries.filter((e) => this.#saved.get(e.path) !== e.text))
  issues = $derived(this.selected ? issuesOf(this.selected, this.entries) : [])

  /** The person's newest draft: the one they come back to. */
  ownDraft = $derived(this.user ? this.submissions.find((c) => c.state === 'draft' && c.author === this.user!.login) : undefined)
  /** The submission of the branch that is worked on, as the server has it (the open one if the branch had several pull requests over time). */
  active = $derived(this.branch === undefined ? undefined : (this.submissions.find((c) => c.branch === this.branch && isOpen(c)) ?? this.submissions.find((c) => c.branch === this.branch)))
  /** The active submission while it is a draft (one that is handed in is not handed in again). */
  draft = $derived(this.active?.state === 'draft' ? this.active : undefined)
  /** Whether changes can be made: somebody is signed in, and the submission is not finished (anybody may change an open one). */
  editable = $derived(this.user != null && (this.active === undefined || isOpen(this.active)))
  /** Why not, in words. */
  readonlyReason = $derived(this.editable ? undefined : this.user ? 'Diese Fassung ist abgeschlossen, sie lässt sich nicht mehr ändern.' : 'Du bist nicht angemeldet.')
  /** What is typed and not saved, without the new entries that still have their placeholder: switching away asks about it. */
  unsavedWork = $derived(this.dirty.filter((e) => !this.isUntouched(e.path)))

  /**
   * The changes against the base: what was renamed, made new, changed and deleted, in this order. A renaming is one change, with all that
   * goes with it. Only what is saved counts: what is still being typed is not a change yet.
   */
  changes = $derived.by<Change[]>(() => {
    const saved = this.#saved
    const base = this.#base
    const entryOf = (path: string): Entry => {
      const open = this.entries.find((e) => e.path === path)
      return open && open.text === saved.get(path) ? open : makeEntry(path, saved.get(path)!, 'saved')
    }
    return [
      ...[...saved.keys()].filter((p) => !base.has(p)).map((p): Change => ({ kind: 'new', entry: entryOf(p) })),
      ...[...saved.keys()].filter((p) => base.has(p) && base.get(p) !== saved.get(p)).map((p): Change => ({ kind: 'changed', entry: entryOf(p) })),
      ...[...base].filter(([p]) => !saved.has(p)).map(([p, text]): Change => ({ kind: 'removed', entry: isMarker(text) && this.#baseLines.has(p) ? makeStub(this.#baseLines.get(p)!) : makeEntry(p, text, 'base') })),
    ]
  })
  /** The entries of the draft that are not finished (a required field is missing, a reference leads nowhere), with what is missing in words. */
  unfinished = $derived.by(() =>
    this.changes.flatMap((c) => {
      const found = c.kind === 'removed' ? undefined : this.entries.find((e) => e.path === c.entry.path)
      const entry = found && !found.unloaded ? found : undefined
      const issues = entry ? issuesOf(entry, this.entries) : []
      return entry && issues.length > 0 ? [{ entry, missing: issues.map((i) => describeIssue(entry, i)) }] : []
    }),
  )
  problems = $derived(new Map(this.unfinished.map((u) => [u.entry.path, u.missing] as const)))

  async start(): Promise<void> {
    // Who is signed in is asked for while the browser's store is read: what was kept is shown for the person who was there at once, without
    // waiting for the answer (if they are not signed in any more, the page says so a moment later).
    const asking = this.#api.me().then(
      (user) => ({ user }),
      (error: Error) => ({ error }),
    )
    let shown: string | undefined | null = null
    let view: View | undefined = this.route ? this.#routeView(this.route) : undefined
    if (this.route) this.#picked = true // an address is a choice: the draft they worked on is not taken instead
    let provisional = false
    try {
      const snapshot = await this.#store.load()
      if (snapshot?.user && snapshot.login === snapshot.user.login) {
        provisional = true
        this.user = snapshot.user
        this.#known.restore(snapshot)
        this.submissions = snapshot.submissions
        view = this.route ? this.#routeView(this.route) : (lastView(snapshot.login) ?? snapshot.view)
        const back = view?.branch ? this.submissions.find((c) => c.branch === view!.branch && isOpen(c)) : undefined
        if (view) {
          // Back to where the person was: the submission they worked on, or the database.
          this.#picked = true
          this.branch = back?.branch
        } else if (!this.#picked && this.branch === undefined && this.ownDraft) this.branch = this.ownDraft.branch
        const seen = this.#known.recall(this.branch)
        if (seen) {
          this.#show(seen)
          shown = this.branch
        }
        // The details open only from an address that names them, never from what was kept: they open with "Diffs".
        this.#showDetails(this.route ? (view?.detailOpen ?? false) : false)
        // The entry that was open is open again at once, not after the answers of GitHub.
        if (view?.path && this.entries.some((e) => e.path === view!.path)) this.select(view.path)
      }
    } catch {
      this.#known.clear()
    }
    const answer = await asking
    const user = 'user' in answer ? answer.user : null
    if ('error' in answer) this.error = answer.error.message
    if (!user || (provisional && user.login !== this.user?.login)) {
      if (provisional) this.signedOut()
      this.user = user
      if (!user) return
      shown = null
      view = undefined
    } else this.user = user
    void this.loadStaged()
    void this.checkWorker()
    await this.loadSubmissions()
    // The submission the address names was not known yet (somebody else started it): it is there now.
    if (this.route?.submission !== undefined && this.branch === undefined) {
      const named = this.submissions.find((c) => c.number === this.route!.submission && isOpen(c))
      if (named) this.branch = named.branch
    }
    // The submission they were at is not there any more: the database.
    if (this.branch !== undefined && !this.active) this.branch = undefined
    // Without a place to go back to, the person comes back to the draft they worked on.
    if (!this.#picked && this.branch === undefined && this.ownDraft) this.branch = this.ownDraft.branch
    this.#showDetails(this.route ? (view?.detailOpen ?? false) : false)
    await this.load({ quiet: shown !== null && shown === this.branch })
    if (view?.path && this.entries.some((e) => e.path === view!.path)) this.select(view.path)
    if (this.route?.focus && this.branch !== undefined) this.review.focus = this.route.focus
    await this.#recallUnsaved()
    this.#viewReady = true
    this.started = true
    this.startLive()
    void this.#warm()
  }

  /** Keeps what is typed and not saved (and what is on its way) in the browser; gone when there is nothing like it. */
  rememberUnsaved(): void {
    if (!this.user || !this.#viewReady || this.loading) return
    const writes = new Map<string, Kept['writes'][number]>()
    const known = (text: string | undefined) => (text === undefined || isMarker(text) ? undefined : text)
    const paths = new Set<string>()
    for (const e of this.entries) {
      paths.add(e.path)
      if (e.unloaded) continue
      const was = this.#saved.get(e.path)
      if (was !== e.text) writes.set(e.path, { path: e.path, text: e.text, from: known(was) })
    }
    for (const [path, sent] of this.#inFlight) if (!writes.has(path)) writes.set(path, { path, text: sent.text, from: known(sent.from) })
    const removals = new Set(this.#inFlightGone)
    for (const p of this.#saved.keys()) if (!paths.has(p)) removals.add(p)
    for (const p of writes.keys()) removals.delete(p)
    try {
      if (writes.size === 0 && removals.size === 0) localStorage.removeItem(UNSAVED_KEY)
      else localStorage.setItem(UNSAVED_KEY, JSON.stringify({ login: this.user.login, branch: this.branch ?? null, writes: [...writes.values()], removals: [...removals] } satisfies Kept))
    } catch {
      // no storage, or it is full: the texts are only here then
    }
  }

  /** After loading the page: what was typed and not saved comes back (an entry that somebody else changed meanwhile is left as it is) and is saved. */
  async #recallUnsaved(): Promise<void> {
    let kept: Kept | undefined
    try {
      kept = JSON.parse(localStorage.getItem(UNSAVED_KEY) ?? 'null') ?? undefined
    } catch {
      return
    }
    if (!kept || kept.login !== this.user?.login || !Array.isArray(kept.writes) || !Array.isArray(kept.removals)) return
    const total = kept.writes.length + kept.removals.length
    if ((kept.branch ?? undefined) !== this.branch || !this.editable) {
      if (total > 0) this.journal.warn('Laden', `${total} ungespeicherte ${total === 1 ? 'Eintrag' : 'Einträge'} einer anderen Fassung wurden nicht wiederhergestellt.`)
      return
    }
    try {
      const unread = kept.writes.filter((w) => this.entries.some((e) => e.path === w.path && e.unloaded)).map((w) => w.path)
      if (unread.length > 0) await this.ensure(unread)
      const now = new Map(this.entries.map((e) => [e.path, e]))
      const changed = new Map<string, Entry>()
      const added: Entry[] = []
      let skipped = 0
      for (const w of kept.writes) {
        const current = now.get(w.path)
        if (!current) {
          if (w.from === undefined) added.push(makeEntry(w.path, w.text, undefined, ''))
          else skipped++
        } else if (current.unloaded || (w.from !== undefined && current.text !== w.from && current.text !== w.text)) skipped++
        else if (current.text !== w.text) changed.set(w.path, withText(current, w.text))
      }
      const removed = new Set(kept.removals.filter((p) => now.has(p)))
      if (changed.size + added.length + removed.size > 0) {
        this.entries = [...this.entries.filter((e) => !removed.has(e.path)).map((e) => changed.get(e.path) ?? e), ...added]
        const count = changed.size + added.length + removed.size
        this.journal.info('Laden', `${count} ungespeicherte ${count === 1 ? 'Eintrag' : 'Einträge'} wiederhergestellt.`)
      }
      if (skipped > 0) this.journal.warn('Laden', `${skipped} ungespeicherte ${skipped === 1 ? 'Eintrag wurde' : 'Einträge wurden'} nicht wiederhergestellt: ${skipped === 1 ? 'er ist' : 'sie sind'} auf dem Server inzwischen anders.`)
    } catch {
      this.journal.warn('Laden', 'Ungespeicherte Einträge konnten nicht wiederhergestellt werden.')
    }
    this.#viewReady = true
    this.rememberUnsaved()
    if (this.dirty.length > 0) void this.sync({ wait: false })
  }

  /** What an address says, as the place the person was at. */
  #routeView(route: Route): View {
    const named = route.submission === undefined ? undefined : this.submissions.find((c) => c.number === route.submission && isOpen(c))
    return { branch: named?.branch ?? null, detailOpen: false, path: route.view === 'entry' || route.view === 'edit' || route.view === 'yaml' ? route.path : undefined }
  }

  /** The submission that is worked on shows its details (as when it was chosen), also when the page was loaded again. */
  #showDetails(open: boolean): void {
    const active = this.active
    if (this.branch === undefined || !active) return
    this.review.detailOpen = open
    if (this.review.selected !== active.number) void this.review.select(active.number)
  }

  /** Where the person is (kept, so that loading the page again brings them back). */
  rememberView(): void {
    if (!this.user || !this.#viewReady) return
    const view: View = { branch: this.branch ?? null, detailOpen: this.review.detailOpen, path: this.selectedPath }
    this.#known.view = view
    // Written at once (the store follows a moment later): the page may be loaded again right after a click.
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ login: this.user.login, view }))
    } catch {
      // no storage: the store has it
    }
    this.#persist()
  }

  async loadSubmissions(): Promise<void> {
    try {
      const fetched = await this.#api.submissions()
      const held = this.#held === undefined ? undefined : this.submissions.find((c) => c.number === PENDING)
      this.#known.submissions = fetched
      this.#heads.clear()
      // A submission that is on its way stays in the list until the server has it; one that is being proposed shows as proposed.
      const listed = fetched.map((c) => (c.state === 'draft' && this.#proposing.has(c.number) ? { ...c, state: 'submitted' as const } : c))
      this.submissions = held && !fetched.some((c) => c.branch === held.branch) ? [...listed, held] : listed
      this.#persist()
    } catch (error) {
      this.#fail(error)
      return
    }
    // The submission that is worked on was accepted or closed (here or elsewhere): what is left is the base branch.
    const active = this.active
    if (active && !isOpen(active)) await this.#backToBase()
  }

  /** The entries of the branch that is shown, and (for the own work) the base for the changes. What is typed and not saved stays. */
  async load({ quiet = false, withBase = true, withBranch = true } = {}): Promise<void> {
    const mine = ++this.#loading
    if (!quiet) this.loading = true
    this.error = undefined
    try {
      const from = this.branch
      const head = this.active?.branch === from ? this.active?.head : undefined // asked before the branch is read: what is read is not older
      // The base is asked for as well (the changes are the difference to it), unless it is known not to have changed.
      const [fetched, other] = await Promise.all([withBranch ? this.#api.index(from) : undefined, from !== undefined && withBase ? this.#api.index(undefined) : undefined])
      const base = from === undefined ? fetched : other
      if (mine !== this.#loading) return // another branch was chosen meanwhile
      if (base) {
        this.#known.setBase(base)
        this.#baseKnown = true
      }
      if (fetched && from !== undefined) this.#known.setBranch(from, fetched, head)
      const result = fetched ?? this.#known.recall(from)
      if (!result) return
      this.#persist()
      if (this.mirror) void this.#mirror()
      const before = this.#saved
      if (base) this.#takeBase(base)
      const loaded = result.entries
      // What the person typed (differs from what the branch had) stays, what they moved away or deleted but did not save stays gone, new entries stay.
      const typed = new Map(this.entries.filter((e) => before.get(e.path) !== e.text).map((e) => [e.path, e]))
      const gone = new Set([...before.keys()].filter((p) => !this.entries.some((e) => e.path === p)))
      const typedBefore = new Map(typed)
      await this.#mergeRemote(typed, before, loaded, from)
      if (mine !== this.#loading) return
      // The merge can wait for the server. What was typed, saved, moved away or deleted meanwhile counts as of now: nothing the person did
      // in that time is taken back.
      const savedNow = this.#saved
      const typedNow = new Map<string, Entry>()
      for (const e of this.entries) {
        if (savedNow.get(e.path) === e.text) continue
        // An entry that is still as it was typed before the merge takes the merged one.
        typedNow.set(e.path, typedBefore.get(e.path)?.text === e.text && typed.has(e.path) ? typed.get(e.path)! : e)
      }
      typed.clear()
      for (const [path, e] of typedNow) typed.set(path, e)
      gone.clear()
      for (const p of savedNow.keys()) if (!this.entries.some((e) => e.path === p)) gone.add(p)
      // A text that was committed here a moment ago stays, as long as the index still shows an older version of it.
      const keep = new Map<string, Entry>()
      const now = Date.now()
      let expired = 0
      for (const [path, c] of [...this.#committed]) {
        const line = loaded.find((r) => r.path === path)
        if (c.branch !== from || (c.sha !== undefined && line?.sha === c.sha)) {
          this.#committed.delete(path)
          continue
        }
        const own = this.entries.find((e) => e.path === path)
        if (now - c.at > (c.sha === undefined ? HOLD_PENDING : HOLD_COMMITTED)) {
          this.#committed.delete(path)
          expired++
        } else if (own && !typed.has(path) && own.text === c.text) keep.set(path, own)
      }
      // An entry that was deleted here a moment ago stays gone, as long as the index still lists it.
      const held = new Set<string>()
      for (const [path, d] of [...this.#deleted]) {
        if (d.branch !== from || !loaded.some((r) => r.path === path) || now - d.at > HOLD_COMMITTED || typed.has(path)) {
          this.#deleted.delete(path)
          continue
        }
        gone.add(path)
        held.add(path)
      }
      if (held.size > 0) this.journal.warn('Laden', `${held.size} gelöschte Einträge: der Server zeigt sie noch, sie bleiben gelöscht.`)
      if (keep.size > 0) this.journal.warn('Laden', `${keep.size} gespeicherte Einträge: der Server zeigt noch ältere Versionen, die gespeicherten Texte bleiben stehen.`)
      if (expired > 0) this.journal.warn('Laden', `${expired} gespeicherte Einträge: der Server zeigt nach 3 Minuten noch eine andere Version, sie wird übernommen.`)
      const entries = loaded.filter((r) => !gone.has(r.path)).map((r) => typed.get(r.path) ?? keep.get(r.path) ?? this.#entryOf(r))
      for (const e of [...typed.values(), ...keep.values()]) if (!loaded.some((r) => r.path === e.path)) entries.push(e)
      const versions = this.#versions(loaded)
      for (const [path, e] of keep) versions.set(path, e.text)
      for (const path of held) versions.delete(path) // deleted already: nothing to delete again
      this.#saved = versions
      if (from === undefined) this.#base = new Map(versions) // the base branch does not differ from itself, whatever is held here
      this.entries = entries.map((e) => (typed.has(e.path) ? e : { ...e, saved: e.text }))
      void this.#migrate()
    } catch (error) {
      if (mine === this.#loading) this.#fail(error)
    } finally {
      if (mine === this.#loading) this.loading = false
    }
  }

  /**
   * What the person typed in an entry that somebody else changed on the branch meanwhile is merged with it, field by field: what only the
   * other side changed is taken, what only this side changed stays, and a field that both changed differently keeps this side's value
   * (the chat says what the branch had). Without this the next save would put this side's whole text over the other's change.
   * The merged entries replace the typed ones in `typed`; one that cannot be merged (not readable while it is typed) stays as it is.
   */
  async #mergeRemote(typed: Map<string, Entry>, before: Map<string, string>, lines: Line[], branch: string | undefined): Promise<void> {
    const changed = [...typed.values()].filter((e) => {
      const line = lines.find((l) => l.path === e.path)
      const base = before.get(e.path)
      return e.sha !== undefined && !!line && line.sha !== e.sha && base !== undefined && !isMarker(base) && !e.unloaded
    })
    if (changed.length === 0) return
    const lineOf = (path: string) => lines.find((l) => l.path === path)!
    try {
      await this.#recallTexts(changed.map((e) => lineOf(e.path).sha))
      const missing = changed.filter((e) => this.#known.text(lineOf(e.path).sha) === undefined).map((e) => e.path)
      if (missing.length > 0) await this.#reading(() => this.#fetchTexts(missing, branch))
    } catch {
      return // the next load tries again
    }
    for (const e of changed) {
      const line = lineOf(e.path)
      const theirs = this.#known.text(line.sha)
      if (theirs === undefined) continue
      const merged = mergeObject(before.get(e.path)!, e.text, theirs)
      if (merged.unreadable) continue
      typed.set(e.path, makeEntry(e.path, merged.text, line.sha, theirs))
      const type = typeOf(typed.get(e.path)!)
      const fields = (type ? MODEL.types[type].fields : {}) as Record<string, { label: string }>
      const name = titleOf(typed.get(e.path)!)
      for (const { field, theirs: other } of merged.conflicts) {
        this.chat.push({ role: 'status', text: `„${name}“: Das Feld „${fields[field]?.label ?? field}“ wurde hier und in der Fassung verschieden geändert. Ich habe deinen Wert behalten. Dort stand: ${shownValue(other) || '(leer)'}` })
      }
      if (merged.taken.length > 0 && merged.conflicts.length === 0) this.chat.push({ role: 'status', text: `„${name}“ wurde mit der Änderung aus der Fassung zusammengeführt.` })
    }
  }

  /** The entry of a line of the index: read if its text is known (it was opened before), else as far as the index tells. */
  /** The parts of events in the older shape (`part_of`) in the submission that is worked on are brought into the shape of now (`parent`), and saved. */
  async #migrate(): Promise<void> {
    const from = this.branch
    if (from === undefined || !this.editable) return
    await this.ensure(this.entries.filter((e) => e.unloaded && typeOf(e) === 'event').map((e) => e.path))
    if (this.branch !== from) return
    const fixed = new Map<string, Entry>()
    for (const e of this.entries) {
      const text = e.unloaded ? undefined : migrated(e.text)
      if (text !== undefined) fixed.set(e.path, withText(e, text))
    }
    if (fixed.size === 0) return
    this.entries = this.entries.map((e) => fixed.get(e.path) ?? e)
    this.journal.info('Laden', `${fixed.size} Teile von Ereignissen: „part_of“ ist jetzt „parent“.`)
    await this.sync({ wait: false, only: new Set(fixed.keys()) })
  }

  #entryOf(line: Line): Entry {
    const text = this.#known.text(line.sha)
    return text === undefined ? makeStub(line) : makeEntry(line.path, text, line.sha)
  }

  /** What the maps of saved and base texts hold for the lines: the text if it is known, else the marker of its version. */
  #versions(lines: Line[]): Map<string, string> {
    return new Map(lines.map((l) => [l.path, this.#known.text(l.sha) ?? marker(l.sha)]))
  }

  /** The base the changes are measured against. */
  #takeBase(base: Listed): void {
    const lines = base.entries
    this.#baseLines = new Map(lines.map((l) => [l.path, l]))
    this.#base = this.#versions(lines)
  }

  /** Shows what was read of a branch before (no waiting; `load` follows with the current state). */
  #show(result: Listed): void {
    // The base the changes are measured against (as far as it was read: it is asked for again if it may have changed).
    const base = result.branch === null ? result : this.#known.base
    if (base && this.#base.size === 0) this.#takeBase(base)
    const loaded = result.entries
    this.#saved = this.#versions(loaded)
    this.entries = loaded.map((r) => this.#entryOf(r))
  }

  /**
   * Works on another submission (none: on a new draft). What is typed and not saved is asked about first (the screen shows the question
   * while `switching` is set, and answers it with `answerSwitch`); returns whether the switch was made.
   */
  async switchTo(branch: string | undefined, { force = false } = {}): Promise<boolean> {
    this.#picked = true
    if (branch === this.branch) return true
    if (!force && this.unsavedWork.length > 0) {
      this.switching = { branch }
      return false
    }
    this.switching = undefined
    this.branch = branch
    this.entries = []
    this.#saved = new Map()
    this.refused = []
    this.#wanted = ''
    this.#pristine.clear()
    this.#madeHere.clear()
    const seen = this.#known.recall(branch)
    if (seen) this.#show(seen)
    // What is known is right as long as the head is the same (the base: as long as nothing was heard of it); only the rest is asked for.
    const fresh = branch === undefined ? this.#baseKnown : this.#known.valid(branch, this.active?.head)
    // The details of the submission are shown at once (the main branch has none), with what is known; what GitHub says follows.
    const selecting = this.review.select(this.active?.number)
    // The entry that is open stays open (to compare it with the other version); the details of the submission open only with "Diffs".
    this.review.detailOpen = false
    if (!seen || !fresh || !this.#baseKnown) await this.load({ quiet: seen !== undefined, withBase: !this.#baseKnown, withBranch: !seen || !fresh })
    if (this.selectedPath && !this.entries.some((e) => e.path === this.selectedPath)) {
      this.selectedPath = undefined
    }
    await selecting
    return true
  }

  /** The answer to the question about what is not saved: save it (and switch if that worked), throw it away (and switch), or stay. */
  async answerSwitch(answer: 'save' | 'discard' | 'stay'): Promise<void> {
    const target = this.switching
    if (!target) return
    if (answer === 'stay') {
      this.switching = undefined
      return
    }
    if (answer === 'save' && !(await this.finish())) {
      this.switching = undefined // what is wrong is in `error`
      return
    }
    await this.switchTo(target.branch, { force: true })
  }

  /** The branch that was worked on is finished (accepted, closed): the base branch is shown, with what was typed still there. */
  async #backToBase(): Promise<void> {
    this.branch = undefined
    this.review.detailOpen = false
    await this.review.select(undefined)
    await this.load({ quiet: true })
    // An entry only the submission had is not there any more: none is open (the address would point to nothing).
    if (this.selectedPath && !this.entries.some((e) => e.path === this.selectedPath)) this.selectedPath = undefined
  }

  /** Opens an entry (or none). Returns when it is read: an entry that is known from the index only is read from the server first. */
  select(path: string | undefined): Promise<void> {
    this.selectedPath = path
    this.#dropPristine(path)
    this.refused = []
    return path ? this.ensure([path], true) : Promise.resolve()
  }

  /** Fetches the texts of entries (100 in a request) into the cache of versions. Returns what came, by path. */
  async #fetchTexts(paths: string[], branch: string | undefined): Promise<Map<string, RemoteEntry>> {
    const got = new Map<string, RemoteEntry>()
    const stored: { sha: string; text: string }[] = []
    for (let i = 0; i < paths.length; i += READ_BATCH) {
      for (const entry of await this.#api.read(paths.slice(i, i + READ_BATCH), branch)) {
        got.set(entry.path, entry)
        this.#known.keepText(entry.sha, entry.text)
        stored.push({ sha: entry.sha, text: entry.text })
      }
    }
    void this.#texts.put(stored).catch(() => undefined)
    if (paths.length > 0) this.#persist()
    return got
  }

  /** What is written on the pictures of entries that are not open, by the version of the entry: for the search. */
  written = $state.raw<ReadonlyMap<string, string>>(new Map())
  #readingWritten = false

  /** Reads the texts the search has not got yet: from the copy on this computer, what is not in it from the server. */
  async readWritten(): Promise<void> {
    if (this.#readingWritten) return
    this.#readingWritten = true
    try {
      // The list may change while this runs: until there is nothing left. A version that cannot be read is not asked for twice.
      const tried = new Set<string>()
      for (;;) {
        const user = this.user
        const branch = this.branch
        const todo = this.entries.filter((e) => e.unloaded && e.data?.written && e.sha && !this.written.has(e.sha) && !tried.has(e.sha)).slice(0, READ_BATCH)
        if (todo.length === 0) return
        for (const e of todo) tried.add(e.sha!)
        const texts = await this.#texts.get(todo.map((e) => e.sha!)).catch(() => new Map<string, string>())
        const missing = todo.filter((e) => !texts.has(e.sha!) && this.#known.text(e.sha!) === undefined).map((e) => e.path)
        if (missing.length > 0) await this.#reading(() => this.#fetchTexts(missing, branch))
        if (this.user !== user) return
        const next = new Map(this.written)
        for (const { sha } of todo) {
          const text = texts.get(sha!) ?? this.#known.text(sha!)
          if (text !== undefined) next.set(sha!, writtenIn(readObject(text)))
        }
        this.written = next
        await new Promise((resolve) => setTimeout(resolve)) // the typing goes first
      }
    } catch (error) {
      this.#fail(error)
    } finally {
      this.#readingWritten = false
    }
  }

  /** Brings the texts of these versions from the store on this computer into memory (what it does not have stays missing). */
  async #recallTexts(shas: string[]): Promise<void> {
    const wanted = [...new Set(shas)].filter((sha) => this.#known.text(sha) === undefined)
    if (wanted.length === 0) return
    try {
      for (const [sha, text] of await this.#texts.get(wanted)) this.#known.keepText(sha, text)
    } catch {
      // a store that cannot be read is as good as an empty one
    }
  }

  /**
   * Keeps a copy of all texts on this computer, in the background: what the store lacks comes from the bundle of CI (one download) and, if
   * that is not there or older, in blocks of a hundred. Whoever needs an entry now reads it on its own (`ensure`), independent of this.
   */
  async #mirror(): Promise<void> {
    const run = ++this.#mirrorRun
    const alive = () => run === this.#mirrorRun && !!this.user
    try {
      const have = await this.#texts.keys()
      const missing = new Map<string, { path: string; branch: string | undefined }>()
      const live = new Set<string>()
      for (const [i, group] of [this.#known.base?.entries ?? [], this.branch ? (this.#known.recall(this.branch)?.entries ?? []) : []].entries()) {
        for (const l of group) {
          live.add(l.sha)
          if (!have.has(l.sha) && !missing.has(l.sha)) missing.set(l.sha, { path: l.path, branch: i === 0 ? undefined : this.branch })
        }
      }
      // Old versions pile up with every change of the repository: they are dropped once there are many (they could be read again).
      const stale = live.size > 0 ? [...have].filter((sha) => !live.has(sha)) : []
      if (stale.length >= this.forgetFrom && alive()) await this.#texts.remove(stale)
      if (missing.size === 0 || !alive()) return
      if (missing.size > this.bundleFrom) await this.#fromBundle(missing, alive)
      const rest = [...missing.values()]
      for (const branch of new Set(rest.map((r) => r.branch))) {
        const paths = rest.filter((r) => r.branch === branch).map((r) => r.path)
        for (let i = 0; i < paths.length && alive(); i += READ_BATCH) {
          const got = await this.#api.read(paths.slice(i, i + READ_BATCH), branch)
          await this.#texts.put(got.map((e) => ({ sha: e.sha, text: e.text })))
        }
      }
    } catch {
      // the copy is a convenience: what is not in it is read when it is needed
    }
  }

  /** Reads the bundle and stores the texts of it that are missing (they leave `missing`). */
  async #fromBundle(missing: Map<string, unknown>, alive: () => boolean): Promise<void> {
    const body = await this.#api.bundle()
    if (!body) return
    const reader = body.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader()
    let pending = ''
    let batch: { sha: string; text: string }[] = []
    const flush = async () => {
      await this.#texts.put(batch)
      batch = []
    }
    const take = (line: string) => {
      if (!line) return
      const item = JSON.parse(line) as { sha?: string; text?: string }
      if (typeof item.sha === 'string' && typeof item.text === 'string' && missing.delete(item.sha)) batch.push({ sha: item.sha, text: item.text })
    }
    while (alive()) {
      const { done, value } = await reader.read()
      if (done) break
      pending += value
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) take(line)
      if (batch.length >= 500) await flush()
    }
    take(pending)
    await flush()
    await reader.cancel().catch(() => undefined)
  }

  /** Something is being read: the screen says so. */
  async #reading<T>(work: () => Promise<T>): Promise<T> {
    if (this.#reads++ === 0) this.#readHandle = this.busy.start('Liest Einträge')
    this.reading = true
    try {
      return await work()
    } finally {
      if (--this.#reads === 0) {
        this.reading = false
        this.#readHandle?.end()
      }
    }
  }

  /**
   * Reads the entries that are known from the index only, all in a few requests, together with what the base has of them, so that changes and
   * "take back" know both. Whoever needs the text of entries (to open, rename, delete or change them) calls this first.
   */
  async ensure(paths: string[], opening = false): Promise<void> {
    const todo = [...new Set(paths)].filter((p) => this.entries.find((e) => e.path === p)?.unloaded)
    if (todo.length === 0) return
    const shaOf = (p: string) => this.entries.find((e) => e.path === p)!.sha!
    await this.#recallTexts(todo.flatMap((p) => [shaOf(p), ...(isMarker(this.#base.get(p) ?? '') ? [this.#base.get(p)!.slice(1)] : [])]))
    const unknown = todo.filter((p) => this.#known.text(shaOf(p)) === undefined)
    // The base's version of an entry that differs from the branch's is read too.
    const baseMark = (p: string) => {
      const mark = this.#base.get(p)
      return mark !== undefined && isMarker(mark) && mark !== marker(shaOf(p)) ? mark : undefined
    }
    const baseUnknown = todo.filter((p) => {
      const mark = baseMark(p)
      return mark !== undefined && this.#known.text(mark.slice(1)) === undefined
    })
    if (opening) this.opening = true
    try {
      const own = unknown.length + baseUnknown.length > 0 ? await this.#reading(async () => ({ own: await this.#fetchTexts(unknown, this.branch), base: await this.#fetchTexts(baseUnknown, undefined) })) : { own: new Map<string, RemoteEntry>(), base: new Map() }
      const missing = unknown.find((p) => !own.own.has(p))
      if (missing) throw new Error(`Den Eintrag „${missing}“ gibt es nicht mehr. Lade die Einträge neu.`)
      for (const p of todo) this.#apply(p, own.own.get(p))
    } catch (error) {
      this.#fail(error)
    } finally {
      if (opening) this.opening = false
    }
  }

  /** Reads an entry with what renaming it touches: the entries below it and the ones that refer to it or to them. */
  async ensureAround(path: string): Promise<void> {
    await this.ensure([path])
    const entry = this.entries.find((e) => e.path === path)
    const type = entry && typeOf(entry)
    if (!entry || !type) return
    const below = MODEL.types[type].class === 'entity' ? this.entries.filter((e) => e.path.startsWith(`${MODEL.types[type].dir}/${idOf(entry)}/`)) : []
    const ids = new Set([idOf(entry), ...below.map(idOf)])
    await this.ensure([...below.map((e) => e.path), ...this.entries.filter((e) => refsIn(e).some((id) => ids.has(id))).map((e) => e.path)])
  }

  /** The entry takes the text that was read (and the base gets its text, if that is known). */
  #apply(path: string, fetched?: RemoteEntry): void {
    const stub = this.entries.find((e) => e.path === path)
    if (!stub?.unloaded || !stub.sha) return
    const text = fetched?.text ?? this.#known.text(stub.sha)
    if (text === undefined) return
    const mark = this.#base.get(path)
    if (mark !== undefined && isMarker(mark)) {
      const baseText = mark === marker(stub.sha) ? text : this.#known.text(mark.slice(1))
      if (baseText !== undefined) this.#base = new Map(this.#base).set(path, baseText)
    }
    const read = makeEntry(path, text, fetched?.sha ?? stub.sha)
    for (const originals of this.#originals) if (!originals.has(path)) originals.set(path, read)
    this.entries = this.entries.map((e) => (e.path === path ? read : e))
    if (this.#saved.get(path) === marker(stub.sha)) this.#saved = new Map(this.#saved).set(path, text)
  }

  /** The texts the base has of these entries (the ones it has not read yet are fetched, together). */
  async #readBases(paths: string[]): Promise<void> {
    const marked = (p: string) => {
      const mark = this.#base.get(p)
      return mark !== undefined && isMarker(mark) ? mark : undefined
    }
    await this.#recallTexts(paths.flatMap((p) => marked(p)?.slice(1) ?? []))
    const need = paths.filter((p) => {
      const mark = marked(p)
      return mark !== undefined && this.#known.text(mark.slice(1)) === undefined
    })
    try {
      if (need.length > 0) await this.#reading(() => this.#fetchTexts(need, undefined))
    } catch (error) {
      this.#fail(error)
    }
    for (const p of paths) {
      const mark = marked(p)
      const text = mark === undefined ? undefined : this.#known.text(mark.slice(1))
      if (text !== undefined) this.#base = new Map(this.#base).set(p, text)
    }
  }

  /** New entries with a placeholder for a name, as long as nothing was changed: texts as they were made, by path. */
  #pristine = new Map<string, string>()

  /** A new entry that was left again without a change is not wanted: it goes (the one that is chosen now stays). */
  #dropPristine(keep: string | undefined): void {
    const gone = this.entries.filter((e) => e.path !== keep && this.#pristine.get(e.path) === e.text && !this.#saved.has(e.path))
    if (gone.length === 0) return
    this.entries = this.entries.filter((e) => !gone.includes(e))
    for (const e of gone) this.#pristine.delete(e.path)
  }

  /** Replaces the text of the open entry (typed in the YAML, or made by a field). */
  edit(text: string): void {
    if (!this.editable) return
    this.entries = this.entries.map((e) => (e.path === this.selectedPath ? withText(e, text) : e))
    this.refused = []
  }

  /** Whether a new entry still has the placeholder name and nothing else was changed. */
  isUntouched(path: string): boolean {
    return this.#pristine.get(path) === this.entries.find((e) => e.path === path)?.text
  }

  /** Whether the entry was never saved (made here, not in the draft or the database yet). */
  isNew(path: string): boolean {
    return !this.#saved.has(path)
  }

  /** Makes a new entry and opens it. Its id is a new ULID; `parent` is what it is made in, `of` what a new folder holds. */
  create(type: EntryType, label: string, options: { parent?: string; kind?: string; of?: string; placeholder?: boolean } = {}): void {
    if (!this.editable) throw new Error(this.readonlyReason)
    let entry = newEntry(type, label, { parent: options.parent, kind: options.kind, of: options.of })
    // With a placeholder, the label only stands in for the name for now; the name field starts empty.
    if (options.placeholder) {
      entry = withText(entry, withValues(entry, { [nameFieldOf(type)]: undefined }))
    }
    this.entries = [...this.entries, entry]
    if (options.placeholder) this.#pristine.set(entry.path, entry.text)
    this.select(entry.path)
  }

  /** The entries made on the fly (by a field, by Auto) rather than from the "+" of the tree: they stay in the tree while they are open. */
  readonly #madeHere = new Set<string>()
  wasMadeHere(path: string): boolean {
    return this.#madeHere.has(path)
  }

  /** Makes a new entry without opening it (a reference field created it on the fly); only its name is set, the rest stays empty. Returns its id. */
  make(type: EntryType, label: string, options: { parent?: string; of?: string; kind?: string } = {}): string {
    if (!this.editable) throw new Error(this.readonlyReason)
    const entry = newEntry(type, label, { parent: options.parent, of: options.of, kind: options.kind })
    this.#madeHere.add(entry.path)
    this.entries = [...this.entries, entry]
    return idOf(entry)
  }

  // --- writing ---

  /** The name of the draft: what the person made of it, or the one of the day, numbered if the name is used. */
  #nameForNew(login: string): string {
    const taken = (candidate: string) => this.submissions.some((c) => c.branch === submissionBranch(login, candidate) && c.state !== 'merged' && c.state !== 'closed')
    const wanted = this.#wanted.trim()
    if (wanted) return wanted
    const base = defaultName(this.user?.name || login)
    let name = base
    for (let n = 2; taken(name); n++) name = `${base} (${n})`
    return name
  }

  /**
   * Writes what is not saved to the active submission as ONE commit (which makes the submission with its pull request if there is none
   * yet): the entries that are new or changed, and the ones that are gone (with `only`, just those of these paths). With `wait` it returns when that is done on the server and
   * says whether it worked. Without, it returns as soon as what was typed counts as saved here: the commit follows in the background,
   * and if it fails, that is taken back (the entries are unsaved again, `error` says why).
   */
  async sync({ wait = true, only, withForm = false }: { wait?: boolean; only?: ReadonlySet<string>; withForm?: boolean } = {}): Promise<boolean> {
    // A save is on its way (or waits to be tried again): what comes in now goes out with the next one, all of it in one commit.
    if (!wait && !only && (this.#pending > 0 || this.#retryTimer)) {
      this.#saveAgain = true
      return true
    }
    if (wait) {
      this.#cancelRetry()
      await this.#queue
    }
    const job = this.#plan(only, withForm)
    if (job === 'refused') return false
    if (job === 'none') {
      if (!only) this.saveFailed = false
      return true
    }
    job.quick = !wait
    const run = this.#enqueue(job)
    return wait ? run : true
  }

  #claim(): void {
    if (this.#pending++ === 0) this.#saveHandle = this.busy.start('Speichert')
    this.saving = true
  }

  /** Puts a save into the queue: they are sent one after the other. */
  #enqueue(job: Job): Promise<boolean> {
    this.#claim()
    const run = this.#queue.then(() => this.#commit(job))
    this.#queue = run.then(
      () => this.#followUps(),
      () => this.#followUps(),
    )
    return run
  }

  /** What came in while a save was on its way is saved next, all in one commit (again and again, as long as more comes in). */
  async #followUps(): Promise<void> {
    while (this.#saveAgain && !this.#retryTimer) {
      this.#saveAgain = false
      const job = this.#plan()
      if (job === 'none' || job === 'refused') return
      job.quick = true
      this.#claim()
      await this.#commit(job)
    }
  }

  #cancelRetry(): void {
    clearTimeout(this.#retryTimer)
    this.#retryTimer = undefined
  }

  /** A save failed: what is retryable (network, server errors, limits) is tried again with growing pauses, together with what came in meanwhile. */
  #failedSave(error: unknown): void {
    this.saveFailed = true
    const status = error instanceof ApiError ? error.status : undefined
    const retryable = !(error instanceof SignedOut) && (status === undefined || status >= 500 || status === 403 || status === 429 || status === 408)
    if (!retryable || this.#retryTimer) return
    const pause = RETRY_PAUSES[Math.min(this.#failures, RETRY_PAUSES.length - 1)]
    this.#failures++
    this.journal.warn('Speichern', `Neuer Versuch in ${Math.round(pause / 1000)} s.`)
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined
      this.#saveAgain = false
      void this.sync({ wait: false })
    }, pause)
  }

  /** The lists are read again once nothing has been saved for a moment (not after each save of a burst). */
  #refreshSoon(): void {
    clearTimeout(this.#refreshTimer)
    this.#refreshTimer = setTimeout(() => {
      if (this.#pending > 0 || this.#retryTimer) return this.#refreshSoon()
      void Promise.all([this.loadSubmissions(), this.review.news(), ...(this.#baseKnown ? [] : [this.load({ quiet: true })])]).catch(() => undefined)
    }, REFRESH_QUIET)
  }

  /** The submission a save goes to: the active one, or the one that is made with the save (which then is the active one). */
  #submissionRef(): SubmissionRef {
    if (this.active) return { branch: this.active.branch, name: this.active.name }
    // The branch was made by an earlier save, but GitHub has no pull request for it yet (it did not differ from the base).
    if (this.branch !== undefined) return { branch: this.branch, name: this.#named || this.#wanted.trim() || defaultName(this.user?.name || this.user?.login) }
    return this.#newRef()
  }

  /** A submission that is not there yet. */
  #newRef(): SubmissionRef {
    const name = this.#nameForNew(this.user!.login)
    this.#named = name
    return { branch: submissionBranch(this.user!.login, name), name }
  }

  /** What a save writes, and what the editor looks like once it counts as saved. 'none': nothing to write; 'refused': it cannot be written (`error` says why). */
  #plan(only?: ReadonlySet<string>, withForm = false): Job | 'none' | 'refused' {
    if (!this.editable) return 'refused'
    // What is changed in the open form is only saved by the form itself (finish).
    const writes = this.entries.filter((e) => this.#saved.get(e.path) !== e.text && (!only || only.has(e.path)) && (withForm || e.path !== this.formPath))
    const removals = [...this.#saved.keys()].filter((p) => !this.entries.some((e) => e.path === p) && (!only || only.has(p)))
    if (writes.length === 0 && removals.length === 0) return 'none'
    const bad = writes.find((e) => !e.data)
    if (bad) {
      this.select(bad.path)
      this.error = `Das YAML von „${shownTitle(bad)}“ ist kaputt, so lässt es sich nicht speichern.`
      return 'refused'
    }
    const direct = this.straight
    if (direct) {
      // Nobody looks at it before it is in the base branch: it has to be complete.
      const open = writes.flatMap((e) => validateEntryYaml(e.text).filter((i) => !i.warning).slice(0, 1).map((issue) => ({ entry: e, issue })))[0]
      if (open) {
        this.error = `„${shownTitle(open.entry)}“ ist noch nicht vollständig: ${describeIssue(open.entry, open.issue)}`
        return 'refused'
      }
    }
    const count = writes.length + removals.length
    const job: Job = {
      writes: writes.map((e) => ({ path: e.path, text: e.text })),
      removals,
      ref: direct ? { branch: '', name: '' } : this.#submissionRef(),
      made: !direct && this.branch === undefined,
      before: this.#saved,
      ...(direct ? { direct, from: this.#known.base?.commit, message: count > 1 ? `${count} Einträge` : writes[0] ? titleOf(writes[0]) : `${this.#baseLines.get(removals[0]!)?.title ?? 'Eintrag'} gelöscht` } : {}),
    }
    const branch = direct ? undefined : job.ref.branch
    for (const w of job.writes) this.#inFlight.set(w.path, { text: w.text, from: this.#saved.get(w.path) })
    for (const p of removals) this.#inFlightGone.add(p)
    this.error = undefined
    this.refused = []
    this.branch = branch
    // From now on the texts count as written here: a reload while the save is on its way must not bring back older ones (no version known yet).
    for (const w of job.writes) this.#committed.set(w.path, { sha: undefined, text: w.text, at: Date.now(), branch })
    for (const p of removals) this.#deleted.set(p, { at: Date.now(), branch })
    if (job.made) this.#hold(job.ref)
    if (only || (!withForm && this.formPath !== undefined)) {
      // Only these are counted as saved; what else is unsaved stays so (the open form's entry, for one).
      const next = new Map(this.#saved)
      for (const w of job.writes) next.set(w.path, w.text)
      for (const p of removals) next.delete(p)
      this.#saved = next
      const written = new Set(job.writes.map((w) => w.path))
      this.entries = this.entries.map((e) => (e.unloaded || !written.has(e.path) ? e : { ...e, saved: e.text, sha: 'saved' }))
    } else {
      this.#saved = texts(this.entries)
      this.entries = this.entries.map((e) => (e.unloaded ? e : { ...e, saved: e.text, sha: 'saved' }))
    }
    this.#wanted = ''
    return job
  }

  /** Sends a job straight into the base branch. If somebody else changed one of its entries since, it becomes a job for a submission; returns the names of its entries then. */
  async #straight(job: Job): Promise<{ commit?: string } | undefined> {
    const saw: Record<string, string | null> = {}
    for (const path of [...job.writes.map((w) => w.path), ...job.removals]) {
      const text = job.before?.get(path)
      saw[path] = text === undefined ? null : isMarker(text) ? text.slice(1) : await storedSha(path, text)
    }
    try {
      return await this.#api.direct(job.writes, job.removals, saw, job.message)
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 412) throw error
      return undefined
    }
  }

  /** What was meant for the base branch goes into a submission that starts where the texts were read, so that nothing of anybody else is written over. */
  #turnAside(job: Job): void {
    const first = this.#instead === undefined
    const ref = (this.#instead ??= this.#newRef())
    job.direct = false
    job.ref = ref
    job.made = first
    for (const w of job.writes) {
      const held = this.#committed.get(w.path)
      if (held) this.#committed.set(w.path, { ...held, branch: ref.branch })
    }
    for (const p of job.removals) if (this.#deleted.has(p)) this.#deleted.set(p, { at: Date.now(), branch: ref.branch })
    if (!first || this.branch !== undefined) return
    this.branch = ref.branch
    this.#hold(ref)
  }

  /** Shows the submission that the first save makes at once: its card is there while the branch and the pull request are made. */
  #hold(ref: SubmissionRef): void {
    this.#held = ref.branch
    const mine: Submission = { number: PENDING, name: ref.name, branch: ref.branch, author: this.user!.login, state: 'draft', url: '', updated: new Date().toISOString(), head: '' }
    this.submissions = [...this.submissions.filter((c) => c.number !== PENDING), mine]
    void this.review.select(PENDING)
  }

  /** The first save did not work out: the card that was shown for it goes away. */
  #release(): void {
    this.#held = undefined
    if (this.submissions.some((c) => c.number === PENDING)) this.submissions = this.submissions.filter((c) => c.number !== PENDING)
    if (this.review.selected === PENDING) void this.review.select(undefined)
  }

  /** Entries that have files wait until these are uploaded and on the list (nothing refers to a file that is not there). */
  async #filesReady(texts: string[]): Promise<void> {
    const mine = () => this.staged.filter((s) => s.sha256 && !s.registered && texts.some((t) => t.includes(s.sha256!)))
    for (const until = Date.now() + 15 * 60_000; mine().some((s) => !s.error) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 200))
    const broken = mine()
    if (broken.length > 0) throw new Error(`${broken.map((s) => s.name).join(', ')} ${broken.length === 1 ? 'ist' : 'sind'} noch nicht hochgeladen${broken[0].error ? `: ${broken[0].error}` : ''}. Gespeichert wird, wenn die Datei da ist.`)
  }

  /** Sends what `#plan` made to the server. If that fails, the entries are unsaved again. */
  async #commit(job: Job): Promise<boolean> {
    let pull: number | undefined
    let aside = false
    try {
      const texts = job.writes.map((w) => w.text)
      if (this.staged.some((s) => s.sha256 && !s.registered && texts.some((t) => t.includes(s.sha256!)))) await this.#filesReady(texts)
      // A submission the server has and that is open: its head commit and number are known, so the server needs no look-up before the commit.
      if (job.direct && this.#instead) this.#turnAside(job)
      const straight = job.direct ? await this.#straight(job) : undefined
      if (job.direct && !straight) {
        this.#turnAside(job)
        aside = true
      }
      const seen = this.submissions.find((c) => c.branch === job.ref.branch && isOpen(c) && c.number !== PENDING)
      const head = seen && (this.#heads.get(job.ref.branch) ?? seen.head)
      const result: { pull?: number; commit?: string } = straight ?? (await this.#api.commit(job.writes, job.removals, job.ref, aside ? undefined : job.message, seen && head ? { head, pull: seen.number } : undefined, job.made ? job.from : undefined))
      pull = result.pull
      if (result.commit) {
        this.#own = [...this.#own, result.commit].slice(-500)
        if (!job.direct) this.#heads.set(job.ref.branch, result.commit)
      }
      const at = Date.now()
      for (const w of job.writes) {
        const sha = await storedSha(w.path, w.text).catch(() => undefined)
        if (sha) this.#known.keepText(sha, w.text) // the next list names it by this version: it need not be read
        const now = this.#committed.get(w.path)
        if (now?.text === w.text) this.#committed.set(w.path, { sha, text: w.text, at, branch: job.direct ? undefined : job.ref.branch })
      }
      if (job.direct) this.#baseHas(job)
      else this.#known.forget(job.ref.branch)
      this.journal.info('Speichern', `${job.writes.length + job.removals.length} ${job.writes.length + job.removals.length === 1 ? 'Eintrag' : 'Einträge'} gespeichert${result.commit ? ` (${result.commit.slice(0, 7)})` : ''}.`)
      this.#failures = 0
      this.saveFailed = false
    } catch (error) {
      this.#failedSave(error)
      this.journal.critical('Speichern', `Fehlgeschlagen: ${error instanceof Error ? error.message : String(error)} ${job.writes.length + job.removals.length} ${job.writes.length + job.removals.length === 1 ? 'Eintrag bleibt' : 'Einträge bleiben'} ungespeichert.`)
      for (const w of job.writes) if (this.#committed.get(w.path)?.text === w.text) this.#committed.delete(w.path)
      for (const p of job.removals) this.#deleted.delete(p)
      if (job.made) this.#release()
      const before = job.before
      if (job.undo) job.undo()
      else if (before) this.#rollback(job, before)
      if (error instanceof ApiError && error.issues.length > 0) this.refused = error.issues
      this.#fail(error)
      return false
    } finally {
      // Confirmed, or unsaved again (then it is typed text again): either way it is not "on its way" any more.
      for (const w of job.writes) if (this.#inFlight.get(w.path)?.text === w.text) this.#inFlight.delete(w.path)
      for (const p of job.removals) this.#inFlightGone.delete(p)
      this.rememberUnsaved()
      this.#savesDone++
      if (--this.#pending === 0) {
        this.saving = false
        this.#instead = undefined
        this.#saveHandle?.end()
      }
    }
    if (job.made) this.#held = undefined
    if (aside) {
      const what = job.writes.length + job.removals.length > 1 ? 'Einer der Einträge' : `„${this.#nameOf(job.writes[0]?.path ?? job.removals[0]!)}“`
      this.busy.start('Direkt speichern').fail(`${what} wurde inzwischen von jemand anderem geändert. Deine Änderung liegt in der Fassung „${job.ref.name}“.`)
    }
    this.#releaseSaved(job.writes.map((w) => w.path))
    // The submission that the first save made is the one worked on: its details are the ones kept up to date. The server told its number, so
    // the list and the details are read together.
    const own = job.made && pull !== undefined && this.branch === job.ref.branch
    // The details of the open submission are read again (a save that is not the first changes them, and what GitHub told before is old).
    if (job.quick && !job.made) this.#refreshSoon()
    else if (job.direct) await this.load({ quiet: true })
    else {
      await Promise.all([this.loadSubmissions(), own ? this.review.select(pull) : this.review.news()])
      if (job.made && !own && this.active) await this.review.select(this.active.number)
    }
    await this.#closeIfEmpty()
    return true
  }

  #nameOf(path: string): string {
    const entry = this.entries.find((e) => e.path === path)
    return entry ? shownTitle(entry) : (this.#baseLines.get(path)?.title ?? 'Der Eintrag')
  }

  /** The base branch has what was saved straight into it: it is no change any more. Its list is read again soon. */
  #baseHas(job: Job): void {
    const base = new Map(this.#base)
    for (const w of job.writes) base.set(w.path, w.text)
    for (const p of job.removals) base.delete(p)
    this.#base = base
    this.#baseKnown = false
  }

  /**
   * A save did not work: its entries are unsaved again, and only these. `before` is what counted as saved before the job was planned, which
   * can include what an earlier job of the queue had claimed, so everything else keeps the state it has now (that job takes back its own).
   */
  #rollback(job: Job, before: Map<string, string>): void {
    const text = new Map(job.writes.map((w) => [w.path, w.text]))
    // A path that a later save claimed again is not touched.
    const mine = new Set([...text.keys(), ...job.removals].filter((p) => (text.has(p) ? this.#saved.get(p) === text.get(p) : !this.#saved.has(p))))
    const next = new Map(this.#saved)
    for (const p of mine) {
      if (before.has(p)) next.set(p, before.get(p)!)
      else next.delete(p)
    }
    this.#saved = next
    this.entries = this.entries.map((e) => (e.unloaded || !mine.has(e.path) ? e : before.has(e.path) ? { ...e, saved: before.get(e.path)! } : { ...e, sha: e.sha === 'saved' ? undefined : e.sha }))
  }

  /** Files that an object has taken leave the list once that object is saved in the submission (the reference is on GitHub then). */
  #releaseSaved(paths: string[]): void {
    const ids = new Set(this.entries.filter((e) => paths.includes(e.path)).map((e) => idOf(e)))
    const done = this.staged.filter((s) => s.object && s.sha256 && ids.has(s.object))
    if (done.length === 0) return
    this.staged = this.staged.filter((s) => !done.includes(s))
    this.picked = this.picked.filter((id) => !done.some((s) => s.id === id))
    void this.#change({ release: done.map((s) => s.sha256!) }).catch((error) => this.#fail(error))
  }

  /** A draft that does not differ from the base any more (everything was taken back) has no use: it is closed. */
  async #closeIfEmpty(): Promise<void> {
    const draft = this.draft
    if (!draft || this.changes.length > 0) return
    try {
      await this.#api.close(draft.number)
      this.#saved = new Map(this.#base)
      this.branch = undefined
      await this.loadSubmissions()
    } catch (error) {
      this.#fail(error)
    }
  }

  /**
   * The person is done with the open entry: the addresses below a place that was renamed follow its name, and what is typed is saved.
   * Returns whether that worked; if not, `error` says why. The id and the file never follow the name.
   */
  async finish(_confirm?: unknown, options: { wait?: boolean; sync?: boolean } = {}): Promise<boolean> {
    this.#nameIfMissing()
    if (this.editable && this.selected) await this.#renameAddresses(this.selected)
    const offer = await this.#offerNews()
    if (offer === 'abort') return false
    const news = offer
    // `sync: false`: the caller saves everything together afterwards.
    if (options.sync === false) return true
    const saved = await this.sync({ ...options, withForm: true })
    if (saved && news) this.select(news)
    return saved
  }

  /** The question whether a news item is made for the change to an event that is being saved; `answer` is how the person replied. */
  newsOffer = $state.raw<{ name: string; lines: string[]; answer: (yes: boolean | 'abort') => void }>()
  /** The changes that were answered with no (by entry and what changed): saving again does not ask again. */
  readonly #newsAsked = new Set<string>()

  #today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())

  /** What changed in an event against the main version (what the readers know); an event that is not there yet is measured against an empty one. */
  #changesOf(entry: Entry): EventChange[] {
    if (typeOf(entry) !== 'event' || !entry.data) return []
    const was = this.#base.get(entry.path)
    if (was !== undefined && isMarker(was)) return []
    const before = was !== undefined ? makeEntry(entry.path, was).data : this.isNew(entry.path) ? { type: 'event' } : undefined
    return before ? eventChanges(before, entry.data, this.#today()) : []
  }

  /** What there is to report about an event: its changes against the main version, else what it announces as it stands. */
  newsChangesOf(entry: Entry): EventChange[] {
    if (typeOf(entry) !== 'event' || !entry.data) return []
    const changes = this.#changesOf(entry)
    return changes.length > 0 ? changes : eventStanding(entry.data, this.#today())
  }

  #newsDraft(entry: Entry, changes: EventChange[]): NewsDraft | undefined {
    return newsOf(titleOf(entry).trim(), changes, (id) => {
      const place = this.entries.find((e) => idOf(e) === id)
      return place ? titleOf(place) : id
    })
  }

  /** A news item about the event with this text (as it is, or with articles put in) that is there already. */
  #newsMade(entry: Entry, draft: NewsDraft): Entry | undefined {
    const body = draft.paragraphs.join('\n\n')
    const eventId = idOf(entry)
    return this.entries.find((e) => typeOf(e) === 'content' && valuesOf(e.data, 'about').includes(eventId) && keepsText(body, (e.data!.text as { body?: string } | undefined)?.body?.trim() ?? ''))
  }

  /**
   * The folder of news (the subtype `news`). Without one, a folder of contents named "Neuigkeiten" becomes it; without that, it is made at the top.
   */
  async #newsFolder(): Promise<Entry> {
    const folders = this.entries.filter((e) => typeOf(e) === 'folder' && e.data?.of === 'content')
    const found = folders.find((e) => e.data?.subtype === 'news')
    if (found) return found
    const named = folders.find((e) => titleOf(e).trim().toLowerCase() === 'neuigkeiten')
    // The entries are read when they are needed: the text of this one may not be there yet.
    if (named) await this.ensure([named.path])
    const current = named ? this.entries.find((e) => e.path === named.path)! : undefined
    const folder = current ?? newEntry('folder', 'Neuigkeiten', { of: 'content' })
    const result = setField(folder.text, 'subtype', 'news', undefined)
    const adopted = result.ok ? withText(folder, result.text) : folder
    this.entries = current ? this.entries.map((e) => (e.path === current.path ? adopted : e)) : [...this.entries, adopted]
    return adopted
  }

  /** Makes the content in the folder of news (about the event, published now); the sentences get their little words from a small model first. Returns its path. */
  async #makeNewsEntry(entry: Entry, draft: NewsDraft): Promise<string> {
    const paragraphs = await this.#phrased(draft.paragraphs)
    const folder = await this.#newsFolder()
    const made = newEntry('content', draft.title, { parent: idOf(folder), kind: 'news' })
    let text = made.text
    for (const [field, value] of [['about', [{ value: idOf(entry) }]]] as const) {
      const result = setField(text, field, value, undefined)
      if (result.ok) text = result.text
    }
    text = setText(text, 'body', paragraphs.join('\n\n'))
    this.entries = [...this.entries, withText(made, text)]
    this.journal.info('Neuigkeit', `„${draft.title}“ angelegt.`)
    return made.path
  }

  /**
   * A news item for an event, made at once (button, chat): from its changes in this draft, else from what it announces as it stands. `movedFrom`
   * (the old start, as said) makes a move of the date to come when there is no change to read it from. One that is there already is selected.
   */
  async makeNews(path?: string, movedFrom?: string): Promise<{ path?: string; problem?: string }> {
    const entry = path ? this.entries.find((e) => e.path === path) : this.selected
    if (!entry || typeOf(entry) !== 'event' || !entry.data) return { problem: 'Das ist kein Ereignis.' }
    if (!this.editable) return { problem: 'Die Fassung lässt sich nicht ändern.' }
    let changes = this.newsChangesOf(entry)
    if (movedFrom && this.#changesOf(entry).length === 0) {
      const next = eventStanding(entry.data, this.#today()).find((c) => c.kind === 'added')
      if (next && next.kind === 'added') changes = [{ kind: 'moved', from: movedFrom, to: next.start }]
    }
    const draft = this.#newsDraft(entry, changes)
    if (!draft) return { problem: 'Es gibt keinen kommenden Termin, über den sich berichten ließe.' }
    const there = this.#newsMade(entry, draft)
    const made = there ? there.path : await this.#makeNewsEntry(entry, draft)
    this.select(made)
    return { path: made }
  }

  /**
   * A date of the open event that moved or is cancelled, or a place that was exchanged (measured against the main version: what the readers
   * know) is news: the person is asked, and a content with the changes in words is made in the folder "Neuigkeiten". Returns its path.
   */
  async #offerNews(): Promise<string | 'abort' | undefined> {
    const entry = this.selected
    if (!entry || !this.editable || typeOf(entry) !== 'event' || !entry.data) return
    // A programme item that gets its date is no news of its own (a feast has many); one that moves or is cancelled is.
    const part = hostOf(entry, (id) => this.entries.find((e) => idOf(e) === id)) !== undefined
    const changes = this.#changesOf(entry).filter((c) => !part || c.kind !== 'added')
    if (changes.length === 0) return
    const asked = `${entry.path}\0${JSON.stringify(changes)}`
    if (this.#newsAsked.has(asked)) return
    const draft = this.#newsDraft(entry, changes)
    if (!draft) return
    // Made already (and still there): saving again does not make it twice. One that was deleted is asked for again.
    if (this.#newsMade(entry, draft)) return
    const yes = await new Promise<boolean | 'abort'>((resolve) => {
      this.newsOffer = { name: titleOf(entry).trim(), lines: draft.paragraphs.map(plainNews), answer: (value) => { this.newsOffer = undefined; resolve(value) } }
    })
    if (yes === 'abort') return 'abort' // nothing is saved, the form stays as it is
    if (!yes) {
      this.#newsAsked.add(asked) // said no: the same change is not asked about again
      return
    }
    return this.#makeNewsEntry(entry, draft)
  }

  async #phrased(texts: string[]): Promise<string[]> {
    const agent = this.#agent
    if (!agent?.phrase) {
      this.journal.info('Neuigkeit', 'Umformulieren: dieser Server kann das nicht, der Text bleibt.')
      return texts
    }
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), 4000)
    try {
      const done = await agent.phrase(texts, stop.signal)
      const kept = done.length === texts.length && done.every((t, i) => keepsText(texts[i], t))
      if (kept) this.journal.info('Neuigkeit', done.some((t, i) => t !== texts[i]) ? 'Umformuliert: Artikel und Präpositionen ergänzt.' : 'Umformulieren: das Modell hat nichts ergänzt.')
      else this.journal.info('Neuigkeit', `Umformulieren: die Antwort ändert mehr als Artikel und Präpositionen, der Text bleibt. Antwort: ${done.join(' | ')}`)
      return kept ? done : texts
    } catch (error) {
      this.journal.info('Neuigkeit', `Umformulieren fehlgeschlagen, der Text bleibt: ${error instanceof Error ? error.message : String(error)}`)
      return texts
    } finally {
      clearTimeout(timer)
    }
  }

  /** The open entry is new, has other changes but no name: it gets one ("Neu: Ort 1") instead of being refused. */
  #nameIfMissing(): void {
    const entry = this.selected
    const type = entry && typeOf(entry)
    if (!entry || !type || !this.editable || !this.isNew(entry.path) || this.isUntouched(entry.path)) return
    if (calledOf(entry)?.trim()) return
    const label = MODEL.types[type].label
    const taken = new Set(this.entries.filter((e) => typeOf(e) === type).map((e) => titleOf(e)))
    let n = 1
    while (taken.has(`Neu: ${label} ${n}`)) n++
    const named = withText(entry, withTitle(entry, `Neu: ${label} ${n}`))
    this.entries = this.entries.map((e) => (e.path === entry.path ? named : e))
  }

  /** The entries that lie in an entry, however deep (by `parent`). */
  #below(id: string): Entry[] {
    const found = new Set<string>([id])
    const out: Entry[] = []
    for (let grew = true; grew; ) {
      grew = false
      for (const e of this.entries) {
        if (!found.has(idOf(e)) && found.has(parentIdOf(e) ?? '')) {
          found.add(idOf(e))
          out.push(e)
          grew = true
        }
      }
    }
    return out
  }

  /** A place with another name than the saved one: the addresses below it that carry its old name follow (see `planAddresses`). */
  async #renameAddresses(entry: Entry): Promise<void> {
    if (typeOf(entry) !== 'place') return
    const saved = this.#saved.get(entry.path)
    const oldName = saved === undefined ? undefined : nameOf(readObject(saved))
    if (oldName === undefined || oldName === nameOf(entry.data)) return
    await this.ensure(this.#below(idOf(entry)).filter((e) => e.unloaded).map((e) => e.path))
    const changed = new Map(planAddresses(entry, oldName, this.entries).map((c) => [c.before.path, c.after]))
    if (changed.size > 0) this.entries = this.entries.map((e) => changed.get(e.path) ?? e)
  }

  /**
   * Makes sure that the list of the base branch is the one of its newest commit. Who refers to an entry is found in that list: if the main version moved
   * on and no message about it reached this editor (a connection that was lost, a page that slept), a reference would be missed and left behind.
   * Asked for before what takes entries away or makes them one.
   */
  async #currentBase(): Promise<void> {
    // The entry that is changed shows the work, and its buttons wait (a second click would do it twice).
    if (this.#changers++ === 0) this.changing = true
    const handle = this.busy.start('Prüft Verweise')
    try {
      const now = await this.#api.index(undefined)
      if (now.commit === this.#known.base?.commit) return
      this.#baseKnown = false
      await this.load({ quiet: true })
    } catch (error) {
      if (error instanceof SignedOut) this.signedOut()
      // else: the operation goes on with what is known; the check afterwards (`#dangling`) still holds
    } finally {
      handle.end()
      if (--this.#changers === 0) this.changing = false
    }
  }
  /** Entries are about to be taken away or made one, and the newest list of the main version is asked for first. */
  changing = $state(false)
  #changers = 0

  /** The entries (apart from those that are gone) that still refer to one of the ids: what must not be left behind when entries are taken away. */
  #dangling(entries: Entry[], goneIds: string[]): Entry[] {
    return entries.filter((e) => refsIn(e).some((id) => goneIds.includes(id)))
  }

  /** Deletes the open entry (saved at once, unless it was never saved). */
  async remove(): Promise<boolean> {
    if (!this.selected || !this.editable) return false
    await this.#currentBase()
    const entry = this.selected
    if (!entry) return false
    await this.ensure(this.#referrers(entry))
    // The references to it go with it (they are changes of their own, which show in the list).
    const cleaned = new Map(planRemoval(entry, this.entries).map((c) => [c.before.path, c.after]))
    const next = this.entries.filter((e) => e.path !== entry.path).map((e) => cleaned.get(e.path) ?? e)
    const left = this.#dangling(next, [idOf(entry)])
    if (left.length > 0) {
      this.error = `„${titleOf(entry)}“ wird noch verwendet (${left.length === 1 ? titleOf(left[0]!) : `${left.length} Einträge`}) und wurde nicht gelöscht.`
      return false
    }
    this.entries = next
    this.select(undefined)
    return this.sync({ wait: false })
  }

  /** The other entries that are the same thing as this one: same type and name (and for a place the same place above), or a place of a like name at the same address. See core/src/unique.ts. */
  duplicatesOf(entry: Entry): Entry[] {
    return this.duplicateGroups.find((g) => g.some((e) => e.path === entry.path))?.filter((e) => e.path !== entry.path) ?? []
  }

  /** The groups as they were last worked out, for the entries as `#duplicateKey` tells them apart: not worked out again for every keystroke. */
  #duplicates: { key: string; groups: Entry[][] } | undefined

  /** The entries that exist more than once, in groups. In a group the entry that stays comes first: the one most others refer to, then the one that lies in a place, then the older one. */
  get duplicateGroups(): Entry[][] {
    // Only what decides who is the same thing counts: typing in other fields does not change the groups.
    let key = ''
    for (const e of this.entries) {
      const d = e.data
      key += d ? `${e.path}\u0000${d.id ?? ''}\u0000${d.type ?? ''}\u0000${nameOf(d) ?? ''}\u0000${d.parent ?? ''}\u0000${d.address ?? ''}\u0001` : `${e.path}\u0001`
    }
    if (this.#duplicates?.key === key) return this.#duplicates.groups
    const groups = this.#duplicateGroupsNow()
    this.#duplicates = { key, groups }
    return groups
  }

  #duplicateGroupsNow(): Entry[][] {
    const withData = this.entries.filter((e): e is Entry & { data: Record<string, unknown> } => e.data !== undefined)
    const refs = new Map<string, number>()
    for (const e of this.entries) for (const id of refsIn(e)) refs.set(id, (refs.get(id) ?? 0) + 1)
    const weight = (e: Entry) => refs.get(idOf(e)) ?? 0
    return duplicateGroups(withData)
      .map((g) => [...g.members].sort((a, b) => weight(b) - weight(a) || Number(!!parentIdOf(b)) - Number(!!parentIdOf(a)) || idOf(a).localeCompare(idOf(b))) as Entry[])
      .sort((a, b) => titleOf(a[0]).localeCompare(titleOf(b[0]), 'de'))
  }

  /** The accounts that may belong to a person of the entities (see `accountMatches`). */
  accountMatches = $derived(accountMatches(this.entries))

  /** The account belongs to this person (saved at once). */
  connectAccount(path: string, person: string): Promise<boolean> {
    return this.#changeAccount(path, (entry) => setValue(entry, 'person', 'string', person))
  }

  /** The account belongs to somebody else than this person: it is not asked again (saved at once). */
  distinguishAccount(path: string, person: string): Promise<boolean> {
    return this.#changeAccount(path, (entry) => setValue(entry, 'other_persons', 'ref', [...((entry.data?.other_persons as string[] | undefined) ?? []), person]))
  }

  async #changeAccount(path: string, change: (entry: Entry) => string): Promise<boolean> {
    if (!this.editable) return false
    await this.#currentBase()
    await this.ensure([path])
    const entry = this.entries.find((e) => e.path === path)
    if (!entry?.data || entry.unloaded) return false
    const text = change(entry)
    this.entries = this.entries.map((e) => (e.path === path ? withText(e, text) : e))
    return this.sync({ wait: false })
  }

  /**
   * Makes the entries at `gonePaths` one with the entry at `keepPath`: what they refer to and what refers to them leads to the one that stays, what only
   * they have is taken over, and they are deleted. Saved at once.
   */
  async mergeInto(keepPath: string, gonePaths: string[]): Promise<boolean> {
    if (!this.editable) return false
    await this.#currentBase()
    if (!(await this.#combine(keepPath, gonePaths))) return false
    if (this.selected && gonePaths.includes(this.selected.path)) this.select(keepPath)
    return this.sync({ wait: false })
  }

  /**
   * The merge itself, without saving. What was below the entries that went is now below the one that stays, and if it was there twice (same type and
   * name) it is merged as well, all the way down.
   */
  async #combine(keepPath: string, gonePaths: string[]): Promise<boolean> {
    this.#duplicates = undefined // the references change, and with them who is kept
    if (gonePaths.length === 0 || gonePaths.includes(keepPath)) return false
    const find = (path: string) => this.entries.find((e) => e.path === path)
    const first = [keepPath, ...gonePaths].map(find)
    if (first.some((e) => !e)) return false
    await this.ensure([keepPath, ...gonePaths, ...first.flatMap((e) => (e && e !== find(keepPath) ? this.#referrers(e) : []))])
    const keep = find(keepPath)!
    const gone = gonePaths.map((p) => find(p)!)
    const goneIds = gone.map((e) => idOf(e))
    const keepId = idOf(keep)
    let keepText = keep.text
    for (const g of gone) keepText = absorb(keepText, g.text)
    const changed = new Map<string, string>()
    for (const e of this.entries) {
      if (gonePaths.includes(e.path) || !e.data) continue
      let text = e.path === keepPath ? keepText : e.text
      for (const id of goneIds) text = replaceRefs(text, id, keepId)
      if (text !== e.text) changed.set(e.path, text)
    }
    const next = this.entries.filter((e) => !gonePaths.includes(e.path)).map((e) => (changed.has(e.path) ? withText(e, changed.get(e.path)!) : e))
    // Nothing may be left that refers to an entry that goes: that would be a reference that leads nowhere.
    const left = this.#dangling(next, goneIds)
    if (left.length > 0) {
      this.error = `Zusammenführen abgebrochen: ${left.length === 1 ? `„${titleOf(left[0]!)}“ verweist` : `${left.length} Einträge verweisen`} noch auf einen Eintrag, der wegfällt.`
      return false
    }
    this.entries = next
    for (const group of this.duplicateGroups.filter((g) => g.every((e) => parentIdOf(e) === keepId))) {
      await this.#combine(group[0].path, group.slice(1).map((e) => e.path))
    }
    return true
  }

  /** The references that lead to no entry, by the id they name: who refers to it. Not a reason to refuse anything, a problem to resolve. */
  get danglingRefs(): { id: string; referrers: Entry[] }[] {
    if (this.loading) return []
    const known = new Set(this.entries.map((e) => idOf(e)))
    const missing = new Map<string, Entry[]>()
    for (const e of this.entries) for (const id of refsIn(e)) if (!known.has(id)) missing.set(id, [...(missing.get(id) ?? []), e])
    return [...missing].map(([id, referrers]) => ({ id, referrers })).sort((a, b) => titleOf(a.referrers[0]!).localeCompare(titleOf(b.referrers[0]!), 'de'))
  }

  /** Takes the references to an entry that does not exist out of the entries that name it (saved at once). */
  async dropReference(id: string): Promise<boolean> {
    if (!this.editable) return false
    await this.#currentBase()
    await this.ensure(this.entries.filter((e) => refsIn(e).includes(id)).map((e) => e.path))
    const changed = new Map(planRemovalOf(id, undefined, this.entries).map((c) => [c.before.path, c.after]))
    if (changed.size === 0) return false
    this.entries = this.entries.map((e) => changed.get(e.path) ?? e)
    return this.sync({ wait: false })
  }

  /** How many other entries refer to an entry (deleting it takes the references out of them). */
  referencesTo(path: string): number {
    const entry = this.entries.find((e) => e.path === path)
    return entry ? this.#referrers(entry).length : 0
  }

  /** The paths of the other entries that refer to an entry (the index knows that without reading them). */
  #referrers(entry: Entry): string[] {
    const id = idOf(entry)
    return this.entries.filter((e) => e !== entry && refsIn(e).includes(id)).map((e) => e.path)
  }

  /** Takes a change back (and saves that): a new entry disappears, a changed one is as the base has it, a deleted one is there again. */
  async discard(path: string): Promise<void> {
    if (!this.editable) return
    if (!this.entries.some((e) => e.path === path)) {
      await this.#readBases([path])
      const text = this.#base.get(path)
      if (text !== undefined && !isMarker(text)) {
        const restored = makeEntry(path, text, 'base')
        // The references that were taken out with it come back too (where nothing else was changed in them since).
        const id = idOf(restored)
        const referring = [...this.#baseLines.values()].filter((l) => l.refs?.includes(id)).map((l) => l.path)
        await this.ensure(referring)
        await this.#readBases(referring)
        const others = referring.flatMap((p) => (isMarker(this.#base.get(p)) ? [] : [makeEntry(p, this.#base.get(p)!, 'base')]))
        const back = new Map(planRemoval(restored, others).map((c) => [c.before.path, c]))
        this.entries = [...this.entries, restored].map((e) => {
          const c = back.get(e.path)
          return c && c.after.text === e.text ? withText(e, c.before.text) : e
        })
      }
    } else if (!this.#base.has(path)) {
      this.entries = this.entries.filter((e) => e.path !== path)
      if (this.selectedPath === path) this.select(undefined)
    } else {
      await this.#readBases([path])
      const text = this.#base.get(path)
      if (text !== undefined && !isMarker(text)) this.entries = this.entries.map((e) => (e.path === path ? withText(e, text) : e))
    }
    this.refused = []
    await this.sync()
  }

  /** Takes back what is typed in the open entry and was not saved . */
  revert(): void {
    const path = this.selectedPath
    if (!path || !this.editable) return
    const kept = this.#saved.get(path)
    if (kept === undefined) {
      this.entries = this.entries.filter((e) => e.path !== path)
      this.select(undefined)
    } else if (!isMarker(kept)) this.entries = this.entries.map((e) => (e.path === path ? withText(e, kept) : e))
    this.refused = []
  }

  /**
   * Something is dropped on a place or a folder in the tree: its `parent` changes, nothing else (the id and the file stay, so nothing that refers to it
   * changes). A house that is named after its street ("Niedernstraße 3") is named after the new one, and its address, if it was made from
   * the name, is made again. Done and saved at once, or nothing is changed. Returns what went wrong, in words.
   */
  async move(path: string, move: ParentMove): Promise<string | undefined> {
    return this.moveMany([{ path, move }])
  }

  /**
   * Moves several entries at once: they are in their new places in the list at once, and all of them are saved together as ONE commit
   * in the background (if that fails, they are unsaved again and `error` says why). Returns what went wrong, in words.
   */
  async moveMany(moves: { path: string; move: ParentMove }[]): Promise<string | undefined> {
    if (!this.editable) return this.readonlyReason
    const paths = new Set(moves.map((m) => m.path))
    await this.ensure([...paths])
    const moved = new Map<string, Entry>()
    for (const { path, move } of moves) {
      const entry = this.entries.find((e) => e.path === path)
      if (entry?.data) moved.set(path, this.#movedTo(entry, move))
    }
    if (moved.size === 0) return undefined
    this.entries = this.entries.map((e) => moved.get(e.path) ?? e)
    this.refused = []
    // Only the moved entries are saved: what is open elsewhere stays as it is.
    if (await this.sync({ wait: false, only: paths })) return undefined
    const message = this.error ?? 'Der Eintrag konnte nicht verschoben werden.'
    this.error = undefined
    return message
  }

  /** The entry as it is after it was moved: its parent, and for a house the name and the address that follow the new street. */
  #movedTo(entry: Entry, move: ParentMove): Entry {
    const change = (e: Entry, field: string, value: unknown): Entry => withText(e, setValue(e, field, 'ref', value))
    let moved = change(entry, 'parent', move.parent)
    if (typeOf(entry) === 'place' && entry.data) {
      const before = this.entries.find((e) => idOf(e) === parentIdOf(entry))
      const holder = this.entries.find((e) => idOf(e) === move.parent)
      const addressBefore = autoAddress(entry, this.entries)
      const name = nameOf(entry.data) ?? ''
      const oldName = nameOf(before?.data)
      const newName = nameOf(holder?.data)
      const text = (e: Entry, field: string, value: string): Entry => withText(e, setValue(e, field, 'string', value))
      if (entry.data.kind === 'building' && oldName && newName && name.startsWith(`${oldName} `) && /^\d/.test(name.slice(oldName.length + 1))) moved = withText(moved, withTitle(moved, `${newName} ${name.slice(oldName.length + 1)}`))
      const made = autoAddress(moved, this.entries.map((e) => (e.path === entry.path ? moved : e)))
      const have = entry.data.address
      if (made !== undefined && (!have || have === addressBefore)) moved = text(moved, 'address', made)
    }
    return moved
  }

  // --- the draft as a submission ---

  /** The name of the draft changed (the person left the field): the pull request gets it, or the draft will when it is made. */
  async rename(name: string): Promise<void> {
    const named = name.replace(/\s+/g, ' ').trim()
    if (!named) return
    const active = this.active
    if (!active || !isOpen(active)) {
      this.#wanted = named
      this.direct = false // a name is for a submission
      return
    }
    if (named === active.name) return
    // The new name shows at once; a refusal puts the old one back and says so in the header.
    const before = active.name
    const call = (to: string) => (this.submissions = this.submissions.map((c) => (c.number === active.number ? { ...c, name: to } : c)))
    call(named)
    const handle = this.busy.start(`Benennt „${named}“`)
    try {
      await this.#api.rename(active.number, named)
      handle.end()
      await this.loadSubmissions()
    } catch (error) {
      call(before)
      if (error instanceof SignedOut) {
        handle.end()
        this.signedOut()
      } else handle.fail((error as Error).message, () => void this.rename(named))
    }
  }

  /** The drafts that are being proposed right now: they show as proposed before the server says so. */
  readonly #proposing = new SvelteSet<number>()
  /** The draft that is accepted at once: proposing and merging are one work, from the click to the end. */
  accepting = $state<number>()

  /**
   * Work is done on this submission, so its card shows the running bar and its buttons wait: it is being made on the server (the first
   * save), proposed, accepted, closed or brought up to date.
   */
  working(number: number): boolean {
    return number === PENDING || this.#proposing.has(number) || this.accepting === number || this.review.actingOn === number || (this.updating && this.active?.number === number)
  }

  /**
   * The submission is proposed: it is not a draft any more, and the team may accept it. It shows as proposed at once; saving what is typed
   * and telling GitHub follow (listed in the header; a failure puts it back and says so there). `within`: the work it is the beginning of. Returns whether it worked.
   */
  async submit(within?: { handle: Handle; again: () => void }): Promise<boolean> {
    // A draft that is not on the server yet is made first (the button waits for that; the chat may ask before).
    if ((!this.draft || this.draft.number === PENDING) && !(await this.sync())) return false
    const draft = this.draft
    if (!draft || draft.number === PENDING) return false
    const number = draft.number
    const mark = (state: 'draft' | 'submitted') => (this.submissions = this.submissions.map((c) => (c.number === number ? { ...c, state } : c)))
    this.#proposing.add(number)
    mark('submitted')
    const handle = within?.handle ?? this.busy.start(`Schlägt „${draft.name}“ vor`, { steps: ['Speichert', 'Vorschlagen'] })
    const undo = (message: string) => {
      this.#proposing.delete(number)
      mark('draft')
      handle.fail(message, within?.again ?? (() => void this.submit()))
      return false
    }
    try {
      if (!(await this.sync())) return undo(this.error ?? 'Nicht alle Einträge sind gespeichert.')
      handle.step(1)
      await this.#api.submit(number)
      this.#proposing.delete(number)
      await this.loadSubmissions()
      // It stays the one that is worked on (it is not a draft any more). Its details open only with "Diffs".
      await this.review.select(number)
      if (!within) handle.end()
      return true
    } catch (error) {
      if (error instanceof SignedOut) {
        this.#proposing.delete(number)
        mark('draft')
        handle.end()
        this.signedOut()
        return false
      }
      return undo((error as Error).message)
    }
  }

  /** Proposes the draft and accepts it at once, without waiting for the team: both steps in one. Returns whether it worked (a failed accept leaves it proposed). */
  async acceptNow(): Promise<boolean> {
    const draft = this.draft
    if (!draft || draft.number === PENDING || this.working(draft.number)) return false
    const number = draft.number
    this.accepting = number
    const handle = this.busy.start(`Übernimmt „${draft.name}“`, { steps: ['Speichert', 'Vorschlagen', 'Zusammenführen', 'Hauptfassung laden'] })
    try {
      if (!(await this.submit({ handle, again: () => void this.acceptNow() }))) return false
      return await this.review.act('merge', number, { handle, first: 2 })
    } finally {
      this.accepting = undefined
    }
  }

  /** A submission was accepted (here or elsewhere): the base branch changed, and the changes shown are the difference to it. */
  async accepted(submission: Submission): Promise<void> {
    this.#known.forget(submission.branch)
    this.#baseKnown = false
    if (submission.branch === this.branch) await this.#backToBase()
    else await this.load({ quiet: true })
  }

  /** Works on a submission that is not finished (somebody else's too). Returns whether the switch was made (see `switchTo`). */
  work(submission: Submission): Promise<boolean> {
    return this.switchTo(submission.branch)
  }

  /** News from the server (or the clock): what changed is asked for again. Without details everything is. */
  news(news?: News): Promise<void> {
    return this.#heardNow([news])
  }

  /** What the live connection heard in the last moment: taken together, so that a burst (a CI run sends several) is read once. */
  #heard: (News | undefined)[] = []
  #hearing: ReturnType<typeof setTimeout> | undefined

  #hear(news?: News): void {
    this.#heard.push(news)
    this.#hearing ??= setTimeout(() => {
      this.#hearing = undefined
      const heard = this.#heard.splice(0)
      void this.#heardNow(heard)
    }, NEWS_GATHER_MS)
  }

  async #heardNow(items: (News | undefined)[]): Promise<void> {
    if (!this.user) return
    // what this editor wrote itself: it knows
    const list = items.filter((news) => !(news?.head && this.#own.includes(news.head)))
    if (list.length === 0) return
    for (const news of list) if (news) this.journal.info('Laden', `Meldung ${news.type}${news.head ? ` ${news.head.slice(0, 7)}` : ''}: nicht von hier, Liste wird neu gelesen.`)
    // Only how checks stand: the detail of that submission is read again, nothing else.
    if (list.every((news) => news?.type === 'checks')) {
      for (const branch of new Set(list.map((news) => news!.branch))) await this.review.news({ type: 'checks', branch })
      return
    }
    for (const news of list) if (news?.branch !== undefined && news.type !== 'checks') this.#known.forget(news.branch)
    // Heard of the base (or of everything): it is read again; what is known of the branches stays right (a branch does not change with the base).
    const base = list.some((news) => !news || news.type === 'push')
    if (base) this.#baseKnown = false
    await this.loadSubmissions()
    // The detail is read once: for everything if the base changed, else for the news about the open one (if there is any).
    const about = base
      ? { type: 'push' as const }
      : list.find((news) => (news!.type === 'checks' ? news!.branch === this.review.submission?.branch : news!.number === undefined || news!.number === this.review.selected))
    if (about) await this.review.news(about)
    // The base changed (somebody's submission was accepted), or the submission that is worked on did: its entries are asked for again.
    const mine = list.some((news) => news?.type === 'pull' && (news.branch !== undefined ? news.branch === this.branch : news.number !== undefined && news.number === this.active?.number))
    if (base || mine) await this.load({ quiet: true, withBase: base })
    void this.#warm()
  }

  /** What the base branch changed that the submission cannot take over by itself, to be decided by the person (see `bringUpToDate`). */
  conflicts = $state.raw<TreeConflict[]>([])
  /** The branch is being brought up to date right now. */
  updating = $state(false)

  /**
   * Brings the submission that is worked on up to date with the base branch: what only one side changed is taken, what both changed is merged
   * by field, the references to entries that are gone are taken out. A decision that is needed is in `conflicts`; with `answers` (by the key
   * of each conflict) the call is made again and goes through.
   */
  async bringUpToDate(answers: Record<string, Choice> = {}): Promise<void> {
    const active = this.active
    if (!active || active.number === PENDING || !this.editable || this.updating) return
    this.updating = true
    this.review.error = ''
    // The card shows the work, the header its steps; a failure shows at the card and in the header, with "Nochmal".
    const handle = this.busy.start(`Aktualisiert „${active.name}“`, { steps: ['Speichert', 'Hauptfassung übernehmen', 'Laden'] })
    const again = () => void this.bringUpToDate(answers)
    try {
      if (!(await this.sync())) {
        handle.fail(this.error ?? 'Nicht alle Einträge sind gespeichert.', again)
        return
      }
      handle.step(1)
      const result = await this.#api.update(active.number, answers)
      this.conflicts = result.state === 'conflicts' ? result.conflicts : []
      handle.step(2)
      if (result.state === 'current') this.journal.info('Fassung', 'Die Fassung hat schon alles aus der Hauptfassung.')
      if (result.state === 'updated') {
        this.journal.info('Fassung', `Stand der Hauptfassung übernommen${result.merged > 0 ? ` (${result.merged} ${result.merged === 1 ? 'Eintrag' : 'Einträge'} zusammengeführt)` : ''}${result.cleaned > 0 ? `, Verweise auf gelöschte Einträge entfernt in ${result.cleaned}` : ''}.`)
        await this.reload()
      } else if (result.state === 'current') await this.review.news()
      // GitHub works out again whether the branch can be merged only when it is asked, and may still answer with the old state for a moment: asked again a few times.
      for (let again = 0; again < 3 && this.review.conflict; again++) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        await this.review.news()
      }
      handle.end()
    } catch (error) {
      if (error instanceof SignedOut) {
        handle.end()
        this.signedOut()
      } else {
        this.review.error = (error as Error).message
        handle.fail(this.review.error, again)
      }
    } finally {
      this.updating = false
    }
  }

  /** The person asked for everything again. */
  async reload(): Promise<void> {
    await Promise.all([this.loadSubmissions(), this.load(), this.review.news()])
  }

  /** Listens to the server, and asks it now and then while the connection is not there. */
  startLive(): void {
    if (this.#listener) return
    this.#listener = this.#api.listen(
      (news) => this.#hear(news),
      (open) => (this.liveOpen = open),
      (message) => this.#team(message),
    )
    this.#listener.say(this.#doing())
    void this.loadActivity()
    this.#poll = setInterval(() => {
      if (!this.liveOpen && (typeof document === 'undefined' || document.visibilityState === 'visible')) void this.news()
    }, POLL_MS)
    if (typeof document !== 'undefined') {
      const back = () => {
        if (document.visibilityState === 'visible') {
          this.#listener?.nudge()
          void this.news()
        }
      }
      const online = () => this.#listener?.nudge()
      document.addEventListener('visibilitychange', back)
      window.addEventListener('online', online)
      this.#stopWatching = () => {
        document.removeEventListener('visibilitychange', back)
        window.removeEventListener('online', online)
      }
    }
  }

  /** What the person works on, as the others see it. */
  #doing(): Doing {
    return { branch: this.branch, path: this.selectedPath }
  }

  /** Tells the hub what the person works on (the hub tells the others only when it changes, or now and then). */
  reportPresence(): void {
    this.#listener?.say(this.#doing())
  }

  #team(message: TeamMessage): void {
    if (message.type === 'presence') this.present = message.users
    else if (!this.activity.some((e) => e.id === message.event.id)) {
      // A line that grew is the same line with a new id: the old one goes.
      const e = message.event
      const rest = this.activity.filter((o) => !(o.kind === e.kind && o.actor === e.actor && o.branch === e.branch && o.at === e.at))
      this.activity = [e, ...rest]
    }
  }

  async loadActivity(): Promise<void> {
    try {
      const { events, seen } = await this.#api.activity()
      this.activity = events
      this.activitySeen = seen
    } catch {
      // the stream is not needed to work
    }
  }

  /** The person has read everything there is. */
  async markActivitySeen(): Promise<void> {
    const newest = this.activity[0]?.id
    if (!newest || newest <= this.activitySeen) return
    this.activitySeen = newest
    await this.#api.seen(newest).catch(() => undefined)
  }

  stopLive(): void {
    this.#cancelRetry()
    clearTimeout(this.#refreshTimer)
    this.#listener?.stop()
    this.#listener = undefined
    clearInterval(this.#poll)
    clearTimeout(this.#hearing)
    this.#hearing = undefined
    this.#heard = []
    this.#stopWatching?.()
    this.#stopWatching = undefined
    this.liveOpen = false
  }

  async logout(): Promise<void> {
    this.stopLive()
    await this.#api.logout().catch(() => undefined)
    this.signedOut()
  }

  signedOut(): void {
    this.stopLive()
    clearTimeout(this.#saveTimer)
    this.#mirrorRun++
    this.#known.clear()
    this.#baseKnown = false
    this.#viewReady = false
    this.started = false
    try {
      localStorage.removeItem(VIEW_KEY)
    } catch {
      // no storage
    }
    void this.#store.clear().catch(() => undefined)
    this.user = null
    this.written = new Map()
    this.entries = []
    this.#saved = new Map()
    this.#base = new Map()
    this.#baseLines = new Map()
    this.submissions = []
    this.staged = []
    this.picked = []
    this.branch = undefined
    this.direct = false
    this.switching = undefined
    this.#picked = false
    this.select(undefined)
  }

  // --- what is known ---

  /** The known state is kept in the store a moment after the last change (not at every one). */
  #persist(): void {
    if (!this.user) return
    clearTimeout(this.#saveTimer)
    this.#saveTimer = setTimeout(() => {
      if (this.user) void this.#store.save(this.#known.snapshot(this.user)).catch(() => undefined)
    }, 500)
  }

  /**
   * The open submissions that are not known (or not any more) are read in the background, two at a time, so that opening one needs
   * no waiting. What goes wrong here is not shown: it is read again when the submission is opened.
   */
  async #warm(): Promise<void> {
    if (this.#warming) {
      this.#warmAgain = true
      return
    }
    this.#warming = true
    try {
      do {
        this.#warmAgain = false
        if (!this.user || !this.#known.base) return
        const todo = this.submissions.filter((c) => isOpen(c) && c.branch !== this.branch && !this.#known.valid(c.branch, c.head))
        let next = 0
        const work = async () => {
          while (next < todo.length && this.user) {
            const c = todo[next++]
            try {
              const [result, comments] = await Promise.all([this.#api.index(c.branch), this.#api.comments(c.number)])
              if (!this.user) return
              if (result.exists) this.#known.setBranch(c.branch, result, c.head)
              this.#known.comments.set(c.number, comments)
              this.#persist()
            } catch {
              // read again when it is opened
            }
          }
        }
        await Promise.all([work(), work()])
      } while (this.#warmAgain)
    } finally {
      this.#warming = false
    }
  }

  /** What the active submission does to the entries, worked out here: the base against what the branch has (saved). */
  #activeItems = $derived.by<{ number: number; items: SubmissionItem[] } | undefined>(() => {
    const active = this.active
    if (!active || active.branch !== this.branch || this.loading || !this.#known.base) return undefined
    const base = this.#base
    const saved = this.#saved
    const items: SubmissionItem[] = []
    for (const path of [...new Set([...base.keys(), ...saved.keys()])].sort()) {
      const was = base.get(path)
      const is = saved.get(path)
      if (was === is) continue
      items.push({ path, kind: was === undefined ? 'added' : is === undefined ? 'removed' : 'modified', ...(was !== undefined ? { before: was } : {}), ...(is !== undefined ? { after: is } : {}) })
    }
    // An entry that was not read has no text to show: the review asks the server for those.
    if (items.some((i) => isMarker(i.before) || isMarker(i.after))) return undefined
    return { number: active.number, items }
  })

  /** For the review: the changes of a submission, if the workspace has its entries. */
  items(number: number): SubmissionItem[] | undefined {
    const found = this.#activeItems
    return found?.number === number ? found.items : undefined
  }

  kept(number: number): Comment[] | undefined {
    return this.#known.comments.get(number)
  }

  keep(number: number, comments: Comment[]): void {
    this.#known.comments.set(number, comments)
    this.#persist()
  }

  // --- the assistant ---

  /** The entities with their id and name: what the assistant sets references to. */
  #entityIndex(): IndexEntry[] {
    return this.entries.flatMap((e) => {
      const type = typeOf(e)
      return type && MODEL.types[type].class === 'entity' ? [{ id: idOf(e), type, name: titleOf(e) }] : []
    })
  }

  /** What is going on, as the assistant gets to know it. */
  #appState(): AppState {
    const own = this.active?.number
    return {
      viewing: this.active && this.active.author !== this.user?.login ? this.active.name : null,
      draft: this.active ? { name: this.active.name, state: this.active.state } : null,
      unsaved: this.dirty.map((e) => e.path),
      changes: this.changes.length,
      marked: this.marked.length > 1 ? this.marked.flatMap((p) => { const e = this.entries.find((x) => x.path === p); return e ? [{ path: p, title: titleOf(e) }] : [] }).slice(0, 200) : undefined,
      correction: this.labeling.focused ? { path: this.labeling.focused.path, title: this.labeling.focused.current.title } : null,
      files: this.stagedTarget.flatMap((s) => (s.entry ? [{ name: s.name, mime: String(s.entry.mime ?? ''), bytes: Number(s.entry.bytes ?? 0), width: Number(s.entry.width) || undefined, height: Number(s.entry.height) || undefined, ...s.exif }] : [])),
      submissions: this.submissions
        .filter((c) => c.number !== own && (c.state === 'submitted' || c.state === 'draft'))
        .slice(0, 60)
        .map((c) => ({ number: c.number, name: c.name, author: c.author, state: c.state })),
    }
  }

  /** Replaces the text of an entry (the assistant's changes; like typing it). */
  setTextOf(path: string, text: string): void {
    this.entries = this.entries.map((e) => (e.path === path ? withText(e, text) : e))
    this.refused = []
  }

  /**
   * The person wrote to the assistant. It answers with calls, which are carried out (see chat.ts). If it only looked things up, it is
   * asked again with the answers, up to a few rounds. Changes to entries are unsaved ("Fertig" saves them); what is hard to take back
   * waits for the person's button.
   */
  async send(message: string): Promise<void> {
    const text = message.trim()
    if (!text || this.thinking) return
    // What was done is part of the conversation (it is told in the log, the chat only says "Erledigt."): a request that was carried out is done.
    const history = this.chat
      .flatMap((m): { role: 'user' | 'assistant'; text: string }[] =>
        m.role === 'user' || m.role === 'assistant'
          ? [{ role: m.role, text: m.text }]
          : m.did
            ? [{ role: 'assistant', text: `Erledigt: ${m.did}`.slice(0, 600) }]
            : m.problem
              ? [{ role: 'assistant', text: `Nicht ausgeführt: ${m.text}`.slice(0, 300) }]
              : [],
      )
      .slice(-20)
    this.chat.push({ role: 'user', text })
    if (!this.#agent) {
      this.chat.push({ role: 'status', text: 'Der Chat ist hier nicht eingerichtet.' })
      return
    }
    this.thinking = true
    const trail: TrailStep[] = []
    // How the entries were before this answer: "Rückgängig" brings them back, and only what the answer changed is saved afterwards.
    const start = this.editable ? this.snapshot() : undefined
    const textsBefore = new Map(this.entries.map((e) => [e.path, e.text]))
    const created: string[] = []
    let retries = 0
    let changed = false
    const did: string[] = []
    let said: ChatMessage | undefined
    try {
      await this.#awaitUploads()
      for (let step = 0; step < MAX_STEPS; step++) {
        const open = this.selected
        const seen = new Map(this.entries.map((e) => [e.path, e.text] as const))
        const calls = await this.#agent.respond({
          message: text,
          entry: open ? { path: open.path, id: idOf(open), text: open.text } : null,
          index: this.#entityIndex(),
          app: this.#appState(),
          history,
          // Only the newest round keeps its picture (the request would grow with every round).
          trail: trail.map((s, i) => (i === trail.length - 1 ? s : { ...s, results: s.results.map(({ id, text }) => ({ id, text })) })),
        })
        const outcome = await carryOut(calls, open?.path, this, seen)
        // "Erledigt." once for the whole answer (it can take several rounds), the words of all of them are kept for the conversation.
        did.push(...outcome.log)
        created.push(...outcome.created)
        for (const m of outcome.messages) {
          if (m.text === 'Erledigt.' && !m.undo && said) continue
          this.chat.push(m)
          if (m.text === 'Erledigt.' && !said) said = this.chat.at(-1)
        }
        const time = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        this.log.push(...outcome.log.map((text) => ({ time, text })))
        if (outcome.log.length > 0) changed = true
        // What was changed is looked at in the Fassung: no form is opened, the entry is shown as it is.
        if (outcome.show && outcome.show !== this.selectedPath && this.entries.some((e) => e.path === outcome.show)) void this.select(outcome.show)
        // A call that did not work is told to the assistant (twice at most), so that it can make it right.
        if (!outcome.more && !(outcome.retry && retries++ < 2)) return
        const ids = calls.map((c, i) => c.id ?? `call_${step}_${i}`)
        trail.push({
          calls: calls.map((call, i) => (call.tool === 'lookup' ? { id: ids[i], tool: call.name, input: call.input } : { id: ids[i], tool: call.tool, input: (({ id: _id, tool: _tool, ...rest }) => rest)(call) })),
          results: outcome.results.map((result, i) => ({ id: ids[i], text: result, ...(outcome.images[i] ? { image: outcome.images[i] } : {}) })),
        })
      }
      this.chat.push({ role: 'status', text: 'Das war mir zu viel Hin und Her. Sag mir bitte genauer, was ich tun soll.' })
    } catch (error) {
      if (error instanceof SignedOut) this.#fail(error)
      this.chat.push({ role: 'status', text: `Das hat nicht geklappt: ${(error as Error).message}` })
    } finally {
      this.thinking = false
      if (said && did.length > 0) said.did = did.join(' ')
      // What the assistant changed is saved at once (into the submission; "Rückgängig" saves again): it is looked at there.
      if (changed && this.editable) {
        // Only what the answer changed is saved: what is still being typed elsewhere, or is not valid yet, stays as it is.
        const only = new Set<string>()
        for (const e of this.entries) if (textsBefore.get(e.path) !== e.text) only.add(e.path)
        for (const path of textsBefore.keys()) if (!this.entries.some((e) => e.path === path)) only.add(path)
        const after = this.snapshot()
        if (said && !said.undo && start) {
          said.undo = {
            state: 'open',
            run: async () => {
              if (!this.unchangedSince(after)) return 'Seitdem wurde weiter geändert; ich nehme nichts zurück.'
              return (await this.restore(start)) ? 'Zurückgenommen.' : this.error || 'Das hat nicht geklappt.'
            },
          }
        }
        void this.sync({ only }).then((saved) => {
          if (!saved) this.chat.push({ role: 'status', text: `Gespeichert werden konnte nicht: ${this.error ?? 'Das hat nicht geklappt.'}`, problem: true })
        })
      }
    }
  }

  /** Files that are on their way (uploaded, registered) when a message is sent: the assistant is asked when they are there (or failed). */
  async #awaitUploads(): Promise<void> {
    const pending = () => this.staged.filter((s) => !s.entry && !s.error && this.picked.includes(s.id))
    const ids = new Set(pending().map((s) => s.id))
    if (ids.size === 0) return
    const note: ChatMessage = { role: 'status', text: '' }
    this.chat.push(note)
    const shown = this.chat.at(-1)!
    for (const until = Date.now() + 10 * 60_000; Date.now() < until; ) {
      const left = pending().filter((s) => ids.has(s.id)).length
      if (left === 0) break
      shown.text = `Wartet auf ${left} ${left === 1 ? 'Datei' : 'Dateien'}`
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    this.chat = this.chat.filter((m) => m !== shown)
  }

  /** The entries that are read while a snapshot is taken: they are read with the text they had before anything changed them. */
  #originals: Map<string, Entry>[] = []

  /**
   * The entries as they are now to bring them back after a change of the assistant. Entries that are not read yet
   * are kept as they get read from now on, with their original text.
   */
  snapshot(): Snapshot {
    const originals = new Map<string, Entry>()
    // Several snapshots can be open at once (one for the answer, one for each deletion in it): all of them get the originals.
    this.#originals = [...this.#originals, originals].slice(-8)
    return { entries: this.entries, originals }
  }

  /**
   * Whether nothing was changed since the snapshot: same entries, same texts. An entry that was not read at the time (or is not now) is
   * left out: reading it changes nothing.
   */
  unchangedSince(snapshot: { entries: Entry[] }): boolean {
    const before = new Map(snapshot.entries.map((e) => [e.path, e]))
    if (before.size !== this.entries.length) return false
    return this.entries.every((e) => {
      const was = before.get(e.path)
      return was !== undefined && (was.unloaded || e.unloaded || was.text === e.text)
    })
  }

  /** A small copy of the picture of an object, to show the assistant (undefined: no picture, or it could not be loaded). */
  async pictureOf(path: string): Promise<{ mime: string; data: string } | undefined> {
    const base = this.user?.files
    const entry = this.entries.find((e) => e.path === path)
    const file = Array.isArray(entry?.data?.files) ? (entry!.data!.files as Record<string, unknown>[])[0] : undefined
    const url = base && file ? bucketPreview(file as never, base) : undefined
    return url ? shrink(url, 1024, this.#agent?.picture?.bind(this.#agent)).catch(() => undefined) : undefined
  }

  /** Whether the helper can change texts as asked (the Worker can). */
  get canRewrite(): boolean {
    return !!this.#agent?.rewrite
  }

  /**
   * Changes one text field of entries as asked, without looking at the pictures: the texts go to the helper in blocks, what comes back is
   * entered (and saved in the background). A text that was changed meanwhile is left as it is. Returns how many entries changed.
   */
  async rewriteTexts(field: 'title' | 'caption' | 'alt' | 'description', instruction: string, paths: string[]): Promise<{ changed: number; problem?: string }> {
    const agent = this.#agent
    if (!agent?.rewrite) return { changed: 0, problem: 'Das Umschreiben steht hier nicht zur Verfügung.' }
    if (!this.editable) return { changed: 0, problem: 'Diese Fassung kann nicht geändert werden.' }
    await this.ensure(paths)
    const nameOf = (e: Entry) => (field === 'title' ? nameFieldOf(typeOf(e) ?? 'object') : field)
    const textOf = (e: Entry) => (field === 'title' ? titleOf(e) : typeof e.data?.[field] === 'string' ? (e.data[field] as string) : '')
    const items = paths.flatMap((path) => {
      const entry = this.entries.find((e) => e.path === path)
      const text = entry && !entry.unloaded && entry.data ? textOf(entry).trim() : ''
      return text ? [{ id: path, text, was: textOf(entry!) }] : []
    })
    if (items.length === 0) return { changed: 0 }
    const blocks: (typeof items)[] = []
    for (let i = 0; i < items.length; i += 40) blocks.push(items.slice(i, i + 40))
    let changes: { id: string; text: string }[]
    try {
      changes = (await Promise.all(blocks.map((block) => agent.rewrite!({ field, instruction, items: block.map(({ id, text }) => ({ id, text })) })))).flat()
    } catch (error) {
      if (error instanceof SignedOut) throw error
      return { changed: 0, problem: error instanceof Error ? error.message : String(error) }
    }
    let changed = 0
    for (const change of changes) {
      const item = items.find((i) => i.id === change.id)
      const entry = this.entries.find((e) => e.path === change.id)
      if (!item || !entry || textOf(entry) !== item.was) continue
      try {
        this.setTextOf(entry.path, setValue(entry, nameOf(entry), 'string', change.text))
        changed++
      } catch {
        // An entry that cannot take it stays as it is.
      }
    }
    if (changed > 0) await this.sync({ wait: false })
    return { changed }
  }

  /** Brings the entries back as the snapshot has them (and saves that): what was changed is as before, what was deleted is there again, what was made is gone. */
  async restore(snapshot: Snapshot): Promise<boolean> {
    if (!this.editable) return false
    const now = new Map(this.entries.map((e) => [e.path, e]))
    // An entry that was not read then has the text it was read with; one that is read now without that is kept (its first text is not known).
    this.entries = snapshot.entries.map((e) => {
      if (!e.unloaded) return e
      const original = snapshot.originals.get(e.path)
      if (original) return original
      const current = now.get(e.path)
      return current && !current.unloaded ? current : e
    })
    if (this.selectedPath && !this.entries.some((e) => e.path === this.selectedPath)) this.select(undefined)
    this.refused = []
    return this.sync()
  }

  /** The person pressed "Rückgängig" under a change the assistant made. */
  async undo(message: ChatMessage): Promise<void> {
    const undo = message.undo
    if (!undo || undo.state !== 'open') return
    undo.state = 'running'
    try {
      this.chat.push({ role: 'status', text: await undo.run() })
    } catch (error) {
      if (error instanceof SignedOut) this.#fail(error)
      this.chat.push({ role: 'status', text: `Das hat nicht geklappt: ${(error as Error).message}` })
    }
    undo.state = 'done'
  }

  /** The person pressed the button of a question in the chat. */
  async confirm(message: ChatMessage): Promise<void> {
    const pending = message.pending
    if (!pending || pending.state !== 'open') return
    pending.state = 'running'
    try {
      this.chat.push({ role: 'status', text: await pending.run() })
    } catch (error) {
      if (error instanceof SignedOut) this.#fail(error)
      this.chat.push({ role: 'status', text: `Das hat nicht geklappt: ${(error as Error).message}` })
    }
    pending.state = 'done'
  }

  /** The person does not want what a question in the chat asks. */
  dismiss(message: ChatMessage): void {
    if (message.pending?.state === 'open') message.pending.state = 'dismissed'
  }

  /** Starts the conversation afresh. */
  clearChat(): void {
    if (this.thinking) return
    this.chat = []
    this.log = []
  }

  #fail(error: unknown): void {
    if (error instanceof SignedOut) {
      this.signedOut()
      this.error = error.message
    } else if (error instanceof ApiError && error.conflict) {
      this.error = error.message.includes('abgeschlossen')
        ? error.message
        : 'Der Eintrag wurde inzwischen anderswo geändert. Lade die Einträge neu (deine Änderungen bleiben erhalten) und speichere noch einmal.'
    } else this.error = (error as Error).message
  }
}
