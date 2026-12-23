// The run that names pictures: for each picture of a group it asks the helper for a title, caption, alternative text and tags, and
// collects what differs. The proposals are entered at once; the person looks at them afterwards (`LabelReview.svelte`), corrects them,
// marks them as checked or takes them back.

import type { Agent, LabelAnswer, Recognizable } from './agent.js'
import { candidatesOf, imageContexts, topicNameOf, knownTags, referencesOf, roleText, showable, shrink, spotOf, textForModel, LABEL_FIELDS, type LabelField } from './labeling.js'
import { idOf, isFolder, parentIdOf, refsIn, setRole, setValue, objectTypeOf, objectTypes, withObjectType, isSomebody, titleOf, typeOf, nameFieldOf, type Entry } from './logic.js'
import { transcriptsIn, valueOf, valuesIn, type Value } from '@editor/core'
import { untrack } from 'svelte'
import { bucketPreview, sourceOf } from './viewer.js'
import type { Workspace } from './workspace.svelte.js'

export interface Proposal {
  path: string
  /** What is corrected: a picture (an object; also the proposals kept before there were contents) or a content. */
  type?: 'object' | 'content'
  /** The preview of the picture, to show beside the proposal. */
  picture?: string
  current: { title: string; type: string; recognizable?: Recognizable; date: string; description: string; caption: string; alt: string; teaser?: string; summary?: string; depicted?: Value[]; tags: string[]; checked?: Checked }
  /** What the object could be (`document:postcard`, with the words for it). */
  types: Record<string, string>
  answer: LabelAnswer
  /** Which of the proposed fields are taken. */
  pick: Record<LabelField, boolean>
  /** What the person told about this picture (in the chat): used when it is made again. */
  remarks: string[]
  /** The tags as they are typed (separated by commas); `answer.tags` follows it. */
  tagsText: string
  /** Which fields are entered into the entry (so that they can be taken back to `current`). */
  written?: Record<string, boolean>
  /** Whether the person edited it in the review (the comparison of the titles leaves it alone). */
  edited?: boolean
}

/**
 * What a picture is told of the titles before it: the wording of every motif so far (a title up to its first comma, in the order in which
 * they first appeared, so that the oldest wording of a motif comes first), then the latest titles as they are.
 */
export function seriesTitles(titles: string[]): string[] {
  const bases = [...new Set(titles.map((t) => t.split(',')[0].trim()).filter(Boolean))].slice(0, 60)
  return [...new Set([...bases, ...titles.slice(-8)])]
}

export const BATCH = 20

/** While it plays, pictures are looked at ahead until this many proposals wait for the person. */

/** When and by whom an entry was looked at and corrected (`checked`): a new run leaves it out. */
export type Checked = { at: string; by?: string }
const checkedOf = (entry: Entry | undefined): Checked | undefined => {
  const value = entry?.data?.checked as Checked | undefined
  return typeof value === 'object' && value !== null && typeof value.at === 'string' ? { at: value.at, ...(typeof value.by === 'string' ? { by: value.by } : {}) } : undefined
}
/** Whether the entry was corrected by a person: a new run leaves it out. */
export const isChecked = (entry: Entry | undefined): boolean => checkedOf(entry) !== undefined

/** How long an unfinished correction is kept in the browser. */
const KEEP_MS = 7 * 24 * 3600 * 1000

/** The day in Schnackenburg. */
export const today = (): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())
const tagsOf = (entry: Entry | undefined): string[] => (Array.isArray(entry?.data?.tags) ? (entry!.data!.tags as unknown[]).filter((t): t is string => typeof t === 'string') : [])

/** Everything the object says besides what is asked for: the fields, and of its files the names and the type (not where they are kept). */
export function otherFields(entry: Entry): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(entry.data ?? {})) {
    if (['id', 'type', 'parent', 'title', 'caption', 'alt', 'notes', 'tags', 'depicted', 'import', 'checked', 'uploaded'].includes(key)) continue
    if (key === 'files' && Array.isArray(value)) out.files = value.map((f) => Object.fromEntries(Object.entries(f as Record<string, unknown>).filter(([k]) => ['role', 'original_name', 'mime', 'num'].includes(k))))
    else out[key] = value
  }
  return out
}

