// What the assistant's tool calls do in the app. Looking things up and moving around happen at once. Changes to entries are made to
// the texts, exactly as if the person had typed them: nothing is saved (that is "Fertig"), and a field the person changed in the
// meantime is left alone. Whatever is hard to take back, or that others see (save, delete, rename, submit, accept ...), is only
// prepared: the chat shows a question with a button, and the action is done when the person presses it, not by the assistant.
// The rights and rules are those of the screens: what a button there does not allow, the assistant cannot do.

import { MODEL, fitsRank, isDate, isMoment, revalued, valuesIn, cleanStatement, type Statement, type Value, isWhen, sourcesIn, placeSubtypes, kindSpec, nameSpec, readPeriod, periodText, readValue, relationLabel, ruleProblem, setField, setText, slugify, rolesOf, TEXT_ROLES } from '@editor/core'
import type { ToolCall } from './agent.js'
import { SignedOut } from './api.js'
import { FOLDER_KINDS, withSubtype, autoAddress, cleanRelation, filedAs, holderOf, holds, idOf, isFolder, nameFieldOf, namesOf, parentIdOf, relationsOf, setValue, titleOf, typeOf, withFile, withRelation, withText, withTitle, type Entry, type FolderKind, type Relation } from './logic.js'
import { imagePathsOf } from './labeling.js'
import type { FileEntry } from './prepare.js'
import type { Workspace } from './workspace.svelte.js'

/** An action that waits for the person's "yes". `run` returns what to tell afterwards. */
/** The working name of a group of pictures without a name from the person: the day (or days) they were taken. */
function groupName(pictures: { exif?: { at?: string } }[]): string {
  const days = [...new Set(pictures.map((p) => /^(\d{4})-(\d{2})-(\d{2})/.exec(p.exif?.at ?? '')).filter((m): m is RegExpExecArray => m !== null).map((m) => `${m[1]}-${m[2]}-${m[3]}`))].sort()
  if (days.length === 0) return 'Fotos'
  const text = (day: string): string => day.split('-').reverse().join('.')
  const [first, last] = [days[0], days[days.length - 1]]
  if (first === last) return `Fotos ${text(first)}`
  return first.slice(0, 7) === last.slice(0, 7) ? `Fotos ${text(first).slice(0, 2)}.–${text(last)}` : `Fotos ${text(first)}–${text(last)}`
}

/** What is given by a parameter of its own, never as a field of `fields`. */
const STRUCTURAL = new Set(['id', 'type', 'kind', 'subtype', 'parent', 'of', 'holds'])

export interface Pending {
  label: string
  run(): Promise<string>
  state: 'open' | 'running' | 'done' | 'dismissed'
}

/** `status` is what the app tells (a change made, a call refused), `assistant` what the assistant says, `confirm` a question with a button. */
export interface ChatMessage {
  role: 'user' | 'assistant' | 'status' | 'confirm'
  text: string
  pending?: Pending
  /** What the "Erledigt." was made of, in words: the assistant is told it with the conversation, so that it knows what is done. */
  did?: string
  /** A call that could not be carried out (the person sees it, the assistant is told in the next message). */
  problem?: boolean
  /** A change that is made already: one click takes it back. */
  undo?: { run(): Promise<string>; state: 'open' | 'running' | 'done' }
  /** A question with the ways to go on: a click on one sends it as the answer. */
  choices?: { options: string[]; chosen?: string }
}

interface FieldDef {
  label: string
  kind: string
  /** A field with values: what they are, whether several hold at the same time, whether they have a period. */
  of?: 'edtf' | 'ref' | 'choice' | 'text'
  many?: boolean
  /** A text can stand instead of an entry (an address). */
  free?: boolean
  period?: boolean
  function?: boolean
  at?: boolean
  find?: boolean
  options?: Record<string, string>
  single?: boolean
  parts?: Record<string, FieldDef>
}

/**
 * What was done: the messages for the chat, one answer for each call (what the assistant is told), the entry whose form is to be
 * opened (changed, made or opened), and whether the assistant is to go on because it only looked things up.
 */
export interface Outcome {
  messages: ChatMessage[]
  /** What was done, in words, for the log (the chat only says "Erledigt."). */
  log: string[]
  results: string[]
  /** The picture that goes with the answer to a call (view_image), by the number of the call. */
  images: ({ mime: string; data: string } | undefined)[]
  show?: string
  /** The entries that were made (their paths when they were made). */
  created: string[]
  more: boolean
  /** Some call did not work: the assistant may be told, so that it can make it right. */
  retry: boolean
}

/** The calls that only look or move (and the making of an entity, whose id the assistant needs next); if an answer holds nothing else, the assistant sees what came out and goes on. */
/** The calls whose answer the assistant needs even if it asked for something else in the same answer. */
const INFORMING = new Set(['search', 'read_entry', 'list_changes', 'read_submission'])
const LOOKING = new Set(['view_image', 'search', 'read_entry', 'list_changes', 'read_submission', 'open_entry', 'open_submission', 'show_own_work'])
/** The calls the person is asked about with a button (what others see); the question says it all, so words of the assistant beside them are not shown. */
const ASKING = new Set(['submit_draft', 'accept_submission', 'close_submission', 'comment_submission'])
const MAX_TEXT = 6000
const ID = new RegExp(MODEL.ids.ulid.pattern)

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
const clip = (text: string, max = MAX_TEXT): string => (text.length > max ? `${text.slice(0, max)}\n… (gekürzt)` : text)
const describe = (e: Entry): string => `${typeOf(e) ?? '?'}: ${idOf(e)} — ${titleOf(e)} (${e.path})`

/** What is wrong with a relation at an entry of this type, in words for the person; nothing when it is right. `target`: the type of the counterpart. */
function relationFault(holder: string, relation: Relation, target?: string): string | undefined {
  const typeLabel = (type: string) => MODEL.types[type as keyof typeof MODEL.types]?.label ?? type
  if (!relation.kind) return 'Jede Relation braucht eine Art.'
  const spec = kindSpec(relation)
  if (!spec) return `Die Art „${relation.kind}“ gibt es nicht.`
  if (!spec.on.includes(holder)) return `„${spec.label}“ gibt es bei ${typeLabel(holder)} nicht (nur bei ${spec.on.map(typeLabel).join(', ')}).`
  if (!relation.with) return `„${spec.label}“ braucht ein Gegenüber (${spec.with.label}).`
  if (!spec.nameOptional && !relation.name) return `„${spec.label}“ braucht eine Bezeichnung.`
  if (target && !spec.with.ref.includes(target)) return `„${spec.label}“ braucht als Gegenüber: ${spec.with.ref.map(typeLabel).join(', ')}.`
  return undefined
}

/**
 * Checks a value against the field it is for, and brings it into shape (a single reference may come as a list of one, a list of
 * references as one id). Returns the value, or the reason it cannot be used.
 */
