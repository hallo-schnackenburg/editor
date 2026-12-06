// The run that names pictures: for each picture of a group it asks the helper for a title, caption, alternative text and tags, and
// collects what differs. Nothing is entered until the person has looked at the proposals (`LabelReview.svelte`) and takes them.

import type { Agent, LabelAnswer } from './agent.js'
import { imageContexts, topicNameOf, knownTags, roleText, shrink, textForModel, LABEL_FIELDS, type LabelField } from './labeling.js'
import { idOf, isFolder, refsIn, setRole, setValue, titleOf, typeOf, nameFieldOf, type Entry } from './logic.js'
import { MODEL } from '@editor/core'
import { untrack } from 'svelte'
import { bucketPreview } from './viewer.js'
import type { Workspace } from './workspace.svelte.js'

export interface Proposal {
  path: string
  /** What is corrected: a picture (an object; also the proposals kept before there were contents) or a content. */
  type?: 'object' | 'content'
  /** The preview of the picture, to show beside the proposal. */
  picture?: string
  current: { title: string; subtype: string; date: string; description: string; caption: string; alt: string; teaser?: string; summary?: string; tags: string[] }
  /** What the object is ("Bild", "Foto") and the subtypes it could be given (key to name). */
  kind: string
  subtypes: Record<string, string>
  answer: LabelAnswer
  /** Which of the proposed fields are taken. */
  pick: Record<LabelField, boolean>
  /** What the person told about this picture (in the chat): used when it is made again. */
  remarks: string[]
  /** The tags as they are typed (separated by commas); `answer.tags` follows it. */
  tagsText: string
}

/** How many pictures are looked at before the run waits for the person. */
export const BATCH = 5

/** While it plays, pictures are looked at ahead until this many proposals wait for the person. */
export const AHEAD = 10

/** The internal tag of a picture that was corrected: a new run leaves it out. */
export const CORRECTED = '_huebsch'

/** How long an unfinished correction is kept in the browser. */
const KEEP_MS = 7 * 24 * 3600 * 1000

const tagsOf = (entry: Entry | undefined): string[] => (Array.isArray(entry?.data?.tags) ? (entry!.data!.tags as unknown[]).filter((t): t is string => typeof t === 'string') : [])