export class Labeling {
  /** Whether the review is shown (instead of the open entry). */
  open = $state(false)
  running = $state(false)
  items = $state<Proposal[]>([])
  /** The pictures that could not be looked at, with the reason. */
  failed = $state<{ title: string; message: string; path?: string }[]>([])
  /** How many pictures were looked at (also those with nothing to propose). */
  done = $state(0)
  total = $state(0)
  /** The pictures still to look at: the run goes on when the person asks for it. */
  queue = $state<string[]>([])
  #abort: AbortController | undefined
  /** What the person said that holds for the whole run ("alle"): used for the pictures still to come, too. */
  hints: string[] = []
  /** The pictures a run left out because they were corrected before. */
  skipped = $state<string[]>([])
  /** Whether the next pictures are looked at in the background while the person goes through the proposals (play), or only when asked (pause). */
  auto = $state(true)
  /** The path of the proposal that is selected (the chat's "das" means it). */
  focus = $state<string | undefined>()

  get focused(): Proposal | undefined {
    return this.open ? this.items.find((i) => i.path === this.focus) : undefined
  }

  constructor(
    private readonly ws: Workspace,
    private readonly agent: Agent | undefined,
    private readonly image: typeof shrink = shrink,
  ) {
    // What is not finished is kept in the browser, so that a reload or the next day does not lose it.
    if (typeof localStorage === 'undefined') return
    $effect.root(() => {
      $effect(() => {
        if (this.#restored || !this.ws.user || this.ws.entries.length === 0) return
        this.#restored = true
        untrack(() => this.restore())
      })
      $effect(() => {
        const state = this.#snapshot()
        untrack(() => {
          clearTimeout(this.#saving)
          this.#saving = setTimeout(() => this.#write(state), 300)
        })
      })
    })
  }

  #restored = false
  #saving: ReturnType<typeof setTimeout> | undefined

  #key(): string | undefined {
    return this.ws.user ? `editor:corrections:${this.ws.user.login}` : undefined
  }

  /** What is kept: the proposals with the version of their entries they were made for. */
  #snapshot(): string | undefined {
    if (!this.open || (this.items.length === 0 && this.queue.length === 0)) return undefined
    return JSON.stringify({
      v: 1,
      savedAt: Date.now(),
      items: $state.snapshot(this.items).map((item) => ({ item, sha: this.ws.entries.find((e) => e.path === item.path)?.sha })),
      queue: $state.snapshot(this.queue),
      skipped: $state.snapshot(this.skipped),
      hints: this.hints,
      done: this.done,
      total: this.total,
    })
  }