function fitted(def: FieldDef, value: unknown, ids: Set<string>, holder?: string, sources: ReadonlySet<string> = new Set()): { value: unknown } | { problem: string } {
  if (isEmpty(value)) return { value: undefined }
  const no = (problem: string) => ({ problem: `${def.label}: ${problem}` })
  switch (def.kind) {
    case 'edtf': {
      if (typeof value !== 'string') return no('Text erwartet.')
      // No time of day ("2026-01-05T14:03:22" is "2026-01-05"), and nothing that is none.
      const day = value.trim().replace(/^(\d{4}-\d{2}-\d{2})T.*$/, '$1')
      const date = readPeriod(day)
      return date && isDate(date) ? { value: date } : no(`„${day}“ ist kein Datum (1963, 1963-07, 1963-07-14, 196X, 1963?, 1963~, 1960/1969).`)
    }
    case 'string':
    case 'date':
      return typeof value === 'string' ? { value } : no('Text erwartet.')
    case 'boolean':
      return typeof value === 'boolean' ? { value } : no('Ja oder Nein erwartet.')
    case 'choice': {
      const options = Object.keys(def.options ?? {})
      return typeof value === 'string' && options.includes(value) ? { value } : no(`„${String(value)}“ ist keine Möglichkeit (${options.join(', ')}).`)
    }
    case 'ref': {
      const list = (Array.isArray(value) ? value : [value]).filter((id): id is string => typeof id === 'string')
      if (list.length === 0) return no('Eine ID erwartet.')
      const missing = list.find((id) => !ids.has(id))
      if (missing !== undefined) return no(`Den Eintrag „${missing}“ gibt es nicht.`)
      return { value: def.single ? list[0] : list }
    }
    case 'tags': {
      const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
      const good = list.filter((t): t is string => typeof t === 'string' && /^[^\s,](?:[^,]*[^\s,])?$/.test(t.trim()) && t.trim().length <= 60).map((t) => t.trim())
      return good.length === list.length ? { value: [...new Set(good)] } : no('Jeder Tag ist ein kurzer Text ohne Komma.')
    }
    case 'links': {
      const links = Array.isArray(value) ? value : []
      const good = links.filter((l) => isRecord(l) && typeof l.label === 'string' && typeof l.url === 'string' && /^https?:\/\/\S+$/.test(l.url))
      return good.length === links.length ? { value: good } : no('Jeder Link braucht eine Bezeichnung und eine Adresse mit http(s)://.')
    }
    case 'location':
      return isRecord(value) && typeof value.lat === 'number' && typeof value.lon === 'number' ? { value: { lat: value.lat, lon: value.lon } } : no('Breite und Länge als Zahlen erwartet.')
    case 'dates': {
      const list = Array.isArray(value) ? value : []
      const good = list.filter((d) => isRecord(d) && isMoment(d.start) && (d.end === undefined || isMoment(d.end)))
      if (good.length !== list.length) return no('Jeder Termin braucht einen Beginn als Datum (2026-04-04) oder mit Uhrzeit (2026-04-04T19:00), auch ungenau (1728, 1945-04, 1888~).')
      const unknown = list.flatMap((d) => (Array.isArray(d.sources) ? d.sources : [])).find((key) => !sources.has(key))
      if (unknown !== undefined) return no(`Die Quelle „${String(unknown)}“ gibt es im Eintrag nicht.`)
      return { value: list.map((d) => ({ start: d.start, ...(d.end ? { end: d.end } : {}), ...(typeof d.note === 'string' && d.note ? { note: d.note } : {}), ...(Array.isArray(d.sources) && d.sources.length > 0 ? { sources: d.sources } : {}), ...(d.cancelled === true ? { cancelled: true } : {}) })) }
    }
    case 'rule': {
      if (!isRecord(value) || typeof value.rrule !== 'string' || typeof value.start !== 'string') return no('Eine Regel besteht aus rrule und start.')
      const days = value.days === undefined ? undefined : value.days
      if (days !== undefined && (typeof days !== 'number' || !Number.isInteger(days) || days < 1)) return no('days ist eine ganze Zahl ab 1.')
      const problem = ruleProblem({ rrule: value.rrule, start: value.start, ...(days ? { days } : {}) })
      return problem ? no(`Die Regel stimmt nicht (${problem}).`) : { value: { rrule: value.rrule.trim(), start: value.start, ...(days && days > 1 ? { days } : {}) } }
    }
    case 'values': {
      // A plain value is what holds now; an object says more (its period, its sources). Each is checked as the date, reference or choice it is.
      const list = Array.isArray(value) ? value : [value]
      const out: (string | Value)[] = []
      for (const item of list) {
        const plain = isRecord(item) ? item.value : item
        if (typeof plain !== 'string' || !plain) return no('Jede Angabe braucht einen Wert.')
        // A text of its own: what is no option, or (an address) no id of an entry.
        const free = def.of === 'choice' ? !(plain in (def.options ?? {})) : def.free === true && (plain === 'other' || !(ids.has(plain) || ID.test(plain)))
        const nobody = !!def.at && plain === 'unknown'
        const fit = nobody ? { value: 'unknown' } : free ? { value: 'other' } : def.of === 'text' ? { value: plain.trim() } : fitted({ ...def, kind: def.of!, single: true }, plain, ids, holder)
        if ('problem' in fit) return fit
        const said: Value = { value: String(fit.value) }
        if (free && !nobody) said.label = plain
        if (isRecord(item)) {
          if (typeof item.label === 'string' && said.value === 'other') said.label = item.label
          if (typeof item.period === 'string' && item.period) {
            if (!def.period) return no('Hier gibt es keinen Zeitraum.')
            const period = readPeriod(item.period)
            if (!period) return no(`„${item.period}“ ist kein Zeitraum.`)
            said.period = period
          }
          if (typeof item.note === 'string') said.note = item.note
          if (Array.isArray(item.sources)) said.sources = item.sources.filter((key): key is string => typeof key === 'string')
          if (def.function && isRecord(item.as)) said.as = item.as
          if (def.at && isRecord(item.at)) said.at = item.at as unknown as Value['at']
          if (def.find) {
            if (item.original === true) said.original = true
            for (const part of ['reference', 'uri', 'retrieved'] as const) if (typeof item[part] === 'string' && item[part]) said[part] = item[part]
            if (said.uri && !/^https?:\/\/\S+$/.test(said.uri)) return no(`„${said.uri}“ ist keine Adresse im Netz.`)
          }
          const missing = said.sources?.find((key) => !sources.has(key))
          if (missing !== undefined) return no(`Die Quelle „${missing}“ gibt es in diesem Eintrag nicht.`)
        }
        if (said.value === 'other' && !said.label) return no('„other“ braucht eine Bezeichnung (label).')
        out.push(Object.keys(said).length === 1 ? said.value : said)
      }
      return { value: out }
    }
    case 'statements': {
      const out: Partial<Statement>[] = []
      for (const item of Array.isArray(value) ? value : [value]) {
        const said: Record<string, unknown> = isRecord(item) ? { ...item, ...(typeof item.value === 'number' ? { value: String(item.value) } : {}) } : {}
        if (typeof said.label !== 'string' || !said.label.trim() || typeof said.value !== 'string' || !said.value.trim()) return no('Jede Angabe braucht eine Bezeichnung und einen Wert.')
        const period = typeof said.period === 'string' && said.period ? readPeriod(said.period) : undefined
        if (said.period && !period) return no(`„${String(said.period)}“ ist kein Zeitraum.`)
        const keys = Array.isArray(said.sources) ? said.sources.filter((key): key is string => typeof key === 'string') : []
        const missing = keys.find((key) => !sources.has(key))
        if (missing !== undefined) return no(`Die Quelle „${missing}“ gibt es in diesem Eintrag nicht.`)
        out.push(cleanStatement({ label: said.label, value: said.value, period, sources: keys, note: typeof said.note === 'string' ? said.note : undefined })!)
      }
      return { value: out }
    }
    case 'group': {
      // A field made of parts (what is to be recognized: faces, buildings): each part is checked as its own field; the parts that are empty are left out.
      if (!isRecord(value) || !def.parts) return no('Ein Objekt mit Teilen erwartet.')
      const out: Record<string, unknown> = {}
      for (const [key, part] of Object.entries(value)) {
        const partDef = def.parts[key]
        if (!partDef) return no(`„${key}“ gibt es nicht (${Object.keys(def.parts).join(', ')}).`)
        const fit = fitted(partDef, part, ids, holder)
        if ('problem' in fit) return fit
        if (fit.value !== undefined) out[key] = fit.value
      }
      return Object.keys(out).length > 0 ? { value: out } : { value: undefined }
    }
    case 'relations': {
      const list = Array.isArray(value) ? value : []
      const out: Relation[] = []
      for (const item of list) {
        if (!isRecord(item)) return no('Jede Relation braucht eine Art.')
        const relation = cleanRelation(item as unknown as Relation)
        const fault = holder ? relationFault(holder, relation) : !relation.kind ? 'Jede Relation braucht eine Art.' : undefined
        if (fault) return { problem: fault }
        if (relation.with && !ids.has(relation.with)) return no(`Den Eintrag „${relation.with}“ gibt es nicht.`)
        if (relation.period) {
          const period = readPeriod(relation.period)
          if (!period) return no(`„${relation.period}“ ist kein Zeitraum.`)
          relation.period = period
        }
        const missing = relation.sources?.find((key) => !sources.has(key))
        if (missing !== undefined) return no(`Die Quelle „${missing}“ gibt es in diesem Eintrag nicht.`)
        out.push(relation)
      }
      return { value: out }
    }
    default:
      return no('Dieses Feld kann ich nicht ändern.')
  }
}

