// The helper ("Auto") that fills in the form while the person types. While it is on, it looks at the open entry a moment after the last
// change and enters what it can find into every field that is empty: by rules (the type from the name, the address of a building, the
// postal code of the place above), from the Worker (agent.assist: the model for texts, choices, references and tags; the map and
// Wikipedia for coordinates, postal code, address and link). Whoever does not want a field filled switches it off. What the helper
// entered is marked (`filled`) and can be taken back.

import { MODEL, fitsRank } from '@editor/core'
import type { Agent, AssistAnswer, AssistRequest, IndexEntry } from './agent.js'
import { setField } from '@editor/core'
import { calledOf, withSubtype, idOf, inheritedPostalCode, parentIdOf, kindFromName, rankFromName, nameFieldOf, setValue, titleOf, typeOf, type Entry, type FieldKind } from './logic.js'
import type { Log } from './log.svelte.js'
import type { Workspace } from './workspace.svelte.js'

type FieldDef = { kind: string; of?: string; multiline?: boolean; single?: boolean; applies?: readonly string[] }
const defsOf = (entry: Entry): Record<string, FieldDef> | undefined => {
  const type = typeOf(entry)
  return type && MODEL.types[type].class === 'entity' ? (MODEL.types[type].fields as unknown as Record<string, FieldDef>) : undefined
}

/** What the model fills: texts, choices, references and tags. */
const FILLABLE = new Set(['string', 'choice', 'ref', 'tags', 'values'])
/** What the second question (map and Wikipedia) is about; the address and the link only for what they make sense for. */
const FROM_THE_WEB = ['location', 'postal_code', 'address', 'links']
/** Where the switch is kept (per browser). */
const SWITCH = 'editor.auto'
const stored = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(SWITCH) !== 'off'
  } catch {
    return true
  }
}
/** Names shorter than this are not worth a question. */
const MIN_NAME = 3
/** Between two questions to the Worker: its 600 ms (MIN_GAP_MS in server/src/assist.ts) and a little more for the way there. */
export const ASK_GAP_MS = 700

export interface Filled {
  /** Where the value comes from, if it is not the helper's own reading of the name (the map). */
  source?: string
  /** When it was entered: a field entered a moment ago pulses once. */
  at: number
}

const empty = (value: unknown): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)

export class Assistant {
  /** By entry path and field: what the helper entered and the person has not touched since. */
  filled = $state<Record<string, Record<string, Filled>>>({})
  /** Whether a question is on its way (for a quiet sign that the helper is looking). */
  working = $state(false)
  /** By entry path: the fields the question on its way is about (each shows that the helper is looking at it). */
  asking = $state<Record<string, string[]>>({})

  /** The switch "Auto". */
  on = $state(stored())
  /** Whether there is a helper at all (a server that answers); without one the switch is not shown. */
  get available(): boolean {
    return !!this.agent?.assist
  }
  /** By entry path: places the helper made (the places above one that was named); marked until the person has opened them. */
  made = $state<Record<string, true>>({})
  readonly #asked = new Map<string, string>()
  #queue: string[] = []
  /** By path of a place looked at in the background: the entry that led to it (the map search starts around that one). */
  readonly #from = new Map<string, string>()
  #draining = false
  /** The places looked at in the background since the open entry was looked at (a loop in the places stops there). */
  readonly #chain = new Set<string>()
  /** The places the helper made or looked at in the background: they are saved by themselves (the open entry is the person's, it is saved by them). */
  readonly #touched = new Set<string>()
  #timer: ReturnType<typeof setTimeout> | undefined
  /** The earliest moment the next question may go out (the Worker takes one question of a person per 600 ms and refuses the rest with 429). */
  #nextAsk = 0
  #abort: AbortController | undefined

  constructor(
    private readonly ws: Workspace,
    private readonly agent: Agent | undefined,
    private readonly delay = 700,
    private readonly gap = ASK_GAP_MS,
  ) {}

  /** Switches the helper on or off (and remembers it). Switching it on looks at the open entry at once. */
  setOn(on: boolean): void {
    this.on = on
    try {
      globalThis.localStorage?.setItem(SWITCH, on ? 'on' : 'off')
    } catch {
      // not kept: it holds for this page
    }
    this.#say('info', on ? 'Eingeschaltet.' : 'Ausgeschaltet.')
    if (on && this.ws.selected) this.nudge(this.ws.selected.path)
    else this.stop()
  }