  #write(state: string | undefined): void {
    const key = this.#key()
    if (!key) return
    try {
      if (state) localStorage.setItem(key, state)
      else localStorage.removeItem(key)
    } catch {
      // The browser may refuse (full, private window): then nothing is kept, which is no harm.
    }
  }

  /** Writes now (otherwise it follows a moment after a change). */
  save(): void {
    clearTimeout(this.#saving)
    this.#write(this.#snapshot())
  }

  /** Takes back what was kept: the proposals whose entries are unchanged, and the pictures still to look at. */
  restore(): void {
    const key = this.#key()
    if (!key || this.open || this.running) return
    let kept: { v?: number; savedAt?: number; items?: { item: Proposal; sha?: string }[]; queue?: string[]; skipped?: string[]; hints?: string[]; done?: number; total?: number } | undefined
    try {
      kept = JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
    } catch {
      kept = undefined
    }
    if (!kept || kept.v !== 1 || typeof kept.savedAt !== 'number' || Date.now() - kept.savedAt > KEEP_MS) {
      if (kept) this.#write(undefined)
      return
    }
    const exists = (path: string) => this.ws.entries.some((e) => e.path === path)
    const items: Proposal[] = []
    const failed: { title: string; message: string; path?: string }[] = []
    for (const { item, sha } of kept.items ?? []) {
      const entry = this.ws.entries.find((e) => e.path === item.path)
      if (!entry) continue
      void sha
      items.push(item)
    }
    const queue = (kept.queue ?? []).filter(exists)
    if (items.length === 0 && queue.length === 0) return
    this.items = items
    this.queue = queue
    this.skipped = (kept.skipped ?? []).filter(exists)
    this.hints = kept.hints ?? []
    this.done = kept.done ?? 0
    this.total = kept.total ?? items.length + queue.length
    this.failed = failed
    this.open = true
  }

  /** Whether the helper can name pictures at all (the stand-in and the Worker can). */
  get available(): boolean {
    return !!this.agent?.label
  }

  stop(): void {
    this.#abort?.abort()
  }

  /** Starts with these pictures: the first few are looked at, then it waits (`more`). */
  async run(paths: string[], hints: string[] = []): Promise<void> {
    if (!this.agent?.label || this.running) return
    this.open = true
    this.items = []
    this.failed = []
    this.done = 0
    const first = paths[0]
    // What was corrected before is left out (it can be added: `includeSkipped`).
    const corrected = (path: string) => isChecked(this.ws.entries.find((e) => e.path === path))
    this.skipped = paths.filter(corrected)
    paths = paths.filter((p) => !corrected(p))
    // Only pictures that were corrected before: the person asked for exactly these, so they are looked at again.
    if (paths.length === 0 && this.skipped.length > 0) {
      paths = this.skipped
      this.skipped = []
    }
    this.total = paths.length
    // The pictures of the group that were named before set the cast of the titles of the new ones.
    const parent = parentIdOf(this.ws.entries.find((e) => e.path === first))
    this.#titles = new Map(
      parent
        ? this.ws.entries
            .filter((e) => parentIdOf(e) === parent && !paths.includes(e.path) && isChecked(e))
            .slice(-8)
            .map((e) => [e.path, titleOf(e)] as [string, string])
        : [],
    )
    this.queue = [...paths]
    this.hints = [...hints]
    this.focus = undefined
    await this.more()
  }

  /** Puts the pictures that could not be looked at back into the queue and goes on. */
  retry(): void {
    const again = this.failed.flatMap((f) => (f.path ? [f.path] : []))
    if (again.length === 0) return
    this.failed = this.failed.filter((f) => !f.path)
    this.queue.push(...again)
    this.total += again.length
    if (!this.running) void this.more()
  }

  /** Adds the pictures that were left out because they were corrected before. */
  includeSkipped(): void {
    if (this.skipped.length === 0) return
    this.queue.push(...this.skipped)
    this.total += this.skipped.length
    this.skipped = []
    if (!this.running) void this.more()
  }

  /**
   * Looks at the pictures of the queue, BATCH of them at the same time: when one is finished the next one begins at once. A proposal is
   * entered when it is ready; the titles are compared in the background for every BATCH proposals that are ready.
   */
  async more(asked = true): Promise<void> {
    if (!this.agent?.label || this.running || this.queue.length === 0) return
    // Paused while it works in the background: nothing begins.
    if (!asked && !this.auto) return
    const agent = this.agent
    this.running = true
    const controller = new AbortController()
    this.#abort = controller
    const signal = controller.signal
    const known = knownTags(this.ws.entries)
    this.#timing = { image: [], model: [], unify: 0 }
    const began = performance.now()
    // Paused (and asked): one batch; playing: everything that is in the queue, also what is added meanwhile.
    const planned = this.auto ? this.queue.length : Math.min(BATCH, this.queue.length)
    const size = Math.min(BATCH, planned)
    let taken = 0
    let count = 0
    const waiting: Proposal[] = []
    let comparing: Promise<void> = Promise.resolve()
    const flush = () => {
      const group = waiting.splice(0)
      if (group.length > 0) comparing = comparing.then(() => this.#unify(agent, group, signal))
    }
    try {
      await this.ws.busy.run(this.#label(this.queue.slice(0, planned)), async (handle) => {
        const worker = async () => {
          while (!signal.aborted) {
            if (!this.auto && taken >= BATCH) return
            const path = this.queue.shift()
            if (path === undefined) return
            taken++
            count++
            this.#order.set(path, ++this.#seq)
            const entry = this.ws.entries.find((e) => e.path === path)
            const hintsAt = this.hints.length
            try {
              if (!entry) continue
              let proposal = await this.#one(agent, path, known, signal)
              if (signal.aborted) return
              // What the person said for all while this picture was on its way: it is made again with it.
              if (proposal && this.hints.length > hintsAt) proposal = (await this.#one(agent, path, known, signal)) ?? proposal
              // A title that is taken (pictures that were looked at at the same time did not see each other): again, with the titles before it.
              const title = proposal?.answer.title
              if (proposal && title && [...this.#titles].some(([p, t]) => p !== path && t === title) && !signal.aborted) {
                try {
                  proposal = (await this.#one(agent, path, known, signal, proposal.remarks)) ?? proposal
                } catch {
                  // The first proposal stays.
                }
              }
              if (signal.aborted) return
              if (proposal) {
                this.#insert(proposal)
                const now = this.items.find((i) => i.path === path)
                if (now) {
                  if (now.answer.title) this.#titles.set(path, now.answer.title)
                  this.#enter(now)
                  this.#schedule()
                  waiting.push(now)
                  if (waiting.length >= BATCH) flush()
                }
              }
            } catch (error) {
              if (entry) this.failed.push({ title: titleOf(entry), path, message: error instanceof Error ? error.message : String(error) })
              this.#giveUp()
            } finally {
              handle.update({ done: ++this.done })
            }
          }
        }
        await Promise.all(Array.from({ length: size }, worker))
        flush()
        await comparing
        if (signal.aborted) this.queue = []
      }, { total: planned, cancel: () => controller.abort() })
      clearTimeout(this.#touching)
      this.#touching = undefined
      await this.ws.sync({ wait: false })
      const avg = (list: number[]) => (list.length === 0 ? 0 : Math.round(list.reduce((a, b) => a + b, 0) / list.length))
      this.ws.journal.info('Hübschen', `${count} Einträge in ${Math.round((performance.now() - began) / 100) / 10} s (Bild ${avg(this.#timing.image)} ms, Modell ${avg(this.#timing.model)} ms, Abgleich ${Math.round(this.#timing.unify)} ms).`)
    } finally {
      this.running = false
      this.#abort = undefined
    }
    this.#refill()
  }

  /** The sequence in which the pictures were taken from the queue: the list keeps it, whichever proposal is ready first. */
  #order = new Map<string, number>()
  #seq = 0

  #insert(proposal: Proposal): void {
    const seq = this.#order.get(proposal.path) ?? 0
    const at = this.items.findIndex((i) => (this.#order.get(i.path) ?? 0) > seq)
    if (at < 0) this.items.push(proposal)
    else this.items.splice(at, 0, proposal)
  }

  /** A signed-out or unreachable server will not get better with the next pictures: what was not looked at is kept as failed, so that it can be tried again. */
  #giveUp(): void {
    if (this.failed.length < 3 || !this.failed.every((f) => f.message === this.failed[0].message)) return
    for (const left of this.queue) this.failed.push({ title: titleOf(this.ws.entries.find((e) => e.path === left) ?? ({ path: left, data: {} } as unknown as Entry)), path: left, message: 'Nicht bearbeitet.' })
    this.total -= this.queue.length
    this.queue = []
  }

  /**
   * The titles of a batch that name a motif of the series (or of another picture of the batch) in other words get the wording that was
   * there first. The pictures of a batch were made at the same time and could not see each other; a failure leaves the titles as they are.
   */
  async #unify(agent: Agent, made: Proposal[], signal: AbortSignal): Promise<void> {
    if (!agent.unify || signal.aborted) return
    const batch = made.flatMap((p) => (p.answer.title ? [{ id: p.path, title: p.answer.title }] : []))
    const earlier = seriesTitles([...this.#titles].filter(([path]) => !batch.some((b) => b.id === path)).map(([, t]) => t))
    if (batch.length === 0 || (batch.length === 1 && earlier.length === 0)) return
    const began = performance.now()
    try {
      for (const change of await agent.unify({ batch, earlier }, signal)) {
        const item = this.items.find((i) => i.path === change.id)
        // A title that the person edited, or whose proposal was checked or taken back meanwhile, is left as it is.
        if (!item || !item.answer.title || item.edited || signal.aborted) continue
        item.answer.title = change.title
        this.#titles.set(change.id, change.title)
        this.#enter(item)
        this.#schedule()
      }
    } catch {
      // The titles stay as they are.
    } finally {
      this.#timing.unify += performance.now() - began
    }
  }

  /** What the run is called while it works: pictures, contents, or both. */
  #label(paths: string[]): string {
    const contents = paths.filter((p) => { const e = this.ws.entries.find((x) => x.path === p); return !!e && typeOf(e) === 'content' }).length
    return contents === 0 ? 'Hübscht Bilder' : contents === paths.length ? 'Hübscht Inhalte' : 'Hübscht Einträge'
  }

  /** The titles proposed in this run, by picture: the next ones are written in the same cast (see `series`). */
  #titles = new Map<string, string>()

  /** How long the steps took in this batch (milliseconds), for the journal. */
  #timing: { image: number[]; model: number[]; unify: number } = { image: [], model: [], unify: 0 }

  async #one(agent: Agent, path: string, known: string[], signal: AbortSignal, extra: string[] = [], original?: Proposal['current']): Promise<Proposal | undefined> {
    await this.ws.ensure([path])
    const entry = this.ws.entries.find((e) => e.path === path)
    if (entry && typeOf(entry) === 'content') return this.#content(agent, entry, known, signal, extra, original)
    if (!entry || typeOf(entry) !== 'object') return undefined
    const id = idOf(entry)
    const users = this.ws.entries.filter((e) => typeOf(e) === 'content' && refsIn(e).includes(id))
    await this.ws.ensure(users.map((e) => e.path))
    const contexts = imageContexts(id, this.ws.entries.filter((e) => users.some((u) => u.path === e.path)), this.ws.entries)
    const files = Array.isArray(entry.data?.files) ? (entry.data!.files as Record<string, unknown>[]) : []
    const base = this.ws.user?.files
    const preview = base && files[0] ? bucketPreview(files[0] as never, base) : undefined
    let image: { mime: string; data: string } | undefined
    const started = performance.now()
    // The larger copy: writing in the picture (the name of a ship) cannot be read in the small one.
    const large = preview ? sourceOf({ name: '', entry: files[0] as never }, base).large : undefined
    if (preview) image = await this.image(typeof large === 'string' ? large : preview, 1024, agent.picture?.bind(agent)).catch(() => undefined)
    this.#timing.image.push(performance.now() - started)
    // Without the picture the helper only guesses from the texts around it, which gives plausible nonsense.
    if (preview && !image) throw new Error('Das Bild konnte nicht geladen werden.')
    const text = (field: string) => (typeof entry.data?.[field] === 'string' ? (entry.data[field] as string) : '')
    // A picture that is made again after its proposal was entered is looked at as it was before.
    const current = original ?? {
      title: titleOf(entry),
      type: objectTypeOf(entry),
      recognizable: entry.data?.recognizable as Recognizable | undefined,
      date: valueOf(entry.data, 'date') ?? '',
      description: text('description'),
      caption: text('caption'),
      alt: text('alt'),
      depicted: valuesIn(entry.data, 'depicted'),
      tags: tagsOf(entry),
      checked: checkedOf(entry),
    }
    // A picture may turn out to be a document (a scanned letter), but not one that says who or what is to be seen: a document has no place for it.
    const kind = current.type.split(':')[0]!
    const types = objectTypes(kind === 'image' && valuesIn(entry.data, 'depicted').length === 0 ? ['image', 'document'] : [kind])
    const targets = showable(this.ws.entries)
    await this.ws.ensure(targets.map((e) => e.path))
    const candidates = candidatesOf(showable(this.ws.entries), this.ws.entries, spotOf(entry))
    const references = await this.#references(agent, path)
    const series = this.total > 1 ? { total: this.total, titles: seriesTitles([...this.#titles].filter(([p]) => p !== path).map(([, t]) => t)) } : undefined
    // The KI-Kontext of the folders of the picture and of what it refers to holds for it.
    const groupFacts = await this.#aiContext(entry)
    const written = transcriptsIn(entry.data)
    const transcript = written.length > 0 ? { text: written.map((said) => said.text).join('\n\n'), checked: written.every((said) => !said.model || !!said.checked) } : undefined
    // The places and things that are named already; who is in the picture is not told.
    const somebody = isSomebody(this.ws.entries)
    const seen = (current.depicted ?? []).filter((v) => !somebody(v)).map((v) => v.value)
    const { depicted: _named, ...texts } = current
    const asked = performance.now()
    const answer = await agent.label!({ ...texts, transcript, series, hint: [...new Set([...groupFacts, ...this.hints, ...extra])].join('\n') || undefined, notes: text('notes'), description: current.description || undefined, date: current.date || undefined, type: current.type, types, object: { ...otherFields(entry), depicted: seen.length > 0 ? seen : undefined }, contexts, known, image, candidates, references }, signal)
    this.#timing.model.push(performance.now() - asked)
    // What is known already is not asked again.
    if (current.recognizable) delete answer.recognizable
    if (!LABEL_FIELDS.some((f) => answer[f] !== undefined)) return undefined
    return { path, picture: preview, current, types, answer, pick: { title: true, type: true, recognizable: true, date: true, description: true, caption: true, alt: true, teaser: true, summary: true, depicted: true, tags: true }, tagsText: (answer.tags ?? []).join(', '), remarks: [...extra] }
  }

  /** The small copies of the pictures to compare with, by their address: made once. */
  #small = new Map<string, Promise<{ mime: string; data: string } | undefined>>()

  /** Pictures that show a building or a thing for certain: a person has looked at them (a proposal that still waits here does not count). */
  async #references(agent: Agent, path: string): Promise<{ id: string; mime: string; data: string }[]> {
    const base = this.ws.user?.files
    if (!base) return []
    const targets = showable(this.ws.entries)
    const ids = new Set(targets.map(idOf))
    const linked = this.ws.entries.filter((e) => typeOf(e) === 'object' && refsIn(e).some((id) => ids.has(id)))
    await this.ws.ensure(linked.map((e) => e.path))
    const paths = new Set(linked.map((e) => e.path))
    const found = referencesOf(targets, this.ws.entries.filter((e) => paths.has(e.path)), (e) => e.path !== path && !this.items.some((i) => i.path === e.path))
    const copies = await Promise.all(
      found.map(async ({ id, picture }) => {
        const file = (Array.isArray(picture.data?.files) ? picture.data.files : [])[0] as Record<string, unknown> | undefined
        const url = file && bucketPreview(file as never, base)
        if (!url) return undefined
        if (!this.#small.has(url)) this.#small.set(url, this.image(url, 400, agent.picture?.bind(agent), 75_000).catch(() => undefined))
        const copy = await this.#small.get(url)
        return copy && { id, ...copy }
      }),
    )
    return copies.filter((c): c is { id: string; mime: string; data: string } => !!c)
  }

  /** The KI-Kontext the entries around a picture hold: its folders (the outermost first) and the entries it refers to. */
  async #aiContext(entry: Entry): Promise<string[]> {
    const folders: Entry[] = []
    for (let at = this.ws.entries.find((e) => isFolder(e) && idOf(e) === parentIdOf(entry)); at && folders.length < 8 && !folders.includes(at); at = this.ws.entries.find((e) => isFolder(e) && idOf(e) === parentIdOf(at))) folders.unshift(at)
    const refs = new Set(refsIn(entry))
    const named = this.ws.entries.filter((e) => !isFolder(e) && refs.has(idOf(e)))
    await this.ws.ensure(named.map((e) => e.path))
    const paths = [...folders, ...named].map((e) => e.path)
    const found = paths.flatMap((path) => this.ws.entries.find((e) => e.path === path)?.data?.ai_context ?? [])
    return found.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim().slice(0, 600))
  }

  /** A content: the helper writes the teaser and the summary where there are none and proposes tags, from its text and the pictures it shows. */
  async #content(agent: Agent, entry: Entry, known: string[], signal: AbortSignal, extra: string[], original?: Proposal['current']): Promise<Proposal | undefined> {
    const ids = Array.isArray(entry.data?.objects) ? (entry.data!.objects as unknown[]).filter((x): x is string => typeof x === 'string') : []
    const shown = this.ws.entries.filter((e) => typeOf(e) === 'object' && ids.includes(idOf(e))).slice(0, 12)
    await this.ws.ensure(shown.map((e) => e.path))
    const objects = shown.flatMap((e) => {
      const fresh = this.ws.entries.find((x) => x.path === e.path)
      return fresh ? [{ title: titleOf(fresh), description: typeof fresh.data?.description === 'string' ? fresh.data.description : undefined }] : []
    })
    const current = original ?? { title: titleOf(entry), type: '', date: '', description: '', caption: '', alt: '', teaser: roleText(entry, 'teaser'), summary: roleText(entry, 'summary'), tags: tagsOf(entry), checked: checkedOf(entry) }
    const content = { body: textForModel(entry), teaser: current.teaser ?? '', summary: current.summary ?? '', topic: topicNameOf(entry, this.ws.entries), objects }
    if (!content.body) return undefined
    const answer = await agent.label!({ title: current.title, caption: '', alt: '', notes: '', tags: current.tags, contexts: [], known, hint: [...this.hints, ...extra].join('\n') || undefined, content }, signal)
    if (!LABEL_FIELDS.some((f) => answer[f] !== undefined)) return undefined
    return { path: entry.path, type: 'content', current, types: {}, answer, pick: { title: true, type: true, recognizable: true, date: true, description: true, caption: true, alt: true, teaser: true, summary: true, depicted: true, tags: true }, tagsText: (answer.tags ?? []).join(', '), remarks: [...extra] }
  }

  /**
   * The person tells a fact about the picture(s) ("Das war beim Stadtfest zur 650-Jahr-Feier"): the selected proposal, or all of them,
   * are made again with it. A fact for all also counts for the pictures still to come. Returns what is wrong, in words.
   */
  async refine(note: string, all: boolean, group = false): Promise<string | undefined> {
    if (!this.agent?.label || !this.open) return 'Es ist nichts zum Hübschen offen.'
    const agent = this.agent
    // Without `all`: the proposals of the entries that are marked in the tree (when it is several), else the selected one.
    const marked = all ? [] : this.items.filter((i) => this.ws.marked.includes(i.path))
    const targets = all ? [...this.items] : marked.length > 1 ? marked : this.items.filter((i) => i.path === this.focus)
    if (!all && targets.length === 0) return 'Es ist kein Vorschlag ausgewählt.'
    if (all) {
      this.hints.push(note)
      // What was proposed before is no model for the new titles when the person corrects it for all.
      this.#titles = new Map()
    } else for (const target of targets) target.remarks.push(note)
    // A fact for the group stays with it (its KI-Kontext): every later run for its pictures knows it.
    if (group) this.#keep(note)
    const controller = new AbortController()
    const known = knownTags(this.ws.entries)
    await this.ws.busy.run(this.#label(targets.map((t) => t.path)), async (handle) => {
      let done = 0
      await Promise.all(
        targets.map(async (old) => {
          const entry = this.ws.entries.find((e) => e.path === old.path)
          try {
            const fresh = await this.#one(agent, old.path, known, controller.signal, old.remarks, old.current)
            const at = this.items.findIndex((i) => i.path === old.path)
            if (fresh && at >= 0) this.#swap(at, fresh)
            if (fresh?.answer.title) this.#titles.set(old.path, fresh.answer.title)
          } catch (error) {
            this.failed.push({ title: entry ? titleOf(entry) : old.path, path: old.path, message: error instanceof Error ? error.message : String(error) })
          }
          handle.update({ done: ++done })
        }),
      )
    }, { total: targets.length, cancel: () => controller.abort() })
    await this.ws.sync({ wait: false })
    return undefined
  }

  /** Writes a fact into the KI-Kontext of the group the selected (or first) proposal lies in. */
  #keep(note: string): void {
    const item = this.items.find((i) => i.path === this.focus) ?? this.items[0]
    const entry = item && this.ws.entries.find((e) => e.path === item.path)
    const folder = entry && this.ws.entries.find((e) => isFolder(e) && idOf(e) === parentIdOf(entry))
    if (!folder) return
    const have = typeof folder.data?.ai_context === 'string' ? folder.data.ai_context.split('\n').map((l) => l.trim()).filter(Boolean) : []
    if (have.includes(note.trim())) return
    this.ws.setTextOf(folder.path, setValue(folder, 'ai_context', 'string', [...have, note.trim()].join('\n')))
  }

  /** Puts a proposal that was made again in the place of the old one, with what was entered of the old one, and enters it. */
  #swap(at: number, fresh: Proposal): void {
    fresh.written = { ...this.items[at].written }
    this.items[at] = fresh
    this.#enter(fresh)
  }

  /**
   * Enters what is picked into the entry (not saved yet) and takes back what was entered before and is not picked now.
   * With `undo` everything that was entered goes back to what the entry had.
   */
  #enter(item: Proposal, undo = false): void {
    let entry: Entry | undefined = this.ws.entries.find((e) => e.path === item.path)
    if (!entry) return
    const written = (item.written ??= {})
    try {
      const set = (field: string, kind: 'string' | 'tags' | 'values' | 'group', value: unknown) => {
        this.ws.setTextOf(item.path, setValue(entry!, field, kind, value))
        entry = this.ws.entries.find((e) => e.path === item.path)
      }
      // What it is comes first: it decides which fields there are.
      const typed = !undo && item.pick.type && !!item.answer.type
      if (typed || written.type) {
        const target = typed ? item.answer.type! : item.current.type
        if (objectTypeOf(entry) !== target) {
          this.ws.setTextOf(item.path, withObjectType(entry, target))
          entry = this.ws.entries.find((e) => e.path === item.path)
        }
        written.type = typed
      }
      if (entry?.data?.kind === 'image' && (item.answer.recognizable || written.recognizable)) {
        const want = !undo && item.pick.recognizable && !!item.answer.recognizable
        const target = want ? item.answer.recognizable : item.current.recognizable
        if (JSON.stringify(entry.data.recognizable) !== JSON.stringify(target)) set('recognizable', 'group', target ? { ...target } : {})
        written.recognizable = want
      }
      for (const field of ['teaser', 'summary', 'title', 'description', 'date', 'caption', 'alt'] as const) {
        const value = item.answer[field]
        const want = !undo && item.pick[field] && !!value
        if (!want && !written[field]) continue
        const target = want ? value! : (item.current[field] ?? '')
        if (field === 'teaser' || field === 'summary') {
          if (roleText(entry!, field) !== target) {
            this.ws.setTextOf(item.path, setRole(entry!, field, target))
            entry = this.ws.entries.find((e) => e.path === item.path)
          }
        } else {
          const name = field === 'title' ? nameFieldOf('object') : field
          const have = field === 'title' ? titleOf(entry!) : (valueOf(entry!.data, name) ?? '')
          if (have !== target) set(name, 'string', target)
        }
        written[field] = want
      }
      if (entry?.data?.kind === 'image' && (item.answer.depicted || written.depicted)) {
        const want = !undo && item.pick.depicted && (item.answer.depicted?.length ?? 0) > 0
        const have = item.current.depicted ?? []
        const target = [...have, ...(want ? item.answer.depicted! : []).filter((id) => !have.some((v) => v.value === id)).map((value) => ({ value }))]
        if (JSON.stringify(valuesIn(entry.data, 'depicted')) !== JSON.stringify(target)) set('depicted', 'values', target)
        written.depicted = want
      }
      const tagged = !undo && item.pick.tags && (item.answer.tags?.length ?? 0) > 0
      if (tagged || written.tags) written.tags = tagged
      const wanted = tagged ? [...new Set([...item.current.tags, ...(item.answer.tags ?? [])])] : [...item.current.tags]
      const have = tagsOf(entry)
      if (wanted.length !== have.length || wanted.some((t, i) => t !== have[i])) set('tags', 'tags', wanted)
      // Checked as long as something is entered, so that the next run leaves it out; taken back, it is as it was.
      const marked = Object.values(written).some(Boolean)
      const checked = marked ? (item.current.checked ?? { at: today(), ...(this.ws.user?.login ? { by: this.ws.user.login } : {}) }) : item.current.checked
      if (JSON.stringify(checked) !== JSON.stringify(checkedOf(entry))) set('checked', 'group', checked ?? {})
    } catch (error) {
      this.failed.push({ title: item.current.title, message: error instanceof Error ? error.message : String(error) })
    }
  }

  #touching: ReturnType<typeof setTimeout> | undefined

  /** A proposal was edited in the review (a text, a pick): the entry follows at once, the save a moment later. */
  touch(item: Proposal): void {
    item.edited = true
    this.#enter(item)
    this.#schedule()
  }

  /** The save follows a moment after entering (not postponed again by the next one, so that a long run saves on the way). */
  #schedule(): void {
    if (this.#touching) return
    this.#touching = setTimeout(() => {
      this.#touching = undefined
      void this.ws.sync({ wait: false })
    }, 1500)
  }

  /** Marks the proposals as checked: they are entered as they are now, saved, and leave the list. */
  async apply(only?: Proposal[]): Promise<boolean> {
    const items = only ?? this.items
    await this.ws.ensure(items.map((i) => i.path))
    for (const item of items) this.#enter(item)
    // The entries count at once; the save runs in the background (a failed one is taken back and reported by the workspace).
    if (!(await this.ws.sync({ wait: false }))) return false
    if (only) {
      this.items = this.items.filter((i) => !only.includes(i))
      if (only.some((i) => i.path === this.focus)) this.focus = undefined
      if (this.items.length === 0 && !this.running && this.queue.length === 0) this.close()
    } else if (this.queue.length === 0) this.close()
    else this.items = []
    this.#refill()
    return true
  }

  /** Takes this proposal back: the entry has what it had before, and the proposal leaves the list. */
  discard(item: Proposal): void {
    this.items = this.items.filter((i) => i !== item)
    if (this.focus === item.path) this.focus = undefined
    if (this.items.length === 0 && !this.running && this.queue.length === 0) this.close()
    this.#refill()
    void this.#revert(item)
  }

  async #revert(item: Proposal): Promise<void> {
    await this.ws.ensure([item.path])
    this.#enter(item, true)
    await this.ws.sync({ wait: false })
  }

  /** While it plays, the next pictures are looked at without limit; only pause (or the end of the queue) stops it. */
  #refill(): void {
    if (this.open && this.auto && !this.running && this.queue.length > 0) void this.more(false)
  }

  /** Play: the next pictures are looked at in the background. Pause: only when asked. */
  toggle(): void {
    this.auto = !this.auto
    if (this.auto) this.#refill()
  }

  close(): void {
    this.stop()
    this.open = false
    this.items = []
    this.failed = []
    this.queue = []
    this.skipped = []
    this.hints = []
    this.focus = undefined
  }
}