/** The entry a reference means: its path, else its id. */
function resolve(ref: string, pool: Entry[]): { entry: Entry } | { problem: string } {
  const wanted = ref.trim()
  const byPath = pool.find((e) => e.path === wanted || e.path === `${wanted}.yaml`)
  if (byPath) return { entry: byPath }
  const byId = pool.filter((e) => idOf(e) === wanted)
  if (byId.length === 1) return { entry: byId[0] }
  if (byId.length > 1) return { problem: `„${wanted}“ ist nicht eindeutig: ${byId.map((e) => e.path).join(', ')}. Nimm den Pfad.` }
  // Entries with an id that is no word (objects) are named by what the person calls them: the title, as it is or as an id would be written.
  const key = wanted.toLowerCase()
  const byTitle = pool.filter((e) => e.data && (titleOf(e).trim().toLowerCase() === key || slugify(titleOf(e)) === key))
  if (byTitle.length === 1) return { entry: byTitle[0] }
  if (byTitle.length > 1) return { problem: `„${wanted}“ ist nicht eindeutig: ${byTitle.map((e) => e.path).join(', ')}. Nimm den Pfad.` }
  return { problem: `Einen Eintrag „${wanted}“ gibt es nicht.` }
}

/** Carries out the calls of one answer, one after the other. `openPath` is the entry that was open when the answer came. */
export async function carryOut(calls: ToolCall[], openPath: string | undefined, ws: Workspace, seen?: ReadonlyMap<string, string>): Promise<Outcome> {
  const messages: ChatMessage[] = []
  const results: string[] = []
  const images: Outcome['images'] = []
  /** The picture the call being carried out wants to show the assistant. */
  let seeing: { mime: string; data: string } | undefined
  let target = openPath
  let show: string | undefined
  let refused = false
  /** The group that an object was made in last (or that was made last): the next objects of the answer go there too. */
  let lastGroup: string | undefined

  const note = (text: string): void => {
    messages.push({ role: 'status', text, problem: true })
  }
  const created: string[] = []
  /** A call the assistant made that did not fit the state: it is told and goes on. */
  let unfit = false
  const log: string[] = []
  /** For whom a correction of the pictures holds, said after "Erledigt.". */
  const scopes: string[] = []
  /** Something was done: it goes to the log, and the chat says "Erledigt." once for the answer. */
  const logged = (text: string): void => {
    log.push(text)
  }
  /** What the person said about pictures stays with their group (its KI-Kontext): every later run for them knows it. */
  const keepFacts = (holder: Entry | undefined, facts: string[] | undefined): void => {
    if (!holder || !isFolder(holder) || !facts?.length) return
    const have = typeof holder.data?.ai_context === 'string' ? holder.data.ai_context.split('\n').map((l) => l.trim()).filter(Boolean) : []
    const added = [...new Set(facts.map((f) => f.trim()).filter((f) => f && !have.includes(f)))]
    if (added.length > 0) ws.setTextOf(holder.path, setValue(holder, 'ai_context', 'string', [...have, ...added].join('\n')))
  }
  const ids = () => new Set(ws.entries.map(idOf))
  /** The entry a call means: the one it names, or the open one. */
  const which = (ref: string | undefined, pool: Entry[] = ws.entries): { entry: Entry } | { problem: string } => {
    if (ref !== undefined) return resolve(ref, pool)
    const open = target ? ws.entries.find((e) => e.path === target) : undefined
    return open ? { entry: open } : { problem: 'Dafür muss ein Eintrag geöffnet sein.' }
  }
  const ask = (question: string, label: string, run: () => Promise<string>): string => {
    messages.push({ role: 'confirm', text: question, pending: { label, run, state: 'open' } })
    return 'Die Person wird gefragt und bestätigt mit einem Knopf. Sag nicht, dass es schon getan ist.'
  }

  /** A change that is made: told as a line of the chat, with "Rückgängig", which brings the entries back as `before` had them. Only as long as nothing else was changed since. */
  const done = (text: string, before: ReturnType<Workspace['snapshot']>): void => {
    const after = ws.snapshot()
    log.push(text)
    messages.push({
      role: 'status',
      text: 'Erledigt.',
      did: text,
      undo: {
        state: 'open',
        run: async () => {
          if (!ws.unchangedSince(after)) return 'Seitdem wurde weiter geändert; ich nehme nichts zurück.'
          return (await ws.restore(before)) ? 'Zurückgenommen.' : ws.error || 'Das hat nicht geklappt.'
        },
      },
    })
  }

  /** One field of the entry at `path`. `old` is what the assistant saw. */
  function patch(path: string, field: string, value: unknown, old: unknown, making = false, add = false): void {
    const entry = ws.entries.find((e) => e.path === path)
    if (!entry) return note('Der Eintrag ist nicht mehr da; ich ändere nichts.')
    const type = typeOf(entry)
    if (!type || !entry.data) return note('Der Eintrag ist noch kein gültiges YAML; ich fasse ihn nicht an. Das siehst du im Reiter „YAML“.')
    // What the person changed while the assistant was working is left alone: that is compared with the text the assistant was given,
    // not with what it says it saw (it may name a reference by its title). What the person asks for in the message itself is no such change.
    const snapshot = making ? undefined : seen?.get(path)
    if (snapshot !== undefined && snapshot.trim() !== '') {
      try {
        old = readValue(snapshot, field)
      } catch {
        old = entry.data[field]
      }
    }
    const fields = MODEL.types[type].fields as unknown as Record<string, FieldDef>
    // A new entry cannot have been changed by the person meanwhile: what it already has (set when it was made) is the old value, and the same value is nothing to do.
    if (making) old = entry.data[field]
    // The name is changed with the renaming (the addresses below a place follow); the id and the type are never changed.
    if (field === nameFieldOf(type) || field === 'id' || field === 'type') {
      // Beside a renaming of the same answer the hint is noise.
      if (!making && !calls.some((c) => c.tool === 'rename_entry')) note(`„${field === 'id' ? 'ID' : field === 'type' ? 'Typ' : fields[field]?.label}“ ändert man mit „Umbenennen“.`)
      return
    }
    // The subtype belongs to the kind of an object: one of the subtypes of that kind. Of a place it is the rank of a locality.
    if (field === 'subtype' && (type === 'object' || type === 'place')) {
      const kind = (MODEL.types.object as unknown as { kinds: Record<string, { subtypes: Record<string, string> }> }).kinds[String(entry.data.kind)]
      const options = type === 'place' ? Object.keys(placeSubtypes(entry.data.kind)) : Object.keys(kind?.subtypes ?? {})
      if (value !== undefined && value !== '' && !options.includes(String(value))) return note(`Untertyp: „${String(value)}“ passt nicht (${options.length > 0 ? options.join(', ') : 'dieser Typ hat keine'}).`)
      try {
        const result = withSubtype(entry.text, value === undefined ? undefined : String(value), old)
        if (!result.ok) return note('Untertyp: Das hast du inzwischen geändert; ich lasse es, wie es ist.')
        if (result.text === entry.text) return
        ws.setTextOf(path, result.text)
        show = path
        logged('Untertyp geändert.')
      } catch (error) {
        note((error as Error).message)
      }
      return
    }
    const def = fields[field]
    if (!def || def.kind === 'files' || def.kind === 'text') {
      const unknown = `Das Feld „${field}“ gibt es bei ${MODEL.types[type].label} nicht.`
      // What the assistant adds to a new entry that does not fit is of no use to the person: it goes to the log only.
      return making ? logged(unknown) : note(unknown)
    }
    // A placeholder is no value.
    if (typeof value === 'string' && /^(<[^>]*>|unbekannt|unknown|n\/a|\?)$/i.test(value.trim())) {
      const reason = `${def.label}: „${value.trim()}“ ist kein Wert.`
      return making ? logged(reason) : note(reason)
    }
    if (type === 'place' && value !== undefined && value !== '' && !fitsRank(field, entry.data.subtype)) {
      const reason = `${def.label}: gibt es bei ${MODEL.types.place.subtypes[entry.data.subtype as keyof typeof MODEL.types.place.subtypes]} nicht.`
      return making ? logged(reason) : note(reason)
    }
    const fit = fitted(def, value, ids(), type, new Set(Object.keys(sourcesIn(entry.data))))
    if ('problem' in fit) return note(fit.problem)
    // A list that is added to keeps what it has.
    const have = entry.data[field]
    const list = Array.isArray(fit.value) ? (fit.value as (string | Value)[]) : []
    const merged =
      def.kind === 'values'
        ? revalued(entry.data, field, add ? [...valuesIn(entry.data, field), ...list.filter((v) => typeof v !== 'string' || !valuesIn(entry.data, field).some((h) => h.value === v))] : fit.value)
        : add && Array.isArray(fit.value) && Array.isArray(have)
          ? [...have, ...(fit.value as unknown[]).filter((v) => !have.some((h) => JSON.stringify(h) === JSON.stringify(v)))]
          : fit.value
    try {
      const result = setField(entry.text, field, merged, add && Array.isArray(have) ? have : old)
      if (!result.ok) return note(`${def.label}: Das hast du inzwischen geändert; ich lasse es, wie es ist.`)
      if (result.text === entry.text) return
      ws.setTextOf(path, result.text)
      show = path
      logged(merged === undefined ? `${def.label} entfernt.` : `${def.label} geändert.`)
    } catch (error) {
      note((error as Error).message)
    }
  }

  /** Puts the files dropped into the chat (by their names) into the `files` of an object; what could not be put in is told. */
  function attach(path: string, names: string[]): string {
    const entry = ws.entries.find((e) => e.path === path)
    if (!entry?.data) return 'Der Eintrag ist noch kein gültiges YAML.'
    const chosen: number[] = []
    const problems: string[] = []
    for (const name of names) {
      const staged = ws.stagedTarget.find((s) => !chosen.includes(s.id) && s.name === name)
      if (staged) chosen.push(staged.id)
      else problems.push(`Eine fertig hochgeladene Datei „${name}“ gibt es nicht.`)
    }
    const done = ws.attachStaged(path, chosen)
    problems.push(...done.problems)
    const taken = done.taken.length
    if (taken > 0) {
      show = path
      logged(`${taken === 1 ? 'Eine Datei' : `${taken} Dateien`} zu „${titleOf(entry)}“ hinzugefügt.`)
    }
    for (const problem of problems) note(problem)
    return [taken > 0 ? `${taken} Datei(en) hinzugefügt.` : '', ...problems].filter(Boolean).join(' ')
  }

  /** What the call answers (shown to the person as notes, told to the assistant as text). */
  /** What a rename or move would do, to ask the person about: the question, the button, one line for it, and what the button does. Or why it is not possible. */
  async function prepareMove(call: Extract<ToolCall, { tool: 'rename_entry' }>): Promise<string | { line: string; run: () => Promise<string | undefined> }> {
      const found = which(call.entry)
      if ('problem' in found) return note(found.problem), found.problem
      const { entry } = found
      const type = typeOf(entry)
      if (!type || !entry.data) return note('Der Eintrag ist noch kein gültiges YAML.'), 'Kein gültiges YAML.'
      if (call.name.includes('/')) return note('Das ist eine ID oder ein Pfad, kein Name; ich benenne nicht um.'), 'Der Name muss so geschrieben sein, wie ihn Leute lesen ("Elbstraße"), keine ID und kein Pfad.'

      /** The entry with its new name. */
      const named = () => {
        const current = ws.entries.find((e) => e.path === entry.path)!
        return withText(current, withTitle(current, call.name))
      }
      await ws.ensure([entry.path])
      try {
        named()
      } catch (error) {
        return note((error as Error).message), (error as Error).message
      }
      const run = async (): Promise<string | undefined> => {
        await ws.select(entry.path)
        ws.edit(named().text)
        // Saved together by the caller: one commit, not one per entry.
        return (await ws.finish(undefined, { sync: false })) ? undefined : ws.error || 'Das hat nicht geklappt.'
      }
      return { line: `${titleOf(entry)} → ${call.name}`, run }
  }

  /** Renames or moves, made at once and saved in one commit; the chat tells them in one line each, with "Rückgängig". */
  async function performMoves(items: Exclude<Awaited<ReturnType<typeof prepareMove>>, string>[], verb: string, problems: string[] = []): Promise<string> {
    const before = ws.snapshot()
    const lines: string[] = []
    let failure: string | undefined
    for (const item of items) {
      failure = await item.run()
      if (failure) break
      lines.push(item.line)
    }
    if (lines.length > 0 && !failure && !(await ws.sync())) failure = ws.error || 'Das hat nicht geklappt.'
    if (lines.length > 0) done(lines.length === 1 ? `${verb}: ${lines[0]}` : `${verb}:\n${lines.join('\n')}`, before)
    if (failure) note(failure)
    const rest = [...(failure ? [failure] : []), ...problems]
    return lines.length > 0 ? `Erledigt (${verb}): ${lines.join('; ')}.${rest.length > 0 ? ` Nicht gemacht: ${rest.join(' ')}` : ''}` : rest.join(' ')
  }

  /** All renames of one answer together. */
  async function renameAll(renames: Extract<ToolCall, { tool: 'rename_entry' }>[]): Promise<string> {
    const prepared: Exclude<Awaited<ReturnType<typeof prepareMove>>, string>[] = []
    const problems: string[] = []
    for (const call of renames) {
      const one = await prepareMove(call)
      if (typeof one === 'string') problems.push(one)
      else prepared.push(one)
    }
    return prepared.length === 0 ? problems.join(' ') : performMoves(prepared, 'Umbenannt', problems)
  }

  async function one(call: ToolCall): Promise<string | undefined> {
    switch (call.tool) {
      case 'clarify':
        messages.push({ role: 'assistant', text: call.question, choices: { options: call.options } })
        return undefined
      case 'say':
        if (!calls.some((c) => ASKING.has(c.tool))) messages.push({ role: 'assistant', text: call.text })
        return undefined

      // --- looking ---
      case 'lookup':
        // Done by the Worker; it is only here so that the answer goes back with the others.
        return call.text
      case 'search': {
        const words = call.query.toLowerCase().split(/\s+/).filter(Boolean)
        const hits = ws.entries
          .filter((e) => (call.type ? typeOf(e) === call.type : true))
          .filter((e) => {
            const hay = `${e.path} ${namesOf(e).join(' ')}`.toLowerCase()
            return words.every((w) => hay.includes(w))
          })
          .sort((a, b) => Number(titleOf(b).toLowerCase().includes(words[0] ?? '')) - Number(titleOf(a).toLowerCase().includes(words[0] ?? '')))
        if (hits.length === 0) return 'Nichts gefunden.'
        return [...hits.slice(0, 15).map(describe), ...(hits.length > 15 ? [`… und ${hits.length - 15} weitere`] : [])].join('\n')
      }
      case 'read_entry': {
        const found = resolve(call.entry, ws.entries)
        if ('problem' in found) return found.problem
        await ws.ensure([found.entry.path])
        return clip(ws.entries.find((e) => e.path === found.entry.path)?.text ?? found.entry.text)
      }
      case 'list_changes': {
        const lines = [
          ...ws.changes.map((c) => `${c.kind === 'new' ? 'neu' : c.kind === 'changed' ? 'geändert' : 'gelöscht'}: ${c.entry.path}`),
          ...ws.dirty.map((e) => `ungespeichert: ${e.path}`),
        ]
        return lines.length > 0 ? clip(lines.join('\n')) : 'Die Fassung hat keine Änderungen, und nichts ist ungespeichert.'
      }
      case 'read_submission': {
        const sub = ws.submissions.find((s) => s.number === call.number)
        if (!sub) return `Die Fassung #${call.number} gibt es nicht.`
        const { detail, comments } = await ws.review.peek(call.number)
        const blocked = ws.review.blockReason(detail)
        const checks = { none: 'keine', pending: 'läuft', success: 'bestanden', failure: 'fehlgeschlagen' }[detail.checks]
        return clip(
          [
            `#${sub.number} „${sub.name}“ von ${sub.author}, ${sub.state}. Automatische Prüfung: ${checks}. ${blocked ? `Nicht annehmbar: ${blocked}` : 'Annehmbar.'}`,
            `Einträge${detail.truncated ? ' (nicht alle)' : ''}:`,
            ...detail.items.slice(0, 40).map((i) => `- ${{ added: 'neu', modified: 'geändert', removed: 'gelöscht' }[i.kind]}: ${i.path}`),
            comments.length > 0 ? 'Kommentare:' : 'Keine Kommentare.',
            ...comments.slice(-10).map((c) => `- ${c.author}: ${c.body.slice(0, 300)}`),
          ].join('\n'),
        )
      }

      // --- moving around ---
      case 'open_entry': {
        const found = resolve(call.entry, ws.entries)
        if ('problem' in found) return found.problem
        await ws.select(found.entry.path)
        target = found.entry.path
        show = found.entry.path
        return `Geöffnet: ${found.entry.path}\n${clip(ws.entries.find((e) => e.path === found.entry.path)?.text ?? found.entry.text)}`
      }
      case 'open_submission': {
        const sub = ws.submissions.find((s) => s.number === call.number)
        if (!sub) return `Die Fassung #${call.number} gibt es nicht.`
        if (sub.state !== 'draft' && sub.state !== 'submitted') return 'Diese Fassung ist abgeschlossen; lesen kann ich sie mit read_submission.'
        if (!(await ws.work(sub))) return 'Es gibt noch ungespeicherte Änderungen. Die Person entscheidet erst, ob sie gespeichert oder verworfen werden; gewechselt ist noch nicht.'
        target = undefined
        return `Du arbeitest jetzt in der Fassung „${sub.name}“ von ${sub.author}; Änderungen werden dort gespeichert.`
      }
      case 'show_own_work':
        if (!(await ws.switchTo(ws.ownDraft?.branch))) return 'Es gibt noch ungespeicherte Änderungen. Die Person entscheidet erst, ob sie gespeichert oder verworfen werden; gewechselt ist noch nicht.'
        target = ws.selectedPath
        return 'Du bist wieder bei deiner eigenen Fassung.'

      // --- the review (also of the submissions of others) ---
      case 'accept_submission':
      case 'close_submission':
      case 'comment_submission': {
        const sub = ws.submissions.find((s) => s.number === call.number)
        if (!sub) return `Die Fassung #${call.number} gibt es nicht.`
        const label = `#${sub.number} „${sub.name}“ von ${sub.author}`
        if (call.tool === 'accept_submission') {
          const own = sub.state === 'draft' && ws.draft?.number === sub.number
          if (sub.state !== 'submitted' && !own) return 'Angenommen werden kann nur, was vorgeschlagen ist, oder dein eigener Entwurf.'
          if (own) {
            return ask(`Deine Fassung ${label} sofort annehmen? Sie wird sofort Teil der Hauptfassung, ohne jede Durchsicht von anderen.`, 'Annehmen', async () => ((await ws.acceptNow()) ? `Fassung #${sub.number} angenommen.` : ws.review.error || ws.error || 'Das hat nicht geklappt.'))
          }
          const { detail } = await ws.review.peek(sub.number)
          const blocked = ws.review.blockReason(detail)
          if (blocked) {
            note(`${label} lässt sich nicht annehmen: ${blocked}`)
            return `Nicht annehmbar: ${blocked}`
          }
          return ask(`Fassung ${label} annehmen? Sie wird dann Teil der Hauptfassung.`, 'Annehmen', async () => {
            return (await ws.review.act('merge', sub.number)) ? `Fassung #${sub.number} angenommen.` : ws.review.error || 'Das hat nicht geklappt.'
          })
        }
        if (call.tool === 'close_submission') {
          if (sub.state !== 'submitted' && sub.state !== 'draft') return 'Diese Fassung ist schon abgeschlossen.'
          return ask(`Fassung ${label} verwerfen?`, 'Verwerfen', async () => {
            return (await ws.review.act('close', sub.number)) ? `Fassung #${sub.number} verworfen.` : ws.review.error || 'Das hat nicht geklappt.'
          })
        }
        return ask(`Diesen Kommentar unter ${label} schreiben?\n„${call.text}“`, 'Schreiben', async () => {
          return (await ws.review.comment(call.text, sub.number)) ? 'Kommentar geschrieben.' : ws.review.error || 'Das hat nicht geklappt.'
        })
      }
    }

    // Everything else changes the own work.
    if (!ws.editable) {
      if (!refused) note(ws.readonlyReason ?? 'Du kannst hier nichts ändern.')
      refused = true
      return 'Nicht möglich: ' + (ws.readonlyReason ?? 'nur zum Lesen.')
    }

    switch (call.tool) {
      case 'patch':
      {
        const found = call.entry !== undefined ? which(call.entry) : target ? { entry: { path: target } } : undefined
        if (!found) note('Dafür muss ein Eintrag geöffnet sein.')
        else if ('problem' in found) note(found.problem)
        else {
          await ws.ensure([found.entry.path])
          patch(found.entry.path, call.field, call.value, call.old, false, call.add === true)
        }
        return undefined
      }
      case 'set_text': {
        if (target) await ws.ensure([target])
        const entry = target ? ws.entries.find((e) => e.path === target) : undefined
        const type = entry && typeOf(entry)
        if (!entry || !type) note('Dafür muss ein Eintrag geöffnet sein.')
        else if (!('text' in MODEL.types[type].fields)) note(`${MODEL.types[type].label} hat keine Texte.`)
        else if (!(TEXT_ROLES as readonly string[]).includes(call.role)) note(`Die Textart „${call.role}“ gibt es nicht.`)
        else if (!(rolesOf(entry.data?.kind) as readonly string[]).includes(call.role)) note(`Dieser Typ hat keine Textart „${MODEL.textRoles[call.role as keyof typeof MODEL.textRoles].label}“.`)
        else {
          try {
            const text = setText(entry.text, call.role, call.value)
            if (text !== entry.text) {
              ws.setTextOf(entry.path, text)
              show = entry.path
              logged(`Text „${MODEL.textRoles[call.role as keyof typeof MODEL.textRoles].label}“ geändert.`)
            }
          } catch (error) {
            note((error as Error).message)
          }
        }
        return undefined
      }
      case 'create_entry': {
        let path: string
        let usedGroup: string | undefined
        try {
          // An object needs its kind first (it decides the files and fields): the one the assistant named, else by what the files are.
          const staged = (call.files ?? []).map((n) => ws.stagedTarget.find((s) => s.name === n)?.entry)
          const kind = call.type === 'object' ? (call.kind ?? (staged.length === 1 && String(staged[0]?.mime ?? '').startsWith('image/') ? 'image' : 'document')) : undefined
          // What a folder holds (`holds`): the kind named, else what the open entry is filed as.
          const open = ws.entries.find((e) => e.path === ws.selectedPath)
          const holding: FolderKind | undefined = call.type === 'folder' ? (FOLDER_KINDS.find((k) => k === call.holds) ?? (open ? filedAs(open) : undefined)) : FOLDER_KINDS.find((k) => k === call.type)
          if (call.type === 'folder' && !holding) throw new Error('Was der Ordner enthält, fehlt (holds).')
          // What it lies in (`parent`): the one named (by id, path or name), else the open entry if that can hold it, else the folder used last in this answer.
          const canHold = (e: Entry): boolean => (call.type === 'place' ? holds(e) : isFolder(e) && e.data?.of === holding)
          const candidates = ws.entries.filter(canHold)
          const named = (ref: string): Entry | undefined => {
            const found = resolve(ref, ws.entries)
            if ('entry' in found) return found.entry
            const same = candidates.filter((e) => titleOf(e).trim().toLowerCase() === ref.trim().toLowerCase())
            return same.length === 1 ? same[0] : undefined
          }
          let parent: string | undefined
          if (call.parent) {
            const holder = named(call.parent)
            if (!holder || !canHold(holder)) throw new Error(`„${call.parent}“ passt hier nicht als Oberbegriff.`)
            parent = idOf(holder)
          } else if (call.type !== 'place' && !call.top) {
            const holder = open && canHold(open) ? open : candidates.find((e) => idOf(e) === lastGroup)
            if (holder) parent = idOf(holder)
          }
          usedGroup = call.type !== 'place' ? parent : undefined
          ws.create(call.type, call.name, { parent, kind, of: call.type === 'folder' ? holding : undefined })
          path = ws.selectedPath!
        } catch (error) {
          note((error as Error).message)
          return undefined
        }
        target = path
        show = path
        created.push(path)
        const madeEntry = ws.entries.find((e) => e.path === path)
        if (madeEntry && isFolder(madeEntry)) lastGroup = idOf(madeEntry)
        else if (usedGroup) lastGroup = usedGroup
        logged(`${MODEL.types[call.type].label} „${call.name}“ angelegt.`)
        // The rank belongs to a locality, the use to a building, a free name of a kind to another place: the kind follows from them.
        if (call.type === 'place' && !call.fields?.kind && (call.subtype || call.fields?.use || call.fields?.label)) patch(path, 'kind', call.subtype ? 'locality' : call.fields?.use ? 'building' : 'other', undefined, true)
        if (call.subtype && (call.type === 'object' || call.type === 'place')) patch(path, 'subtype', call.subtype, undefined, true)
        for (const [field, value] of Object.entries(call.fields ?? {})) if (!STRUCTURAL.has(field) || (field === 'kind' && call.type === 'place')) patch(path, field, value, undefined, true)
        if (call.type === 'object' && call.files?.length) attach(path, call.files)
        // A house that lies in no place yet goes where its name or address says (the parent and the kind).
        const homeless = ws.entries.find((e) => e.path === path)
        const holder = homeless && holderOf(homeless, ws.entries)
        if (homeless && holder) {
          ws.edit(setValue(homeless, 'parent', 'ref', idOf(holder.parent)))
          const moved = ws.entries.find((e) => e.path === path)
          if (moved && moved.data?.kind === undefined) ws.edit(setValue(moved, 'kind', 'string', 'building'))
        }
        // A building named like "Gummern 3" in a place gets its address from there (unless the chat gave one).
        const placed = ws.entries.find((e) => e.path === path)
        const address = placed && !('address' in (call.fields ?? {})) ? autoAddress(placed, ws.entries) : undefined
        if (placed && address) ws.edit(setValue(placed, 'address', 'string', address))
        // An entity that was made for a reference is told with its id, so that the assistant can go on with it.
        const made = ws.entries.find((e) => e.path === path)
        // An entity or a group that was made is told with its id, so that the assistant can go on (the objects of the group).
        if (!made) return undefined
        if (call.type === 'folder') return `Angelegt: Ordner „${call.name}“, id ${idOf(made)}. Lege jetzt die Einträge darin an (parent: diese id).`
        return call.type === 'object' ? `Angelegt: Objekt „${call.name}“, id ${idOf(made)}.` : `Angelegt: ${call.type} „${call.name}“, id ${idOf(made)}.`
      }
      case 'add_relation': {
        const found = which(call.entry)
        if ('problem' in found) return note(found.problem), found.problem
        const type = typeOf(found.entry)
        if (!type || !('relations' in MODEL.types[type].fields)) {
          const problem = `${type ? MODEL.types[type].label : 'Dieser Eintrag'} hat keine Relationen.`
          return note(problem), problem
        }
        await ws.ensure([found.entry.path])
        const entry = ws.entries.find((e) => e.path === found.entry.path)
        const def = MODEL.types[type].fields.relations as unknown as FieldDef
        const fit = fitted(def, [{ kind: call.kind, with: call.with, period: call.period, name: call.name, note: call.note }], ids(), type)
        if (!entry || 'problem' in fit) {
          const problem = !entry ? 'Der Eintrag ist nicht mehr da.' : (fit as { problem: string }).problem
          return note(problem), problem
        }
        const relation = (fit.value as Relation[])[0]
        if (relation.with === idOf(entry)) return note('Ein Eintrag kann keine Relation mit sich selbst haben.'), 'Mit sich selbst geht nicht.'
        const counterpart = relation.with ? ws.entries.find((e) => idOf(e) === relation.with) : undefined
        const fault = relationFault(type, relation, counterpart && typeOf(counterpart))
        if (fault) return note(fault), fault
        if (relationsOf(entry).some((r) => r.kind === relation.kind && r.name === relation.name && r.with === relation.with && r.period === relation.period)) return note(`Die Relation „${relationLabel(relation, entry.data)}“ gibt es schon.`), 'Gibt es schon.'
        const inverse = nameSpec(relation)?.inverse
        if (inverse && counterpart && relationsOf(counterpart).some((r) => r.kind === relation.kind && r.name === inverse && r.with === idOf(entry))) return note(`Die Relation steht schon bei „${titleOf(counterpart)}“.`), 'Gibt es schon, bei der anderen Seite.'
        try {
          ws.setTextOf(entry.path, withRelation(entry, relation))
        } catch (error) {
          return note((error as Error).message), (error as Error).message
        }
        show = entry.path
        logged(`Relation „${relationLabel(relation, entry.data)}“ (${[counterpart ? titleOf(counterpart) : '', relation.period ? periodText(relation.period) : ''].filter(Boolean).join(', ')}) bei „${titleOf(entry)}“ hinzugefügt.`)
        return undefined
      }
      case 'make_pictures': {
        // One object for each picture the message is about, in the order they were taken. The files are matched here, never by the model.
        const pictures = ws.stagedTarget
          .filter((s) => String(s.entry?.mime ?? '').startsWith('image/'))
          .sort((a, b) => (a.exif?.at ?? '￿').localeCompare(b.exif?.at ?? '￿') || a.name.localeCompare(b.name, 'de', { numeric: true }))
        if (pictures.length === 0) return note('Es sind keine Bilder ausgewählt.'), 'Keine Bilder.'
        // The pictures lie in a group: the one named (parent), a new one at the top level when the message names an occasion (group)
        // or when there is none to put them in, else the object folder that is open or was made in this answer.
        let parent = call.parent
        if (!parent) {
          const open = ws.entries.find((e) => e.path === ws.selectedPath)
          const folder = (e: Entry | undefined): Entry | undefined => (e && isFolder(e) && e.data?.of === 'object' ? e : undefined)
          const usable = call.group?.trim() ? undefined : (folder(open) ?? folder(lastGroup ? ws.entries.find((e) => idOf(e) === lastGroup) : undefined))
          if (usable) parent = idOf(usable)
          else {
            const made = await one({ tool: 'create_entry', type: 'folder', name: call.group?.trim() || groupName(pictures), holds: 'object', top: true })
            if (made?.startsWith('Angelegt') === false) return made
            parent = lastGroup
          }
        }
        for (const picture of pictures) {
          const exif = picture.exif
          // A working title says what it is and when it was taken, so that the pictures can be told apart until the naming replaces it.
          const kind = exif?.yaw !== undefined || exif?.height !== undefined ? 'Luftaufnahme' : 'Foto'
          const when = exif?.at ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/.exec(exif.at) : null
          const name = when ? `${kind} ${when[3]}.${when[2]}.${when[1]}, ${when[4]}` : kind
          const given = Object.fromEntries(Object.entries(call.fields ?? {}).filter(([key]) => !STRUCTURAL.has(key)))
          const fields: Record<string, unknown> = { ...(exif?.taken && !('date' in given) ? { date: exif.taken } : {}), ...given }
          const made = await one({ tool: 'create_entry', type: 'object', name, kind: 'image', subtype: call.subtype ?? 'photo', parent, fields, files: [picture.name] })
          if (made?.startsWith('Angelegt') === false) return made
        }
        keepFacts(lastGroup ? ws.entries.find((e) => idOf(e) === lastGroup) : undefined, call.facts)
        const group = lastGroup ? resolve(lastGroup, ws.entries) : undefined
        if (group && 'entry' in group && ws.labeling.available && !ws.labeling.running) {
          const paths = imagePathsOf(group.entry, ws.entries)
          if (paths.length > 0) {
            void ws.labeling.run(paths, call.facts ?? [])
            logged(`Hübschen von ${paths.length} ${paths.length === 1 ? 'Bild' : 'Bildern'} gestartet. Die Vorschläge stehen zur Prüfung bereit.`)
          }
        }
        return `Angelegt: ${pictures.length} Objekte.`
      }
      case 'label_images': {
        // Without an entry: the group the objects of this answer were made in, else the open entry.
        // Several entries are marked and none is named: all the marked ones.
        const several = call.entry === undefined && !lastGroup && ws.marked.length > 1
        const found = several ? { entry: undefined } : call.entry === undefined && lastGroup ? resolve(lastGroup, ws.entries) : which(call.entry)
        if ('problem' in found) return note(found.problem), found.problem
        const paths = several ? [...new Set(ws.marked.flatMap((p) => { const e = ws.entries.find((x) => x.path === p); return e ? imagePathsOf(e, ws.entries) : [] }))] : imagePathsOf(found.entry!, ws.entries)
        if (paths.length === 0) return note('Da sind keine Bilder.'), 'Keine Bilder.'
        if (!ws.labeling.available) return note('Das Hübschen steht hier nicht zur Verfügung.'), 'Nicht verfügbar.'
        if (ws.labeling.running) return 'Läuft schon.'
        // The group the pictures lie in keeps what was said about them.
        const first = ws.entries.find((e) => e.path === paths[0])
        keepFacts(ws.entries.find((e) => isFolder(e) && idOf(e) === parentIdOf(first)), call.facts)
        void ws.labeling.run(paths, call.facts ?? [])
        logged(`Hübschen von ${paths.length} ${paths.length === 1 ? 'Bild' : 'Bildern'} gestartet. Die Vorschläge stehen zur Prüfung bereit.`)
        return undefined
      }
      case 'view_image': {
        // The picture of the entry given, the open one, or the first of the marked ones; of a folder or a content the first picture below it.
        const first = call.entry === undefined && ws.marked.length > 1 ? ws.entries.find((e) => e.path === ws.marked[0]) : undefined
        const found = first ? { entry: first } : which(call.entry)
        if ('problem' in found) return found.problem
        const entry = found.entry
        const objects = typeOf(entry) === 'content' && Array.isArray(entry.data?.objects) ? ws.entries.filter((e) => (entry.data!.objects as unknown[]).includes(idOf(e))).map((e) => e.path) : []
        const path = (typeOf(entry) === 'content' ? objects : imagePathsOf(entry, ws.entries)).find((p) => ws.entries.find((e) => e.path === p)?.data?.kind === 'image')
        if (!path) return 'Da ist kein Bild.'
        seeing = await ws.pictureOf(path)
        return seeing ? `Das Bild von „${titleOf(ws.entries.find((e) => e.path === path)!)}“ ist angehängt.` : 'Das Bild konnte nicht geladen werden.'
      }
      case 'rewrite_texts': {
        // The marked entries (when several), else the open one.
        const paths = ws.marked.length > 1 ? [...ws.marked] : target ? [target] : []
        if (paths.length === 0) return note('Dafür muss ein Eintrag geöffnet oder markiert sein.'), 'Kein Eintrag.'
        if (!ws.canRewrite) return note('Das Umschreiben steht hier nicht zur Verfügung.'), 'Nicht verfügbar.'
        const before = ws.snapshot()
        const result = await ws.rewriteTexts(call.field, call.instruction, paths)
        if (result.problem) return note(result.problem), result.problem
        if (result.changed === 0) return note('Es gab nichts zu ändern.'), 'Keine Änderung nötig.'
        done(`${{ title: 'Titel', caption: 'Bildunterschriften', alt: 'Alternativtexte', description: 'Beschreibungen' }[call.field]} von ${result.changed} ${result.changed === 1 ? 'Eintrag' : 'Einträgen'} geändert: ${call.instruction}`, before)
        return undefined
      }
      case 'refine_correction': {
        const forGroup = call.group === true
        const several = call.all === true || forGroup ? 0 : ws.labeling.items.filter((i) => ws.marked.includes(i.path)).length
        const problem = await ws.labeling.refine(call.note, call.all === true || forGroup, forGroup)
        // No review of proposals is open: the fact is about the entry that is open, which the assistant is told (the person is not bothered with it).
        if (problem?.startsWith('Es ist nichts zum Hübschen')) {
          unfit = true
          return 'No review of proposals is open, so nothing can be refined. The fact is about the open entry: put it into that entry yourself (patch, e.g. about with add true; make the places or people that are missing with create_entry) and do not ask the person to select anything.'
        }
        if (problem) return note(problem), problem
        scopes.push(forGroup ? 'Für die Gruppe.' : call.all ? 'Für alle.' : several > 1 ? `Für diese ${several} Bilder.` : 'Dieses Bild.')
        logged(`Vorschlag angepasst (${forGroup ? 'Gruppe' : call.all ? 'alle Vorschläge' : 'ausgewählter Vorschlag'}): ${call.note}`)
        return undefined
      }
      case 'attach_files': {
        const found = which(call.entry)
        if ('problem' in found) return note(found.problem), found.problem
        if (typeOf(found.entry) !== 'object') return 'Dateien gehören zu Objekten.'
        return attach(found.entry.path, call.files)
      }
      case 'make_news': {
        const found = which(call.entry)
        if ('problem' in found) return note(found.problem), found.problem
        const before = ws.snapshot()
        const result = await ws.makeNews(found.entry.path, call.moved_from)
        if (result.problem) return note(result.problem), result.problem
        done(`Neuigkeit zu „${titleOf(found.entry).trim()}“ angelegt.`, before)
        return undefined
      }
      case 'rename_draft':
        await ws.rename(call.name)
        logged(`Fassung umbenannt in „${call.name}“.`)
        return undefined

      case 'save': {
        const n = ws.dirty.length
        if (n === 0) {
          note('Es gibt nichts zu speichern.')
          return 'Nichts ungespeichert.'
        }
        if (!(await ws.finish(() => true))) return note(ws.error || 'Das hat nicht geklappt.'), ws.error || 'Das hat nicht geklappt.'
        logged(n === 1 ? 'Eine Änderung gespeichert.' : `${n} Änderungen gespeichert.`)
        return 'Gespeichert.'
      }
      case 'discard_unsaved': {
        const found = which(undefined)
        if ('problem' in found) return note(found.problem), found.problem
        const { entry } = found
        if (!ws.dirty.some((e) => e.path === entry.path)) {
          note(`An „${titleOf(entry)}“ ist nichts ungespeichert.`)
          return 'Nichts ungespeichert.'
        }
        await ws.select(entry.path)
        ws.revert()
        logged(`Ungespeichertes an „${titleOf(entry)}“ verworfen.`)
        return 'Verworfen.'
      }
      case 'take_back': {
        const pool = ws.changes.map((c) => c.entry)
        const found = resolve(call.entry, pool)
        if ('problem' in found) return note(found.problem), found.problem
        const change = ws.changes.find((c) => c.entry.path === found.entry.path)
        if (!change) return note('Dazu gibt es keine gespeicherte Änderung.'), 'Keine gespeicherte Änderung.'
        await ws.discard(change.entry.path)
        logged(`Änderung an „${titleOf(change.entry)}“ zurückgenommen.`)
        return 'Zurückgenommen.'
      }
      case 'delete_entry': {
        const found = which(call.entry)
        if ('problem' in found) return note(found.problem), found.problem
        const { entry } = found
        const refs = ws.referencesTo(entry.path)
        const before = ws.snapshot()
        await ws.select(entry.path)
        if (!(await ws.remove())) return note(ws.error || 'Das hat nicht geklappt.'), ws.error || 'Das hat nicht geklappt.'
        done(`Gelöscht: ${titleOf(entry)}${refs > 0 ? ` (${refs === 1 ? 'ein Verweis' : `${refs} Verweise`} entfernt)` : ''}`, before)
        return 'Gelöscht.'
      }
      case 'merge_entries': {
        const gone = which(call.entry)
        if ('problem' in gone) return note(gone.problem), gone.problem
        const stays = which(call.into)
        if ('problem' in stays) return note(stays.problem), stays.problem
        if (gone.entry.path === stays.entry.path) return 'Das ist derselbe Eintrag.'
        const refs = ws.referencesTo(gone.entry.path)
        const before = ws.snapshot()
        if (!(await ws.mergeInto(stays.entry.path, [gone.entry.path]))) return note(ws.error || 'Das hat nicht geklappt.'), ws.error || 'Das hat nicht geklappt.'
        done(`Zusammengeführt: ${titleOf(gone.entry)} → ${titleOf(stays.entry)}${refs > 0 ? ` (${refs === 1 ? 'ein Verweis' : `${refs} Verweise`} umgeleitet)` : ''}`, before)
        return 'Zusammengeführt.'
      }
      case 'add_context': {
        const found = which(call.entry)
        if ('problem' in found) return note(found.problem), found.problem
        await ws.ensure([found.entry.path])
        const entry = ws.entries.find((e) => e.path === found.entry.path) ?? found.entry
        if (!('ai_context' in (MODEL.types[typeOf(entry) as keyof typeof MODEL.types]?.fields ?? {}))) return 'Dieser Eintrag hat kein Feld „KI-Kontext“.'
        const fact = call.fact.trim()
        const have = typeof entry.data?.ai_context === 'string' ? entry.data.ai_context.split('\n').map((l) => l.trim()).filter(Boolean) : []
        if (have.includes(fact)) return 'Das steht schon im KI-Kontext.'
        const before = ws.snapshot()
        ws.setTextOf(entry.path, setValue(entry, 'ai_context', 'string', [...have, fact].join('\n')))
        done(`KI-Kontext von „${titleOf(entry)}“: ${fact}`, before)
        return 'Eingetragen.'
      }
      case 'rename_entry': {
        const prepared = await prepareMove(call)
        if (typeof prepared === 'string') return prepared
        return performMoves([prepared], 'Umbenannt')
      }
      case 'submit_draft': {
        if (!ws.draft && ws.dirty.length === 0) return note('Es gibt keine Fassung im Entwurf, die sich vorschlagen ließe.'), 'Kein Entwurf.'
        return ask(`Deine Fassung${ws.draft ? ` „${ws.draft.name}“` : ''} vorschlagen? Danach kann das Team sie annehmen.`, 'Vorschlagen', async () => ((await ws.submit()) ? 'Vorgeschlagen.' : ws.error || 'Das hat nicht geklappt.'))
      }
    }
  }

  // Several renames in one answer are made together, in one commit.
  const renames = calls.filter((c): c is Extract<ToolCall, { tool: 'rename_entry' }> => c.tool === 'rename_entry')
  for (const call of calls) {
    const before = messages.length
    let result: string | undefined
    try {
      if (call.tool === 'rename_entry' && renames.length > 1) result = call === renames[0] ? await renameAll(renames) : 'Steht in der ersten Umbenennung.'
      else result = await one(call)
    } catch (error) {
      if (error instanceof SignedOut) throw error
      result = (error as Error).message
      note(result)
    }
    results.push(result ?? (messages.slice(before).map((m) => m.text).join(' ') || 'ok'))
    images.push(seeing)
    seeing = undefined
  }
  // What was done is said once: "Erledigt." (with "Rückgängig" where that is possible), the words are in the log.
  if (log.length > 0 && !messages.some((m) => m.undo)) messages.push({ role: 'status', text: ['Erledigt.', ...new Set(scopes)].join(' '), did: log.join(' ') })
  // The assistant goes on when it only looked, or when a lookup in the answer has an answer it has not seen (it came with other calls).
  const looksOnly = calls.length > 0 && calls.every((c) => LOOKING.has(c.tool) || c.tool === 'create_entry' || c.tool === 'lookup')
  const unseen = calls.some((c) => INFORMING.has(c.tool) || (c.tool === 'lookup' && !c.seen))
  return { messages, log, results, images, show, created, more: looksOnly || unseen || unfit, retry: messages.some((m) => m.problem) }
}