/** Everything the object says besides what is asked for: the fields, and of its files the names and the type (not where they are kept). */
export function otherFields(entry: Entry): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(entry.data ?? {})) {
    if (['id', 'type', 'parent', 'title', 'caption', 'alt', 'notes', 'tags'].includes(key)) continue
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
    return this.ws.user ? `contents-editor:corrections:${this.ws.user.login}` : undefined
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
      if (entry.sha !== sha) failed.push({ title: item.current.title, message: 'Der Eintrag hat sich geändert, der Vorschlag wurde verworfen.' })
      else items.push(item)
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
    const corrected = (path: string) => tagsOf(this.ws.entries.find((e) => e.path === path)).includes(CORRECTED)
    this.skipped = paths.filter(corrected)
    paths = paths.filter((p) => !corrected(p))
    this.total = paths.length
    // The pictures of the group that were named before set the cast of the titles of the new ones.
    const parent = this.ws.entries.find((e) => e.path === first)?.data?.parent
    this.#titles = new Map(
      parent
        ? this.ws.entries
            .filter((e) => e.data?.parent === parent && !paths.includes(e.path) && tagsOf(e).includes(CORRECTED))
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

  /** Looks at the next pictures of the queue, all of the batch at once; the header shows how far it is. */
  async more(asked = true): Promise<void> {
    if (!this.agent?.label || this.running || this.queue.length === 0) return
    const agent = this.agent
    const batch = this.queue.splice(0, BATCH)
    // Paused while it works in the background: the batch goes back to the queue.
    if (!asked && !this.auto) {
      this.queue.unshift(...batch)
      return
    }
    this.running = true
    const controller = new AbortController()
    this.#abort = controller
    const known = knownTags(this.ws.entries)
    const hintsBefore = this.hints.length
    const made: Proposal[] = []
    try {
      await this.ws.busy.run(this.#label(batch), async (handle) => {
        const results = await Promise.all(
          batch.map(async (path) => {
            const entry = this.ws.entries.find((e) => e.path === path)
            if (!entry) return { path }
            try {
              return { path, entry, proposal: await this.#one(agent, path, known, controller.signal) }
            } catch (error) {
              return { path, entry, error }
            } finally {
              handle.update({ done: ++this.done })
            }
          }),
        )
        if (controller.signal.aborted) {
          this.queue = []
          return
        }
        // In the order of the queue, whichever was ready first. Pictures that were looked at at the same time did not see each other's titles:
        // the ones that got a title that is taken are looked at again, one after the other, with the titles before them.
        const used = new Set(this.#titles.values())
        const same: Proposal[] = []
        for (const result of results) {
          if (!result.entry) continue
          if ('error' in result) {
            this.failed.push({ title: titleOf(result.entry), path: result.path, message: result.error instanceof Error ? result.error.message : String(result.error) })
          } else if (result.proposal) {
            this.items.push(result.proposal)
            made.push(result.proposal)
            const title = result.proposal.answer.title
            if (title && used.has(title)) same.push(result.proposal)
            else if (title) {
              used.add(title)
              this.#titles.set(result.path, title)
            }
          }
        }
        for (const old of same) {
          if (controller.signal.aborted) break
          try {
            const fresh = await this.#one(agent, old.path, known, controller.signal, old.remarks)
            const at = this.items.findIndex((i) => i.path === old.path)
            if (fresh && at >= 0) this.items[at] = fresh
            if (fresh?.answer.title) this.#titles.set(old.path, fresh.answer.title)
          } catch {
            // The first proposal stays.
          }
        }
        // A signed-out or unreachable server will not get better with the next pictures.
        if (this.failed.length >= 3 && this.failed.every((f) => f.message === this.failed[0].message)) {
          // What was not looked at is kept as failed, so that it can be tried again.
          for (const left of this.queue) this.failed.push({ title: titleOf(this.ws.entries.find((e) => e.path === left) ?? results[0].entry!), path: left, message: 'Nicht bearbeitet.' })
          this.total -= this.queue.length
          this.queue = []
        }
      }, { total: batch.length, cancel: () => controller.abort() })
      // What the person said for all meanwhile did not reach the pictures that were already on their way: they are made again with it.
      if (this.hints.length > hintsBefore && !controller.signal.aborted && made.length > 0) await this.#again(agent, made, known, controller.signal)
    } finally {
      this.running = false
      this.#abort = undefined
    }
    this.#refill()
  }

  /** Makes proposals again (all at once), each with what was said about it. */
  async #again(agent: Agent, old: Proposal[], known: string[], signal: AbortSignal): Promise<void> {
    const fresh = await Promise.all(old.map((o) => this.#one(agent, o.path, known, signal, o.remarks).catch(() => undefined)))
    old.forEach((o, i) => {
      const at = this.items.findIndex((x) => x.path === o.path)
      const f = fresh[i]
      if (f && at >= 0) this.items[at] = f
    })
  }

  /** What the run is called while it works: pictures, contents, or both. */
  #label(paths: string[]): string {
    const contents = paths.filter((p) => { const e = this.ws.entries.find((x) => x.path === p); return !!e && typeOf(e) === 'content' }).length
    return contents === 0 ? 'Hübscht Bilder' : contents === paths.length ? 'Hübscht Inhalte' : 'Hübscht Einträge'
  }

  /** The titles proposed in this run, by picture: the next ones are written in the same cast (see `series`). */
  #titles = new Map<string, string>()

  async #one(agent: Agent, path: string, known: string[], signal: AbortSignal, extra: string[] = []): Promise<Proposal | undefined> {
    await this.ws.ensure([path])
    const entry = this.ws.entries.find((e) => e.path === path)
    if (entry && typeOf(entry) === 'content') return this.#content(agent, entry, known, signal, extra)
    if (!entry || typeOf(entry) !== 'object') return undefined
    const id = idOf(entry)
    const users = this.ws.entries.filter((e) => typeOf(e) === 'content' && refsIn(e).includes(id))
    await this.ws.ensure(users.map((e) => e.path))
    const contexts = imageContexts(id, this.ws.entries.filter((e) => users.some((u) => u.path === e.path)), this.ws.entries)
    const files = Array.isArray(entry.data?.files) ? (entry.data!.files as Record<string, unknown>[]) : []
    const base = this.ws.user?.files
    const preview = base && files[0] ? bucketPreview(files[0] as never, base) : undefined
    let image: { mime: string; data: string } | undefined
    if (preview) image = await this.image(preview, 1024, agent.picture?.bind(agent)).catch(() => undefined)
    // Without the picture the helper only guesses from the texts around it, which gives plausible nonsense.
    if (preview && !image) throw new Error('Das Bild konnte nicht geladen werden.')
    const text = (field: string) => (typeof entry.data?.[field] === 'string' ? (entry.data[field] as string) : '')
    const kind = text('kind')
    const subtypes = { ...((MODEL.types.object as unknown as { kinds: Record<string, { subtypes?: Record<string, string> }> }).kinds[kind]?.subtypes ?? {}) }
    const current = {
      title: titleOf(entry),
      subtype: text('subtype'),
      date: text('date'),
      description: text('description'),
      caption: text('caption'),
      alt: text('alt'),
      tags: Array.isArray(entry.data?.tags) ? (entry.data!.tags as unknown[]).filter((t): t is string => typeof t === 'string') : [],
    }
    const series = this.total > 1 ? { total: this.total, titles: [...this.#titles].filter(([p]) => p !== path).map(([, t]) => t).slice(-8) } : undefined
    // What is known about the group the picture lies in (its description and notes) holds for each of its pictures.
    const folder = this.ws.entries.find((e) => isFolder(e) && idOf(e) === entry.data?.parent)
    const groupFacts = folder ? [folder.data?.description, folder.data?.note].filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim().slice(0, 600)) : []
    const answer = await agent.label!({ ...current, series, hint: [...new Set([...groupFacts, ...this.hints, ...extra])].join('\n') || undefined, notes: text('notes'), description: current.description || undefined, date: current.date || undefined, subtype: current.subtype || undefined, subtypes: Object.keys(subtypes).length > 0 ? subtypes : undefined, object: otherFields(entry), contexts, known, image }, signal)
    if (!LABEL_FIELDS.some((f) => answer[f] !== undefined)) return undefined
    return { path, picture: preview, current, kind, subtypes, answer, pick: { title: true, subtype: true, date: true, description: true, caption: true, alt: true, teaser: true, summary: true, tags: true }, tagsText: (answer.tags ?? []).join(', '), remarks: [...extra] }
  }

  /** A content: the helper writes the teaser and the summary where there are none and proposes tags, from its text and the pictures it shows. */
  async #content(agent: Agent, entry: Entry, known: string[], signal: AbortSignal, extra: string[]): Promise<Proposal | undefined> {
    const ids = Array.isArray(entry.data?.objects) ? (entry.data!.objects as unknown[]).filter((x): x is string => typeof x === 'string') : []
    const shown = this.ws.entries.filter((e) => typeOf(e) === 'object' && ids.includes(idOf(e))).slice(0, 12)
    await this.ws.ensure(shown.map((e) => e.path))
    const objects = shown.flatMap((e) => {
      const fresh = this.ws.entries.find((x) => x.path === e.path)
      return fresh ? [{ title: titleOf(fresh), description: typeof fresh.data?.description === 'string' ? fresh.data.description : undefined }] : []
    })
    const current = { title: titleOf(entry), subtype: '', date: '', description: '', caption: '', alt: '', teaser: roleText(entry, 'teaser'), summary: roleText(entry, 'summary'), tags: tagsOf(entry) }
    const content = { body: textForModel(entry), teaser: current.teaser, summary: current.summary, topic: topicNameOf(entry, this.ws.entries), objects }
    if (!content.body) return undefined
    const answer = await agent.label!({ title: current.title, caption: '', alt: '', notes: '', tags: current.tags, contexts: [], known, hint: [...this.hints, ...extra].join('\n') || undefined, content }, signal)
    if (!LABEL_FIELDS.some((f) => answer[f] !== undefined)) return undefined
    return { path: entry.path, type: 'content', current, kind: '', subtypes: {}, answer, pick: { title: true, subtype: true, date: true, description: true, caption: true, alt: true, teaser: true, summary: true, tags: true }, tagsText: (answer.tags ?? []).join(', '), remarks: [...extra] }
  }

  /**
   * The person tells a fact about the picture(s) ("Das war beim Stadtfest zur 650-Jahr-Feier"): the selected proposal, or all of them,
   * are made again with it. A fact for all also counts for the pictures still to come. Returns what is wrong, in words.
   */
  async refine(note: string, all: boolean, group = false): Promise<string | undefined> {
    if (!this.agent?.label || !this.open) return 'Es ist nichts zum Hübschen offen.'
    const agent = this.agent
    const targets = all ? [...this.items] : this.items.filter((i) => i.path === this.focus)
    if (!all && targets.length === 0) return 'Es ist kein Vorschlag ausgewählt.'
    if (all) {
      this.hints.push(note)
      // What was proposed before is no model for the new titles when the person corrects it for all.
      this.#titles = new Map()
    } else targets[0].remarks.push(note)
    // A fact for the group stays with it (its notes): every later run for its pictures knows it.
    if (group) this.#keep(note)
    const controller = new AbortController()
    const known = knownTags(this.ws.entries)
    await this.ws.busy.run(this.#label(targets.map((t) => t.path)), async (handle) => {
      let done = 0
      await Promise.all(
        targets.map(async (old) => {
          const entry = this.ws.entries.find((e) => e.path === old.path)
          try {
            const fresh = await this.#one(agent, old.path, known, controller.signal, old.remarks)
            const at = this.items.findIndex((i) => i.path === old.path)
            if (fresh && at >= 0) this.items[at] = fresh
            if (fresh?.answer.title) this.#titles.set(old.path, fresh.answer.title)
          } catch (error) {
            this.failed.push({ title: entry ? titleOf(entry) : old.path, path: old.path, message: error instanceof Error ? error.message : String(error) })
          }
          handle.update({ done: ++done })
        }),
      )
    }, { total: targets.length, cancel: () => controller.abort() })
    return undefined
  }

  /** Writes a fact into the notes of the group the selected (or first) proposal lies in. */
  #keep(note: string): void {
    const item = this.items.find((i) => i.path === this.focus) ?? this.items[0]
    const entry = item && this.ws.entries.find((e) => e.path === item.path)
    const folder = entry && this.ws.entries.find((e) => isFolder(e) && idOf(e) === entry.data?.parent)
    if (!folder) return
    const have = typeof folder.data?.note === 'string' ? folder.data.note.split('\n').map((l) => l.trim()).filter(Boolean) : []
    if (have.includes(note.trim())) return
    this.ws.setTextOf(folder.path, setValue(folder, 'note', 'string', [...have, note.trim()].join('\n')))
  }

  /** Enters what was picked into the pictures and saves it. */
  async apply(only?: Proposal[]): Promise<boolean> {
    const items = only ?? this.items
    await this.ws.ensure(items.map((i) => i.path))
    for (const item of items) {
      let entry: Entry | undefined = this.ws.entries.find((e) => e.path === item.path)
      if (!entry) continue
      const write = (field: string, kind: 'string' | 'tags', value: unknown) => {
        const text = setValue(entry!, field, kind, value)
        this.ws.setTextOf(item.path, text)
        entry = this.ws.entries.find((e) => e.path === item.path)
      }
      const role = (name: 'teaser' | 'summary') => {
        this.ws.setTextOf(item.path, setRole(entry!, name, item.answer[name]!))
        entry = this.ws.entries.find((e) => e.path === item.path)
      }
      if (item.pick.teaser && item.answer.teaser) role('teaser')
      if (item.pick.summary && item.answer.summary) role('summary')
      if (item.pick.title && item.answer.title) write(nameFieldOf('object'), 'string', item.answer.title)
      if (item.pick.description && item.answer.description) write('description', 'string', item.answer.description)
      if (item.pick.date && item.answer.date) write('date', 'string', item.answer.date)
      if (item.pick.subtype && item.answer.subtype) write('subtype', 'string', item.answer.subtype)
      if (item.pick.caption && item.answer.caption) write('caption', 'string', item.answer.caption)
      if (item.pick.alt && item.answer.alt) write('alt', 'string', item.answer.alt)
      if (item.pick.tags && item.answer.tags) write('tags', 'tags', [...new Set([...item.current.tags, ...item.answer.tags])])
      // Marked as corrected, so that the next run leaves it out.
      const tags = tagsOf(entry)
      if (!tags.includes(CORRECTED)) write('tags', 'tags', [...tags, CORRECTED])
    }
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

  /** Leaves this proposal out. */
  discard(item: Proposal): void {
    this.items = this.items.filter((i) => i !== item)
    if (this.focus === item.path) this.focus = undefined
    if (this.items.length === 0 && !this.running && this.queue.length === 0) this.close()
    this.#refill()
  }

  /** While it plays, the next pictures are looked at as long as fewer than `AHEAD` proposals wait. */
  #refill(): void {
    if (this.open && this.auto && !this.running && this.queue.length > 0 && this.items.length < AHEAD) void this.more(false)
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