  /** One question to the Worker; if it is too busy (429), once more after a moment. */
  async #ask(request: AssistRequest, signal: AbortSignal): Promise<AssistAnswer> {
    const agent = this.agent!
    for (let attempt = 1; ; attempt++) {
      // The open entry and a place in the background ask at the same time: each takes the next free moment, so the Worker refuses neither.
      const now = Date.now()
      const at = Math.max(now, this.#nextAsk)
      this.#nextAsk = at + this.gap
      if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now))
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      try {
        return await agent.assist!(request, signal)
      } catch (error) {
        if ((error as { status?: number }).status !== 429 || signal.aborted || attempt >= 3) throw error
        this.#say('warn', `Der Dienst war ausgelastet, neuer Versuch (${attempt + 1}/3).`)
        await new Promise((resolve) => setTimeout(resolve, 1200 * attempt))
      }
    }
  }

  /** What the Worker says it did (which hits there were, why one was taken). */
  #notes(answer: AssistAnswer): void {
    for (const note of answer.notes ?? []) this.#say('info', note)
  }

  /** Whether this place would lie in itself (directly or through the places above it) if it were put into `parent`. */
  #loops(path: string, parent: string): boolean {
    const own = this.ws.entries.find((e) => e.path === path)
    if (!own) return false
    const id = idOf(own)
    let at: string | undefined = parent
    for (let step = 0; at && step < 64; step++) {
      if (at === id) return true
      const up = this.ws.entries.find((e) => idOf(e) === at)
      at = up ? parentIdOf(up) : undefined
    }
    return false
  }

  /** The log of the editor (a workspace without one, as in some tests, logs nothing). */
  #say(level: 'info' | 'warn' | 'critical', text: string): void {
    ;(this.ws as unknown as { journal?: Log }).journal?.[level]('Auto', text)
  }

  /** The title of the entry with this id, if it is one. */
  #titleOf(id: string): string | undefined {
    const entry = this.ws.entries.find((e) => idOf(e) === id)
    return entry && titleOf(entry)
  }

  /** A value as the log says it: the label of a choice, the name of an entry, the numbers of a location. */
  #shown(entry: Entry, field: string, value: unknown): string {
    const type = typeOf(entry)
    const def = type ? (MODEL.types[type].fields as unknown as Record<string, { options?: Record<string, string> }>)[field] : undefined
    const one = (v: unknown): string => {
      if (typeof v === 'string') return def?.options?.[v] ?? this.#titleOf(v) ?? v
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>
        if (typeof o.lat === 'number') return `${o.lat}, ${o.lon}`
        return String(o.name ?? o.url ?? o.label ?? JSON.stringify(o))
      }
      return String(v)
    }
    const text = (Array.isArray(value) ? value.map(one).join(', ') : one(value)).replace(/\s+/g, ' ')
    return text.length > 90 ? `${text.slice(0, 90)}…` : text
  }

  /** The label of a field, as the form shows it. */
  #label(entry: Entry, field: string): string {
    const type = typeOf(entry)
    if (field === 'subtype') return 'Untertyp'
    return (type && (MODEL.types[type].fields as unknown as Record<string, { label?: string }>)[field]?.label) || field
  }

  /** The person has looked at this entry: it is no longer marked as made by the helper. */
  seen(path: string): void {
    if (this.made[path]) {
      const { [path]: _gone, ...rest } = this.made
      this.made = rest
    }
  }

  /** The entry at this path, if it is the one open (or, for work in the background, whichever it is). */
  #current(path: string, background: boolean): Entry | undefined {
    if (!background && this.ws.selected?.path !== path) return undefined
    return this.ws.entries.find((e) => e.path === path)
  }

  /** The person changed this field: what the helper entered there is no longer marked. */
  edited(path: string, field: string): void {
    if (this.filled[path]?.[field]) {
      const { [field]: _gone, ...rest } = this.filled[path]
      this.filled = { ...this.filled, [path]: rest }
    }
  }

  /** Something in the open entry changed: ask again once it has been quiet for a moment. */
  nudge(path: string): void {
    if (!this.on || !this.agent?.assist) return
    clearTimeout(this.#timer)
    this.#abort?.abort()
    this.#timer = setTimeout(() => void this.#run(path), this.delay)
  }

  /** A form is opened: the entry is looked at afresh, and the log says why not if it cannot be. */
  opened(path: string): void {
    const entry = this.ws.entries.find((e) => e.path === path)
    const title = entry ? titleOf(entry) : path
    if (!this.on) return this.#say('info', `„${title}“ geöffnet: Auto ist aus.`)
    if (!this.agent?.assist) return this.#say('warn', `„${title}“ geöffnet: Auto ist hier nicht verfügbar.`)
    if (!this.ws.editable) return this.#say('warn', `„${title}“ geöffnet: hier kann nichts geändert werden.`)
    this.#say('info', `„${title}“ geöffnet.`)
    this.forget(path)
    this.nudge(path)
  }

  /** The entry is looked at afresh: what was asked about it before is not remembered. */
  forget(path: string): void {
    // The places above it too: they are looked at again with it.
    let at = this.ws.entries.find((e) => e.path === path)
    for (let step = 0; at && step < 16; step++) {
      for (const stage of ['kind', 'fields', 'location']) this.#asked.delete(at.path + stage)
      const parent = parentIdOf(at)
      at = parent ? this.ws.entries.find((e) => idOf(e) === parent) : undefined
    }
  }

  /** The helper enters nothing in this entry any more (it was closed or the person leaves it). */
  stop(): void {
    clearTimeout(this.#timer)
    this.#abort?.abort()
    this.#queue = []
    this.working = false
    this.asking = {}
  }

  /** The fields the helper may fill now: the empty ones it has something for. `web` is for the second question (map, Wikipedia). */
  openFields(entry: Entry, stage: 'fields' | 'location'): string[] {
    const defs = defsOf(entry)
    const type = typeOf(entry)
    if (!defs || !type) return []
    const own = nameFieldOf(type)
    const kind = String(entry.data?.kind)
    return Object.entries(defs)
      .filter(([name, def]) => {
        // Texts are the person's, except the short description.
        if (name === own || (def.multiline && name !== 'description') || !empty(entry.data?.[name])) return false
        if (type === 'place' && !fitsRank(name, entry.data?.subtype)) return false
        if (stage === 'location') {
          if (!FROM_THE_WEB.includes(name)) return false
          if (name === 'postal_code') return (def.applies ?? []).includes(kind)
          if (name === 'address') return type === 'place' && kind === 'building'
          if (name === 'links') return type === 'place' || type === 'organization'
          return true
        }
        // The place above a place comes from the map, not from a guess.
        if (name === 'parent' && type === 'place') return false
        // Facts about a person are never guessed.
        if (type === 'person' && ['born_in', 'died_in', 'residence', 'description'].includes(name)) return false
        if (def.kind === 'values' && (def.of === 'edtf' || def.of === 'text')) return false
        if (def.applies && !def.applies.includes(kind)) return false
        return FILLABLE.has(def.kind) && !FROM_THE_WEB.includes(name)
      })
      .map(([name]) => name)
  }

  /** One look at an entry: with `background`, an entry that is not the open one (a place the helper made), without the sign that it is working. */
  async #run(path: string, background = false, controller = new AbortController()): Promise<void> {
    const agent = this.agent
    const entry = this.#current(path, background)
    if (!background) this.#chain.clear()
    if (!this.on || !agent?.assist || !entry || !this.ws.editable || !defsOf(entry)) {
      if (entry && this.on && !this.ws.editable) this.#say('warn', `„${titleOf(entry)}“ wird nicht angesehen: hier kann nichts geändert werden.`)
      return
    }
    // A place made when "Ortsteil" was a kind of its own: a locality with that rank.
    if (typeOf(entry) === 'place' && entry.data?.kind === 'district') this.#apply(path, { fields: { kind: 'locality', subtype: 'district' }, source: { kind: 'bisher Ortsteil' } }, ['kind'], background)
    // A place made when "Amt" was a rank of its own: now one rank with the Samtgemeinde.
    if (typeOf(entry) === 'place' && entry.data?.subtype === 'office') this.#apply(path, { fields: { subtype: 'joint_municipality' }, source: { subtype: 'bisher Amt' } }, ['subtype'], background)
    const name = calledOf(entry)
    if (name === undefined || name.trim().length < MIN_NAME) return
    // A rule that needs no question: "Amt Lenzen-Elbtalaue" is a locality of that rank.
    const ranked = typeOf(entry) === 'place' ? rankFromName(name) : undefined
    const nowKind = this.#current(path, background)?.data?.kind
    if (ranked && (empty(nowKind) || nowKind === 'locality')) this.#apply(path, { fields: { kind: 'locality', subtype: ranked }, source: { kind: 'aus dem Namen', subtype: 'aus dem Namen' } }, [], background)
    this.#say('info', `„${name.trim()}“ wird angesehen${background ? ' (im Hintergrund)' : ''}.`)
    if (!background) {
      this.#abort = controller
      this.working = true
    }
    try {
      // A rule that needs no question: a place named "Elbstraße" is a street.
      const guess = typeOf(entry) === 'place' && empty(entry.data?.kind) ? kindFromName(name) : undefined
      if (guess) this.#apply(path, { fields: { kind: guess }, source: { kind: 'aus dem Namen' } }, [], background)
      // A place: what the map says it is (kind, the rank of a locality), the place it lies in (made if it does not exist yet). A new place has the kind "Ort" from the start: that is not a choice yet.
      if (typeOf(entry) === 'place' && !guess) {
        try {
          await this.#kind(path, controller, background)
        } catch {
          // this question failing (an older Worker does not know it) must not stop the others
          this.#unask(path)
          if (!controller.signal.aborted) this.#say('warn', `Typ, Rang und „In“ für „${name.trim()}“: die Anfrage ist fehlgeschlagen (ist der Worker veraltet?).`)
        }
      }
      for (const stage of ['fields', 'location'] as const) {
       try {
        const now = this.#current(path, background)
        if (!now || controller.signal.aborted) return
        let open = this.openFields(now, stage)
        // What the place above has is known: no question to the map for it.
        const inherited = stage === 'location' && open.includes('postal_code') ? inheritedPostalCode(now, this.ws.entries) : undefined
        if (inherited) {
          this.#apply(path, { fields: { postal_code: inherited.code }, source: { postal_code: `Von ${inherited.from}` } }, [], background)
          open = open.filter((name) => name !== 'postal_code')
        }
        if (open.length === 0) continue
        const signature = `${stage}|${JSON.stringify(now.data)}|${open.join(',')}`
        if (this.#asked.get(path + stage) === signature) continue
        this.asking = { ...this.asking, [path]: open }
        this.#say('info', `„${name.trim()}“: ${stage === 'fields' ? 'Modell' : 'Karte und Wikipedia'} gefragt (${open.map((f) => this.#label(now, f)).join(', ')}).`)
        const answer = await this.#ask({ stage, type: typeOf(now) ?? null, data: now.data ?? {}, open, index: this.#index(), near: this.#near(path) }, controller.signal)
        this.#unask(path)
        if (controller.signal.aborted) return
        this.#asked.set(path + stage, signature)
        this.#notes(answer)
        if (Object.keys(answer.fields).length === 0) this.#say('info', `„${name.trim()}“: ${stage === 'fields' ? 'das Modell' : 'Karte und Wikipedia'} wusste nichts Sicheres.`)
        this.#apply(path, answer, [], background)
       } catch (error) {
        // one question failing (the model, the map) must not stop the others
        if (controller.signal.aborted || (error as Error)?.name === 'AbortError') throw error
        this.#unask(path)
        this.#say('critical', `„${name.trim()}“: ${(error as Error)?.message ?? 'die Anfrage ist fehlgeschlagen'}`)
       }
      }
      if (!controller.signal.aborted) this.#street(path, background)
    } catch (error) {
      // aborted by the next change: nothing to show, the person goes on typing; anything else is told
      if (!controller.signal.aborted && (error as Error)?.name !== 'AbortError') this.#say('critical', `„${name.trim()}“: ${(error as Error)?.message ?? 'die Anfrage ist fehlgeschlagen'}`)
    } finally {
      if (!background && this.#abort === controller) this.working = false
      this.#unask(path)
      if (!background) void this.#drain()
    }
  }

  /** What the helper made or completed in the background is saved into the Fassung, in one commit (not the entry the person has open). */
  async #save(): Promise<void> {
    const paths = [...this.#touched].filter((p) => p !== this.ws.selected?.path && this.ws.entries.some((e) => e.path === p))
    this.#touched.clear()
    if (paths.length === 0 || !this.ws.sync || !this.ws.editable) return
    try {
      if (!(await this.ws.sync({ wait: false, only: new Set(paths) }))) this.#say('warn', 'Die angelegten Orte konnten nicht gespeichert werden.')
      else this.#say('info', `${paths.length} ${paths.length === 1 ? 'Ort' : 'Orte'} gespeichert.`)
    } catch {
      this.#say('warn', 'Die angelegten Orte konnten nicht gespeichert werden.')
    }
  }

  #unask(path: string): void {
    const { [path]: _gone, ...rest } = this.asking
    this.asking = rest
  }

  /** The places made in the background are looked at one after the other, once the open entry has been looked at. */
  async #drain(): Promise<void> {
    if (this.#draining) return
    this.#draining = true
    try {
      for (let path = this.#queue.shift(); path !== undefined; path = this.#queue.shift()) {
        await this.ws.ensure?.([path])
        this.#touched.add(path)
        await this.#run(path, true)
        await new Promise((resolve) => setTimeout(resolve, Math.min(this.delay, 700)))
      }
    } finally {
      this.#draining = false
      await this.#save()
    }
  }

  /** The third question, for a place: kind, rank and the place above, from the map. */
  async #kind(path: string, controller: AbortController, background: boolean): Promise<void> {
    const agent = this.agent
    const now = this.#current(path, background)
    if (!agent?.assist || !now) return
    const kind = now.data?.kind
    const preset = this.ws.isNew(path) && kind === 'locality' && empty(now.data?.subtype)
    const open = [...(empty(kind) || preset ? ['kind'] : []), ...(empty(now.data?.subtype) && (empty(kind) || kind === 'locality') ? ['subtype'] : []), ...(empty(now.data?.use) && (empty(kind) || preset || kind === 'building') ? ['use'] : []), ...(empty(now.data?.parent) ? ['parent'] : []), ...(empty(now.data?.address) && (empty(kind) || kind === 'building') ? ['address'] : []), ...(empty(now.data?.location) ? ['location'] : []), ...(empty(now.data?.links) ? ['links'] : []), ...(empty(now.data?.postal_code) && (empty(kind) || kind === 'locality') && !inheritedPostalCode(now, this.ws.entries) ? ['postal_code'] : [])]
    const fitting = open.filter((name) => fitsRank(name, now.data?.subtype))
    // The place it lies in may be incomplete (no rank, no place above it) even when this one is complete: it is looked at too.
    const parentId = parentIdOf(now)
    if (parentId) this.#later(parentId, path)
    if (fitting.length === 0) {
      this.#say('info', `„${titleOf(now)}“: bei Typ, Rang und „In“ ist nichts offen.`)
      return
    }
    const signature = `kind|${JSON.stringify(now.data)}|${fitting.join(',')}`
    if (this.#asked.get(path + 'kind') === signature) {
      this.#say('info', `„${titleOf(now)}“: die Karte wurde mit diesem Stand schon gefragt.`)
      return
    }
    this.asking = { ...this.asking, [path]: fitting }
    this.#say('info', `„${titleOf(now)}“: Karte nach Typ, Rang und „In“ gefragt${this.#near(path) ? ' (im Umkreis des Ortes, von dem aus er gefunden wurde)' : ''}.`)
    const answer = await this.#ask({ stage: 'kind', type: 'place', data: now.data ?? {}, open: fitting, index: this.#index(), near: this.#near(path) }, controller.signal)
    this.#unask(path)
    if (controller.signal.aborted) return
    this.#asked.set(path + 'kind', signature)
    this.#notes(answer)
    if (Object.keys(answer.fields).length === 0 && !answer.above?.length) this.#say('warn', `„${titleOf(now)}“: die Karte hat keinen eindeutigen Treffer geliefert.`)
    this.#apply(path, answer, preset ? ['kind'] : [], background)
    if (answer.above?.length) this.#makeAbove(path, answer.above, background)
    // A place above that was there already may be incomplete (no rank, no place above it): it is looked at too, and may lead further up.
    const above = typeof answer.fields.parent === 'string' ? answer.fields.parent : (answer.above?.find((p) => p.id)?.id ?? parentId)
    if (above) this.#later(above, path)
  }

  /** Makes the places above that do not exist yet, from the top down (each in the one above it), and puts the nearest into "In". They are marked, and looked at in the background. */
  #makeAbove(path: string, above: NonNullable<AssistAnswer['above']>, background: boolean): void {
    let parent = above.find((p) => p.id)?.id
    try {
      for (const item of above.filter((p) => !p.id).reverse()) {
        if (item.name.trim().length < MIN_NAME) return
        // Not made twice: a place of this name may have appeared since (the person made it, or another look did).
        const same = this.ws.entries.find((e) => typeOf(e) === 'place' && titleOf(e).trim().toLowerCase() === item.name.trim().toLowerCase())
        if (same) {
          parent = idOf(same)
          continue
        }
        const id = this.ws.make('place', item.name, { parent, kind: 'locality' })
        const made = this.ws.entries.find((e) => idOf(e) === id)
        if (!made) return
        const ranked = setField(made.text, 'subtype', item.subtype, undefined)
        if (ranked.ok) this.ws.setTextOf(made.path, ranked.text)
        this.made = { ...this.made, [made.path]: true }
        // What was entered when it was made counts as entered by the helper too: the form marks it.
        const mark = { at: Date.now(), source: 'Von der Karte' }
        this.filled = { ...this.filled, [made.path]: { kind: mark, subtype: mark, ...(parent ? { parent: mark } : {}) } }
        this.#say('info', `Ort „${item.name}“ angelegt (${MODEL.types.place.subtypes[item.subtype as keyof typeof MODEL.types.place.subtypes] ?? item.subtype}${parent ? `, in „${this.ws.entries.find((e) => idOf(e) === parent) ? titleOf(this.ws.entries.find((e) => idOf(e) === parent)!) : parent}“` : ''}).`)
        this.#from.set(made.path, path)
        this.#touched.add(made.path)
        this.#queue.push(made.path)
        parent = id
      }
    } catch {
      return
    }
    if (parent) this.#apply(path, { fields: { parent }, source: { parent: 'Von der Karte' } }, [], background)
  }

  /** A building in a locality, with a street in its address, lies in that street: the street is made if it does not exist yet. */
  #street(path: string, background: boolean): void {
    const now = this.#current(path, background)
    if (!now || typeOf(now) !== 'place' || now.data?.kind !== 'building' || typeof now.data.address !== 'string') return
    const street = /^(.+?)\s+\d+\s*[a-zA-Z]?\s*(?:,|$)/.exec(now.data.address.trim())?.[1]?.trim()
    if (!street || street.length < MIN_NAME) return
    const holder = this.ws.entries.find((e) => idOf(e) === parentIdOf(now))
    // Only a building that lies in a locality (not already in a street or a square).
    if (!holder || holder.data?.kind !== 'locality') return
    const below = (e: Entry): boolean => {
      for (let at: Entry | undefined = e, step = 0; at && step < 16; step++) {
        if (idOf(at) === idOf(holder)) return true
        const up = parentIdOf(at)
        at = up ? this.ws.entries.find((x) => idOf(x) === up) : undefined
      }
      return false
    }
    const same = this.ws.entries.find((e) => typeOf(e) === 'place' && e.data?.kind === 'street' && titleOf(e).trim().toLowerCase() === street.toLowerCase() && below(e))
    let id: string | undefined = same ? idOf(same) : undefined
    try {
      if (!id) {
        const guessed = kindFromName(street)
        id = this.ws.make('place', street, { parent: idOf(holder), kind: guessed === 'square' ? 'square' : 'street' })
        const made = this.ws.entries.find((e) => idOf(e) === id)
        if (!made) return
        this.made = { ...this.made, [made.path]: true }
        const mark = { at: Date.now(), source: 'Aus der Adresse' }
        this.filled = { ...this.filled, [made.path]: { kind: mark, parent: mark } }
        this.#say('info', `Straße „${street}“ angelegt (in „${titleOf(holder)}“).`)
        this.#from.set(made.path, path)
        this.#touched.add(made.path)
        this.#queue.push(made.path)
      }
    } catch {
      return
    }
    if (id) this.#apply(path, { fields: { parent: id }, source: { parent: 'Aus der Adresse' } }, ['parent'], background)
  }

  /** An entry that was there already is looked at in the background, after the open one. */
  #later(id: string, from: string): void {
    const found = this.ws.entries.find((e) => idOf(e) === id)
    if (!found || this.#chain.has(found.path)) return
    this.#chain.add(found.path)
    this.#from.set(found.path, from)
    if (!this.#queue.includes(found.path)) {
      this.#queue.push(found.path)
      this.#say('info', `„${titleOf(found)}“ gab es schon und wird im Hintergrund vervollständigt.`)
    }
  }

  /** Where the entry that led to this one is, if it knows. */
  #near(path: string): { lat: number; lon: number } | undefined {
    const from = this.#from.get(path)
    // The place that led to this one, else the place it lies in (as far as that knows where it is).
    const own = this.ws.entries.find((e) => e.path === path)
    const above = own ? this.ws.entries.find((e) => idOf(e) === parentIdOf(own)) : undefined
    const at = (from ? this.ws.entries.find((e) => e.path === from)?.data?.location : undefined) ?? above?.data?.location
    const { lat, lon } = (at ?? {}) as { lat?: unknown; lon?: unknown }
    return typeof lat === 'number' && typeof lon === 'number' ? { lat, lon } : undefined
  }

  #index(): IndexEntry[] {
    return this.ws.entries.flatMap((e) => {
      const type = typeOf(e)
      return type && MODEL.types[type].class === 'entity' ? [{ id: idOf(e), type, name: titleOf(e) }] : []
    })
  }

  /** Enters what is still empty; whatever changed while the answer was on its way is left alone. */
  #apply(path: string, answer: AssistAnswer, replace: string[] = [], background = false): void {
    // The kind goes first, then the rank (subtype), which goes with it and says what else the place can have.
    const first = (field: string) => ['kind', 'subtype'].indexOf(field) + 1 || 3
    const order = Object.entries(answer.fields).sort(([a], [b]) => first(a) - first(b))
    for (const [field, value] of order) {
      // A value the model made up for something it does not know ("<UNKNOWN>") is no value.
      if (typeof value === 'string' && /^\s*(<[^>]*>|\[[^\]]*\]|unknown|unbekannt|n\/a|\?)\s*$/i.test(value)) continue
      const now = this.#current(path, background)
      const def = now && (field === 'subtype' ? ({ kind: 'choice' } as FieldDef) : defsOf(now)?.[field])
      if (!now || !def || (typeOf(now) === 'place' && !fitsRank(field, now.data?.subtype)) || !(empty(now.data?.[field]) || replace.includes(field))) continue
      if (field === 'parent' && typeof value === 'string' && this.#loops(path, value)) {
        this.#say('warn', `„${titleOf(now)}“: „In“ nicht gesetzt, der Ort läge sonst in sich selbst.`)
        continue
      }
      const kind = (def.kind === 'ref' && def.single ? 'string' : def.kind === 'choice' ? 'string' : def.kind) as FieldKind
      try {
        const ranked = field === 'subtype' ? withSubtype(now.text, String(value), now.data?.subtype) : undefined
        this.ws.setTextOf(path, ranked?.ok ? ranked.text : setValue(now, field, kind, value))
      } catch {
        continue
      }
      this.#say('info', `„${titleOf(now)}“: ${this.#label(now, field)} = ${this.#shown(now, field, value)}${answer.source?.[field] ? ` (${answer.source[field]})` : ''}`)
      this.filled = { ...this.filled, [path]: { ...this.filled[path], [field]: { at: Date.now(), ...(answer.source?.[field] ? { source: answer.source[field] } : {}) } } }
    }
  }

  /** Takes back what the helper entered in this field (while it is on, it may enter something again at the next change). */
  undo(path: string, field: string): void {
    const now = this.ws.selected
    const def = now && defsOf(now)?.[field]
    if (!now || now.path !== path || !def) return
    const kind = (def.kind === 'ref' && def.single ? 'string' : def.kind === 'choice' ? 'string' : def.kind) as FieldKind
    const blank = kind === 'location' ? { lat: null, lon: null } : kind === 'tags' || kind === 'values' || (kind === 'ref' && !def.single) ? [] : ''
    try {
      this.ws.edit(setValue(now, field, kind, blank))
    } catch {
      return
    }
    this.edited(path, field)
  }
}
