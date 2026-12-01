// What the editor does with entries, without any screen: reading one, finding its problems, changing a field,
// making a new one. The texts stay YAML texts all along, so that comments and the author's formatting survive.

import type { FileEntry } from './prepare.js'
import { MODEL, canLieIn, parseAddress, streetKey, relationLabel, relationProblems, checkEvent, checkGroups, occurrences, checkParent, checkPath, checkRefs, periodStart, refsOf, entryPath, objectId, readObject, replaceIds, replaceIdsAt, setField, setId, setText, slugify, validateEntryYaml, type EntryType, type IndexEntry as Line, type Issue, type Lookup } from '@editor/core'

export type Data = Record<string, unknown>

/** An entry in the editor: where it lies, the version the server has (none for a new one), and the text now and as saved. */
export interface Entry {
  path: string
  sha?: string
  saved: string
  text: string
  /** The text, parsed (undefined while it is not valid YAML). */
  data?: Data
  /** Only the line of the index is known (see `makeStub`): the text is a marker, the data is what the index has. */
  unloaded?: true
}

/** What stands for the text of an entry whose file is not read: the version it would have (YAML never starts with an @). */
export const marker = (sha: string): string => `@${sha}`
export const isMarker = (text: string | undefined): boolean => text !== undefined && text.startsWith('@')

/** An entry as far as the index tells: enough for the tree, the search, the references and the checks of the others; the file is read when it is opened. */
export function makeStub(line: Line): Entry {
  const data: Data = { id: line.id ?? line.path, type: line.type, [line.type in MODEL.types ? nameFieldOf(line.type as EntryType) : 'name']: line.title }
  for (const key of ['kind', 'subtype', 'parent', 'parents', 'date', 'refs', 'tags', 'relates'] as const) if (line[key] !== undefined) data[key] = line[key]
  if (line.recurring) data.recurring = true
  if (line.names) data.other_names = line.names.map((name) => ({ name }))
  if (line.postal) data.postal_code = line.postal
  if (line.hint) data[line.type === 'content' ? 'published' : 'address'] = line.hint
  const text = marker(line.sha)
  return { path: line.path, sha: line.sha, saved: text, text, data, unloaded: true }
}

/** The ids an entry refers to: from its fields, or (an entry that is not read) from the index. */
export const refsIn = (entry: Entry): string[] => (entry.unloaded ? ((entry.data?.refs as string[] | undefined) ?? []) : entry.data ? refsOf(entry.data) : [])

export const makeEntry = (path: string, text: string, sha?: string, saved = text): Entry => ({ path, sha, saved, text, data: readObject(text) })

export function withText(entry: Entry, text: string): Entry {
  const { unloaded: _read, ...rest } = entry
  return { ...rest, text, data: readObject(text) }
}

export const isDirty = (entry: Entry) => entry.text !== entry.saved

/** The id: as the entry says, else from where it lies (an entity: the path below the folder of its type; others: the file name). */
export const idOf = (entry: Entry): string => {
  if (typeof entry.data?.id === 'string') return entry.data.id
  const path = entry.path.replace(/\.yaml$/, '')
  return path.startsWith('entities/') ? path.split('/').slice(2).join('/') : (path.split('/').pop() ?? '')
}
export const typeOf = (entry: Entry): EntryType | undefined => (typeof entry.data?.type === 'string' && entry.data.type in MODEL.types ? (entry.data.type as EntryType) : undefined)

/** What a person calls it: the name, the title, or at last the id. */
/** All the names an entry goes by: its own, then its other ones. */
export const namesOf = (entry: Entry): string[] => [titleOf(entry), ...(Array.isArray(entry.data?.other_names) ? (entry.data!.other_names as { name?: unknown }[]).flatMap((n) => (typeof n?.name === 'string' ? [n.name] : [])) : [])]

export function titleOf(entry: Entry): string {
  const d = entry.data
  for (const key of ['name', 'title']) if (typeof d?.[key] === 'string' && d[key]) return d[key] as string
  return idOf(entry)
}

/** Every problem of an entry: the shape, where it lies, and where its references lead. */
export function issuesOf(entry: Entry, all: Entry[]): Issue[] {
  const own = validateEntryYaml(entry.text)
  if (own.length > 0 || !entry.data) return own
  const index = new Map<string, { type: string; data?: Data }>()
  for (const e of all) {
    const type = typeOf(e)
    if (type) index.set(idOf(e), { type, data: e.data })
  }
  const lookup: Lookup = (id) => index.get(id)
  return [...checkPath(entry.path, entry.data), ...checkRefs(entry.data, lookup), ...checkParent(entry.data, (id) => index.get(id)), ...checkGroups(entry.data, (id) => index.get(id)), ...checkEvent(entry.data)]
}

/** The field an issue belongs to: "/about/1" is about, "/text/teaser" is text. "/" belongs to none. */
/** What an issue says, in words for the person: "Name fehlt". */
const WORDS: [RegExp, string][] = [
  [/^not a subtype of /, 'Das ist kein Untertyp dieses Typs'],
  [/^does not apply to /, 'Gilt nicht für diesen Typ'],
  [/^a file of .* has the role /, 'Diese Datei hat nicht die Rolle, die dieser Typ verlangt'],
  [/^the pages are numbered \(num\)$/, 'Die Seiten sind nummeriert (num)'],
  [/ has at most \d+ files?$/, 'Dieser Typ hat nicht so viele Dateien'],
  [/ has no files of its own$/, 'Eine Gruppe hat keine eigenen Dateien'],
  [/ has to be in a group$/, 'Gehört in mindestens eine Gruppe'],
  [/^storage is external: say where/, 'Anderswo abgelegt: bitte die Fundstelle angeben'],
  [/^external only goes with storage: external$/, 'Eine Fundstelle gehört nur zu „Anderswo“'],
  [/ is not a group$/, 'Das ist keine Gruppe'],
  [/^an object cannot be in itself/, 'Ein Objekt kann nicht in sich selbst liegen'],
  [/^not a valid id: a ULID/, 'Keine gültige ID (ULID in Kleinbuchstaben, 26 Zeichen)'],
  [/^a one-off event needs a date$/, 'Ein einmaliges Ereignis braucht mindestens einen Termin'],
  [/^not a date$/, 'Kein gültiges Datum'],
  [/^the end is before the start$/, 'Das Ende liegt vor dem Beginn'],
  [/^the start of the rule is no date$/, 'Der Beginn der Regel ist kein Datum'],
  [/^the rule is not an RRULE$/, 'Das ist keine RRULE'],
  [/^the rule needs FREQ/, 'FREQ fehlt (DAILY, WEEKLY, MONTHLY oder YEARLY)'],
  [/^BYEASTER and BYADVENT cannot be used together$/, 'BYEASTER und BYADVENT gehen nicht zusammen'],
  [/^(BYEASTER|BYADVENT) needs numbers of days/, 'BYEASTER und BYADVENT brauchen ganze Zahlen (Tage), zum Beispiel BYEASTER=-1'],
  [/^(BYEASTER|BYADVENT) goes with FREQ=YEARLY$/, 'BYEASTER und BYADVENT gehören zu FREQ=YEARLY'],
  [/^(BYEASTER|BYADVENT) cannot be combined with (\w+)$/, 'BYEASTER und BYADVENT gehen nur mit FREQ, INTERVAL, COUNT und UNTIL'],
  [/^(INTERVAL|COUNT) needs a number$/, 'INTERVAL und COUNT brauchen eine ganze Zahl'],
  [/^UNTIL needs a date/, 'UNTIL braucht ein Datum, zum Beispiel 20301231'],
  [/^the rule is not valid/, 'Keine gültige RRULE'],
]

/** What an issue of the model says, in German where the editor knows it (else as it is). */
export function issueText(message: string): string {
  return WORDS.find(([pattern]) => pattern.test(message))?.[1] ?? message
}

export function describeIssue(entry: Entry, issue: Issue): string {
  const type = typeOf(entry)
  const fields = (type ? MODEL.types[type].fields : {}) as Record<string, { label: string }>
  const missing = /^missing field "(.+)"$/.exec(issue.message)
  if (missing) return `${fields[missing[1]]?.label ?? missing[1]} fehlt`
  if (/cannot lie in itself/.test(issue.message)) return 'Ein Ort kann nicht in sich selbst liegen'
  const label = fields[fieldOfIssue(issue) ?? '']?.label
  return label ? `${label}: ${issueText(issue.message)}` : issueText(issue.message)
}

/** What an entry is called in a list: its name, or for a new one without a name "Neu: Ereignis". */
export function shownTitle(entry: Entry): string {
  const type = typeOf(entry)
  const name = type ? entry.data?.[nameFieldOf(type)] : undefined
  return type && !name ? `Neu: ${MODEL.types[type].label}` : titleOf(entry)
}

/** The ids a reference field must not offer: the entry itself, and for the place it lies in also the places that lie in it (a circle). */
export function excludedTargets(entry: Entry, field: string, all: Entry[]): string[] {
  const out = new Set([idOf(entry)])
  if (field === 'parent') {
    for (let grew = true; grew; ) {
      grew = false
      for (const e of all) {
        const parent = e.data?.parent
        if (!out.has(idOf(e)) && typeof parent === 'string' && out.has(parent)) {
          out.add(idOf(e))
          grew = true
        }
      }
    }
  }
  if (field === 'parents') {
    // Only groups hold objects, and a group cannot be put into one that lies in it (a circle).
    for (let grew = true; grew; ) {
      grew = false
      for (const e of all) {
        const parents = Array.isArray(e.data?.parents) ? e.data.parents : []
        if (!out.has(idOf(e)) && parents.some((p: unknown) => typeof p === 'string' && out.has(p))) {
          out.add(idOf(e))
          grew = true
        }
      }
    }
    for (const e of all) if (typeOf(e) === 'object' && e.data?.kind !== 'group') out.add(idOf(e))
  }
  return [...out]
}

export const fieldOfIssue = (issue: Issue): string | undefined => issue.path.split('/')[1] || undefined

/** The entries by type, in the order of the model, each group sorted by what people call the entries. */
export function groups(entries: Entry[], filter = ''): { type: EntryType; label: string; entries: Entry[] }[] {
  const needle = filter.trim().toLowerCase()
  const match = (e: Entry) => !needle || namesOf(e).some((n) => n.toLowerCase().includes(needle)) || idOf(e).includes(needle)
  return (Object.keys(MODEL.types) as EntryType[])
    .map((type) => ({ type, label: MODEL.types[type].label, entries: entries.filter((e) => typeOf(e) === type && match(e)).sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'de')) }))
    .filter((g) => g.entries.length > 0)
}

export type FieldKind = 'string' | 'choice' | 'boolean' | 'date' | 'ref' | 'links' | 'tags' | 'location' | 'dates' | 'rule' | 'text' | 'files' | 'group' | 'relations' | 'names' | 'former' | 'other'

/** One relation of an entry, read as a sentence: its kind (`kind`, of the catalog; or `role`, free text), the counterpart (`with`, none for "Kneipe"), when, from where. */
export interface Relation {
  kind?: string
  role?: string
  with?: string
  period?: string
  sources?: string[]
  note?: string
}

/** A relation without the parts that are empty, the texts trimmed. */
export function cleanRelation(relation: Relation): Relation {
  const out: Record<string, unknown> = {}
  const role = (relation.role ?? '').trim()
  if (relation.kind) out.kind = relation.kind
  else if (role) out.role = role
  for (const part of ['with', 'period', 'note'] as const) {
    const value = relation[part]?.trim()
    if (value) out[part] = value
  }
  if (relation.sources && relation.sources.length > 0) out.sources = relation.sources
  return out as unknown as Relation
}

/** The relations without the ones with `id` as the counterpart, and `id` out of the sources. */
export function withoutTarget(list: Relation[], id: string): Relation[] {
  return list.flatMap((relation) => {
    const sources = relation.sources?.filter((s) => s !== id)
    const next: Relation = { ...relation }
    if (sources && sources.length !== relation.sources?.length) {
      if (sources.length > 0) next.sources = sources
      else delete next.sources
    }
    if (relation.with === id) return []
    return [next]
  })
}

/** The relations an entry has, as written. */
export const relationsOf = (entry: Entry): Relation[] => (Array.isArray(entry.data?.relations) ? (entry.data!.relations as unknown[]).filter((r): r is Relation => typeof r === 'object' && r !== null && (typeof (r as Relation).kind === 'string' || typeof (r as Relation).role === 'string')) : [])

/** The relations that are complete for an entry of this type: a kind or a role, and what the kind needs. The others are still being written. */
export const completeRelations = (type: string | undefined, list: Relation[]): Relation[] => list.map(cleanRelation).filter((r) => type !== undefined && relationProblems(type, r).length === 0)

/** The ids the relations of an entry are with (from the index for an entry that is not read). */
export const relatesIn = (entry: Entry): string[] => (entry.unloaded ? (Array.isArray(entry.data?.relates) ? (entry.data!.relates as string[]) : []) : relationsOf(entry).flatMap((r) => (r.with ? [r.with] : [])))

/** The entries that have a relation with `id` (the index tells, without reading the files). */
export const referrersOf = (id: string, entries: Entry[]): Entry[] => entries.filter((e) => idOf(e) !== id && relatesIn(e).includes(id))

/** The relations other entries have with `id`, read from the entries that are loaded: sorted by kind, then by when. */
export function incomingRelations(id: string, entries: Entry[]): { from: Entry; relation: Relation }[] {
  const found = referrersOf(id, entries).flatMap((from) => (from.unloaded ? [] : relationsOf(from).filter((r) => r.with === id).map((relation) => ({ from, relation }))))
  return found.sort((a, b) => relationLabel(a.relation).localeCompare(relationLabel(b.relation), 'de') || periodStart(a.relation.period) - periodStart(b.relation.period) || titleOf(a.from).localeCompare(titleOf(b.from), 'de'))
}

/** The text of an entry with one more relation. Refuses (throws) when the relation is not complete. */
export function withRelation(entry: Entry, relation: Relation): string {
  const next = cleanRelation(relation)
  const type = typeOf(entry)
  if (!type || relationProblems(type, next).length > 0) throw new Error('Die Relation ist nicht vollständig.')
  return setValue(entry, 'relations', 'relations', [...relationsOf(entry), next])
}

/** Sets one field. An empty value takes the field out of the entry. The text is the one thing it is based on, so nothing can clash. */
export function setValue(entry: Entry, field: string, kind: FieldKind, value: unknown): string {
  let v: unknown = value
  if (kind === 'links') v = (value as { label: string; url: string }[]).filter((l) => l.label.trim() && l.url.trim())
  if (kind === 'names') v = (value as { name: string }[]).filter((n) => n.name.trim())
  if (kind === 'tags') v = [...new Set((value as string[]).map((t) => t.trim()).filter(Boolean))]
  if (kind === 'dates') v = (value as { start: string }[]).filter((d) => d.start)
  if (kind === 'rule') {
    const { rrule, start } = value as { rrule: string; start: string }
    v = rrule.trim() && start ? { rrule: rrule.trim(), start } : undefined
  }
  if (kind === 'location') {
    const { lat, lon } = value as { lat: number | null; lon: number | null }
    v = typeof lat === 'number' && typeof lon === 'number' && !Number.isNaN(lat) && !Number.isNaN(lon) ? { lat, lon } : undefined
  }
  if (kind === 'relations') {
    const list = completeRelations(typeOf(entry), value as Relation[])
    v = list.length > 0 ? list : undefined
  }
  if (kind === 'former') {
    const list = (value as { with?: unknown; period?: unknown }[]).filter((r) => typeof r.with === 'string' && r.with !== '').map((r) => ({ with: r.with, ...(typeof r.period === 'string' && r.period ? { period: r.period } : {}) }))
    v = list.length > 0 ? list : undefined
  }
  if (kind === 'boolean' && value === false) v = undefined
  if (kind === 'files' && (value as unknown[]).length === 0) v = undefined
  if (kind === 'group') {
    // The parts that are empty go; without any part the field goes.
    const parts = Object.entries(value as Record<string, unknown>).filter(([, part]) => (Array.isArray(part) ? part.length > 0 : typeof part === 'string' ? part.trim() !== '' : part !== undefined && part !== null))
    v = parts.length > 0 ? Object.fromEntries(parts) : undefined
  }
  const result = setField(entry.text, field, v, entry.data?.[field])
  if (!result.ok) throw new Error(`The field "${field}" has changed in the meantime.`)
  return result.text
}

/**
 * The list of files of an object with one more file: the role it has follows from the kind of the object (the first role of the kind; a file of
 * what is kept elsewhere is a thumbnail), pages are numbered on, and an object that has room for one file takes the new one in place of the old.
 */
export function withFile(existing: FileEntry[], file: FileEntry, kind: string, external: boolean): { files: FileEntry[] } | { problem: string } {
  const rule = ((MODEL.types.object as unknown as { kinds: Record<string, { files?: { roles?: readonly string[]; numbered?: boolean; max?: number } }> }).kinds[kind]?.files ?? {}) as { roles?: readonly string[]; numbered?: boolean; max?: number }
  if (existing.some((f) => f.sha256 === file.sha256)) return { problem: 'Diese Datei gehört schon dazu.' }
  if (!external && rule.max === 0) return { problem: 'Dieses Objekt hat keine eigenen Dateien.' }
  const entry: FileEntry = { ...file, role: external ? 'thumbnail' : (rule.roles?.[0] ?? 'main') }
  if (!external && rule.max === 1) return { files: [entry] }
  if (!external && rule.max !== undefined && existing.length >= rule.max) return { problem: `Hier sind höchstens ${rule.max} Dateien vorgesehen.` }
  if (rule.numbered && !external) entry.num = Math.max(0, ...existing.map((f) => (typeof f.num === 'number' ? f.num : 0))) + 1
  return { files: [...existing, entry] }
}

/** The files with the numbers (of the pages) following the order of the list again: after a file moved or was removed. */
export const renumbered = (files: FileEntry[]): FileEntry[] => files.map((file, i) => ({ ...file, num: i + 1 }))

/** The list with the file `by` places further (negative: earlier); the same list when it cannot move. Numbered files get their numbers anew. */
export function movedFile(files: FileEntry[], sha: string, by: number, numbered: boolean): FileEntry[] {
  const from = files.findIndex((f) => f.sha256 === sha)
  const to = from + by
  if (from < 0 || to < 0 || to >= files.length) return files
  const next = [...files]
  next.splice(to, 0, ...next.splice(from, 1))
  return numbered ? renumbered(next) : next
}

export const setRole = (entry: Entry, role: string, value: string): string => setText(entry.text, role, value)

/** Where a new entry is to be made, as a place in the tree suggests it: the type (if the place decides it), the folder, the parent and the kind of a place. */
export interface NewContext {
  type?: EntryType
  /** Entities: the folder below the folder of the type ("gummern", "schnackenburg/elbstrasse"). Contents: the topic. */
  folder: string
  parent?: string
  kind?: string
  /** An object: the group it is made in. */
  group?: string
}

export interface NewOptions {
  /** The place a new place lies in. */
  parent?: string
  kind?: string
  /** The group a new object is in (its `parents`). */
  group?: string
  /** Whether a file path is in use: if so, a number is put at the end of the name part of the file (erika-mueller-2.yaml). */
  taken?: (path: string) => boolean
}

/** The folders of a path typed by a person: slugs between slashes, empty parts dropped. */

/**
 * A new entry of this type with the name (or title) given. Its id is a ULID, made once; the file is named after the name and stays
 * as it is when the name changes. An entity lies in the folder of its type, a content in the topic it is filed in, an object is named by its id.
 */
export function newEntry(type: EntryType, label: string, folder = '', random?: (bytes: Uint8Array) => Uint8Array, options: NewOptions = {}): Entry {
  const t = MODEL.types[type]
  const slug = t.class === 'object' ? objectId(undefined, random) : slugify(label)
  if (!slug) throw new Error('Der Name ergibt keine gültige ID: mindestens ein Buchstabe oder eine Ziffer.')
  const field = 'name' in t.fields ? 'name' : 'title'
  const quoted = JSON.stringify(label.trim())
  const topic = folder.split('/').map(slugify).filter(Boolean).join('/')
  if (t.class === 'content' && !topic) throw new Error('Ein Inhalt gehört in ein Thema (Ordner): bitte eines angeben.')
  const pathFor = (file: string) => entryPath(type, file, t.class === 'content' ? topic : undefined)
  let file = slug
  if (t.class !== 'object') for (let n = 2; options.taken?.(pathFor(file)); n++) file = `${slug}-${n}`
  const id = t.class === 'object' ? slug : objectId(undefined, random)
  const extra = `${options.kind && 'kind' in t.fields ? `kind: ${options.kind}\n` : ''}${options.parent && 'parent' in t.fields ? `parent: ${options.parent}\n` : ''}${options.group && 'parents' in t.fields ? `parents:\n  - ${options.group}\n` : ''}`
  return makeEntry(pathFor(file), `id: ${id}\ntype: ${type}\n${field}: ${quoted}\n${extra}`, undefined, '')
}

const typeAt = (dir: string): EntryType | undefined => (Object.keys(MODEL.types) as EntryType[]).find((t) => MODEL.types[t].class === 'entity' && MODEL.types[t].dir === dir)

/** The objects as a tree of groups: a group is a root if it is in none; an object that is in no (existing) group is loose. One object can be in several groups. */
export interface GroupIndex {
  /** Every object by id. */
  byId: Map<string, Entry>
  /** The groups without a group above them. */
  roots: Entry[]
  /** Objects (not groups) that are in no group that exists. */
  loose: Entry[]
  /** The objects in a group, groups first, then by title. */
  members: Map<string, Entry[]>
  /** The groups an object is in. */
  up: Map<string, string[]>
}

export const isGroup = (e: Entry): boolean => typeOf(e) === 'object' && e.data?.kind === 'group'

export function groupIndex(entries: Entry[]): GroupIndex {
  const objects = entries.filter((e) => typeOf(e) === 'object')
  const byId = new Map(objects.map((e) => [idOf(e), e]))
  const up = new Map<string, string[]>()
  const members = new Map<string, Entry[]>()
  const roots: Entry[] = []
  const loose: Entry[] = []
  for (const e of objects) {
    const listed = Array.isArray(e.data?.parents) ? (e.data!.parents as unknown[]).filter((p): p is string => typeof p === 'string') : []
    const parents = [...new Set(listed)].filter((id) => id !== idOf(e) && byId.get(id) && isGroup(byId.get(id)!))
    up.set(idOf(e), parents)
    if (parents.length === 0) (isGroup(e) && listed.length === 0 ? roots : loose).push(e)
    for (const id of parents) members.set(id, [...(members.get(id) ?? []), e])
  }
  const order = (a: Entry, b: Entry) => Number(isGroup(b)) - Number(isGroup(a)) || titleOf(a).localeCompare(titleOf(b), 'de', { numeric: true })
  for (const list of members.values()) list.sort(order)
  roots.sort(order)
  loose.sort(order)
  return { byId, roots, loose, members, up }
}

/** A place that other places lie in: a locality, a street or a square. */
export const holds = (e?: Entry): e is Entry => !!e && typeOf(e) === 'place' && ['locality', 'street', 'square'].includes(String(e.data?.kind))

/** What a new place in a street or on a square is: a building. */
const kindIn = (parent: Entry | undefined) => (['street', 'square'].includes(String(parent?.data?.kind)) ? 'building' : undefined)

/**
 * What a new entry at the node `path` of the tree is like. `own`: the place the node stands for. A new place gets that place as its
 * parent; directly under "Orte" it is a locality.
 */
export function newContextFor(path: string, own?: Entry): NewContext | undefined {
  const [top, second, ...rest] = path.split('/')
  if (top === 'entities' && second === undefined) return undefined // the types below it have a plus each
  if (top === 'contents') return { type: 'content', folder: [second, ...rest].filter(Boolean).join('/') }
  if (top === 'objects') return second === undefined ? { type: 'object', folder: '' } : undefined // the folders below are made by the app
  if (holds(own)) return newContextBelow(own)
  const type = typeAt(`${top}/${second}`)
  if (!type || rest.length > 0) return undefined
  return { type, folder: '', ...(type === 'place' ? { kind: 'locality' } : {}) }
}

/** A place that could hold others (a street without houses): a new place goes into it. */
export function newContextBelow(e: Entry): NewContext | undefined {
  return holds(e) ? { type: 'place', folder: '', parent: idOf(e), kind: kindIn(e) } : undefined
}

/** What a place is dropped on in the tree: a place that holds others (`parent`), or "Orte" itself (none). */
export interface DropTarget {
  parent?: Entry
  /** A topic folder of the contents (its name), where a content is dropped. */
  topic?: string
  /** A group of the objects, where an object or a group is dropped. */
  group?: Entry
  /** "Objekte" itself: a group dropped there is in no group any more (a root). */
  objects?: true
}

/** What a place is as a target when something is dropped beside it, as its sibling: the place it lies in, or "Orte" if it lies in none. */
export function siblingTarget(entry: Entry | undefined, entries: readonly Entry[]): DropTarget | undefined {
  if (!entry || typeOf(entry) !== 'place') return undefined
  const parentId = entry.data?.parent
  if (typeof parentId !== 'string' || !parentId) return {}
  const parent = entries.find((e) => idOf(e) === parentId)
  return holds(parent) ? { parent } : undefined
}

/**
 * Where a place goes when it is dropped on a target: the id of its new parent (none directly under "Orte"). Only its `parent`
 * changes, its id and file stay. Nothing if it cannot go there: not into itself or below, not in a place of a kind the model does
 * not allow, not where it already is.
 */
export interface PlaceMove {
  parent?: string
}

export function placeMove(dragged: Entry, target: DropTarget, entries: readonly Entry[]): PlaceMove | undefined {
  const d = dragged.data
  if (typeOf(dragged) !== 'place' || !d || target.topic !== undefined) return undefined
  const kind = typeof d.kind === 'string' ? d.kind : undefined
  const parentId = typeof d.parent === 'string' && d.parent ? d.parent : undefined
  const holder = target.parent
  if (!holder) return parentId === undefined ? undefined : {}
  if (!holds(holder)) return undefined
  // not into itself or into what lies below it
  const byId = new Map(entries.map((e) => [idOf(e), e]))
  const seen = new Set<string>()
  for (let at: Entry | undefined = holder; at && !seen.has(idOf(at)); at = typeof at.data?.parent === 'string' ? byId.get(at.data.parent) : undefined) {
    if (idOf(at) === idOf(dragged)) return undefined
    seen.add(idOf(at))
  }
  if (kind !== undefined && !canLieIn(kind, String(holder.data?.kind))) return undefined
  return parentId === idOf(holder) ? undefined : { parent: idOf(holder) }
}

/** Where a content goes when it is dropped on a topic folder: only its file changes (its id stays, so nothing refers to a path). */
export interface ContentMove {
  topic: string
}

export function contentMove(dragged: Entry, target: DropTarget): ContentMove | undefined {
  if (typeOf(dragged) !== 'content' || target.topic === undefined) return undefined
  return target.topic === '' || topicOf(dragged.path) === target.topic ? undefined : { topic: target.topic }
}

/** The topic a content lies in: its folder below contents/ (`natur`, or `natur/radfahren`). */
export const topicOf = (path: string): string => path.split('/').slice(1, -1).join('/')

/** Where a topic folder goes when it is dropped on another (or on "Inhalte", `topic` empty): the topic it lies in then. */
export interface TopicMove {
  into: string
}

/**
 * What dropping the topic folder `from` (contents/natur) on a target does: it lies in the target topic then, with everything in it.
 * Nothing if the target is no topic, is the topic itself or lies in it, is where it is already, or has a topic of that name.
 * `taken` tells whether a topic folder (contents/…) exists.
 */
export function topicMove(from: string, target: DropTarget, taken: (folder: string) => boolean): TopicMove | undefined {
  const own = from.split('/').slice(1).join('/')
  if (!own || target.topic === undefined) return undefined
  const into = target.topic
  if (into === own || into.startsWith(`${own}/`)) return undefined
  const parent = own.includes('/') ? own.slice(0, own.lastIndexOf('/')) : ''
  if (into === parent) return undefined
  const name = own.slice(own.lastIndexOf('/') + 1)
  return taken(['contents', into, name].filter(Boolean).join('/')) ? undefined : { into }
}

/** What dropping `dragged` on `target` does, if it can be done: a place moves to another place, a content to another topic. */
/** Where an object goes when it is dropped on a group: the groups it is in then (it leaves the one it was dragged out of). */
export interface ObjectMove {
  parents: string[]
}

/**
 * An object or a group dropped on a group: it is in that group instead of the one it was dragged out of (`from`; none if it was loose),
 * and in its other groups still. Not into itself or into what lies below it. A group dropped on "Objekte" is a root; an object needs a group.
 */
export function objectMove(dragged: Entry, target: DropTarget, entries: readonly Entry[], from?: string): ObjectMove | undefined {
  if (typeOf(dragged) !== 'object') return undefined
  const id = idOf(dragged)
  const now = Array.isArray(dragged.data?.parents) ? (dragged.data!.parents as unknown[]).filter((p): p is string => typeof p === 'string') : []
  let next: string[]
  if (target.objects) {
    if (!isGroup(dragged)) return undefined
    next = []
  } else if (target.group) {
    const into = idOf(target.group)
    if (!isGroup(target.group) || into === id) return undefined
    // Not into a group that lies below the dragged one.
    const byId = new Map(entries.map((e) => [idOf(e), e]))
    const seen = new Set<string>()
    const below = (at: string): boolean => {
      if (at === id) return true
      if (seen.has(at)) return false
      seen.add(at)
      const ups = byId.get(at)?.data?.parents
      return Array.isArray(ups) && ups.some((u) => typeof u === 'string' && below(u))
    }
    if (below(into)) return undefined
    next = [...new Set([...now.filter((p) => p !== from), into])]
  } else return undefined
  return next.length === now.length && next.every((p, i) => p === now[i]) ? undefined : { parents: next }
}

export const moveOf = (dragged: Entry, target: DropTarget, entries: readonly Entry[], from?: string): PlaceMove | ContentMove | ObjectMove | undefined => objectMove(dragged, target, entries, from) ?? placeMove(dragged, target, entries) ?? contentMove(dragged, target)

/** How far apart two words are: the number of letters to change, add or take away. */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return row[b.length]
}

/** How alike two names are, 0 (not at all) to 3 (the same): the same words, one inside the other, or the same stem ("Aussichtsturm", "Aussichtspunkt"). */
function likeness(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 3
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length >= 5 && long.includes(short)) return 2
  if (short.length >= 6 && distance(a, b) <= 2) return 2
  let prefix = 0
  while (prefix < short.length && short[prefix] === long[prefix]) prefix++
  return prefix >= 7 && prefix >= short.length * 0.6 ? 1 : 0
}

/**
 * The entries of the same type that a new entry may be a second one of: its name is the same or alike (written differently, one inside the
 * other, the same stem). The best first, at most `limit`. Only a hint: nothing is refused.
 */
export function similarEntries(entry: Entry, entries: readonly Entry[], limit = 3): Entry[] {
  const type = typeOf(entry)
  if (!type || MODEL.types[type].class !== 'entity') return []
  const own = entry.data?.[nameFieldOf(type)]
  const key = typeof own === 'string' ? streetKey(own) : ''
  if (key.length < 4) return []
  return entries
    .flatMap((e) => {
      const name = e.data?.[nameFieldOf(type)]
      if (e.path === entry.path || typeOf(e) !== type || typeof name !== 'string') return []
      const score = likeness(key, streetKey(name))
      return score > 0 ? [{ e, score }] : []
    })
    .sort((a, b) => b.score - a.score || titleOf(a.e).localeCompare(titleOf(b.e)))
    .slice(0, limit)
    .map((x) => x.e)
}

/** The name of an entry under the entry its folder is named after: "Am Markt 3" under "Am Markt" is "Nr. 3". */
export function shortName(name: string, parentName?: string): string {
  if (parentName && name.length > parentName.length + 1 && name.startsWith(`${parentName} `)) {
    const rest = name.slice(parentName.length + 1)
    return /^\d/.test(rest) ? `Nr. ${rest}` : rest
  }
  return name
}

const HOLDERS = ['street', 'square', 'locality']

/**
 * The place a house with this address lies in: the one street, square or locality of that name (in the town named after the comma,
 * if there is one). Nothing if there is none or more than one, so a wrong guess is never made.
 */
export function findHolder(street: string, town: string | undefined, entries: readonly Entry[]): Entry | undefined {
  const key = streetKey(street)
  if (!key) return undefined
  const places = entries.filter((e) => typeOf(e) === 'place')
  const byId = new Map(places.map((e) => [idOf(e), e]))
  let found = places.filter((e) => HOLDERS.includes(String(e.data?.kind)) && typeof e.data?.name === 'string' && streetKey(e.data.name) === key)
  if (town) {
    const townKey = streetKey(town)
    const inTown = found.filter((e) => {
      const seen = new Set<string>()
      for (let at: Entry | undefined = e; at && !seen.has(idOf(at)); at = typeof at.data?.parent === 'string' ? byId.get(at.data.parent) : undefined) {
        seen.add(idOf(at))
        if (typeof at.data?.name === 'string' && streetKey(at.data.name) === townKey) return true
      }
      return false
    })
    if (inTown.length > 0) found = inTown
  }
  return found.length === 1 ? found[0] : undefined
}

/**
 * Where a house belongs, as its address (or else its name) says: "Niedernstraße 3" is in the street Niedernstraße. Only for a
 * building (or a place of no kind yet), and only if it lies in no place yet.
 */
export function holderOf(entry: Entry, entries: readonly Entry[]): { parent: Entry; number: string } | undefined {
  const d = entry.data
  if (typeOf(entry) !== 'place' || !d || (d.kind !== undefined && d.kind !== 'building') || (typeof d.parent === 'string' && d.parent)) return undefined
  for (const text of [d.address, d.name]) {
    if (typeof text !== 'string') continue
    const parsed = parseAddress(text)
    const parent = parsed && findHolder(parsed.street, parsed.town, entries)
    if (parsed && parent && idOf(parent) !== idOf(entry)) return { parent, number: parsed.number }
  }
  return undefined
}

/** A building named only by its number ("3") in a street or place is named after it: "Niedernstraße 3". Else its own name. */
export function fullName(entry: Entry, entries: readonly Entry[]): string | undefined {
  const d = entry.data
  if (typeOf(entry) !== 'place' || d?.kind !== 'building' || typeof d.name !== 'string' || typeof d.parent !== 'string') return undefined
  const name = d.name.trim()
  if (!/^\d+[a-zA-Z]?$/.test(name)) return name
  const parent = entries.find((e) => idOf(e) === d.parent)
  return typeof parent?.data?.name === 'string' ? `${parent.data.name} ${name}` : name
}

/**
 * The address a building gets from where it lies: its name ("Gummern 3": the name of the place it is in, and a house number), the postal
 * code of the nearest place above it that has one, and the name of that place ("Gummern 3, 29493 Schnackenburg"). Nothing for any other entry.
 */
export function autoAddress(entry: Entry, entries: readonly Entry[]): string | undefined {
  const d = entry.data
  if (typeOf(entry) !== 'place' || d?.kind !== 'building' || typeof d.name !== 'string' || typeof d.parent !== 'string') return undefined
  const byId = new Map(entries.map((e) => [idOf(e), e]))
  const parent = byId.get(d.parent)
  const parentName = typeof parent?.data?.name === 'string' ? parent.data.name : undefined
  if (!parentName) return undefined
  const label = fullName(entry, entries)
  if (!label || !label.startsWith(`${parentName} `) || !/^\d/.test(label.slice(parentName.length + 1))) return undefined
  const seen = new Set<string>()
  for (let at = parent; at && !seen.has(idOf(at)); at = typeof at.data?.parent === 'string' ? byId.get(at.data.parent) : undefined) {
    seen.add(idOf(at))
    const code = at.data?.postal_code
    if (typeof code === 'string' && code && typeof at.data?.name === 'string') return `${label}, ${code} ${at.data.name}`
  }
  return undefined
}

/**
 * A street or place is renamed: the addresses of what lies in it that start with its old name get the new one ("Elbstrasse 9, 29493
 * Schnackenburg" becomes "Elbstraße 9, ..."). Returns the entries that change, each as it is and as it becomes.
 */
export function planAddresses(entry: Entry, oldName: string, entries: readonly Entry[]): { before: Entry; after: Entry }[] {
  const name = entry.data?.name
  if (typeOf(entry) !== 'place' || typeof name !== 'string' || !name.trim() || name === oldName) return []
  const id = idOf(entry)
  const byId = new Map(entries.map((e) => [idOf(e), e]))
  const lies = (e: Entry): boolean => {
    const seen = new Set<string>()
    for (let at = typeof e.data?.parent === 'string' ? byId.get(e.data.parent) : undefined; at && !seen.has(idOf(at)); at = typeof at.data?.parent === 'string' ? byId.get(at.data.parent) : undefined) {
      if (idOf(at) === id) return true
      seen.add(idOf(at))
    }
    return false
  }
  const changes: { before: Entry; after: Entry }[] = []
  for (const other of entries) {
    const address = other.data?.address
    if (other === entry || typeOf(other) !== 'place' || typeof address !== 'string' || !lies(other)) continue
    const parsed = parseAddress(address)
    if (!parsed || streetKey(parsed.street) !== streetKey(oldName) || parsed.street === name.trim()) continue
    const result = setField(other.text, 'address', address.replace(parsed.street, name.trim()), address)
    if (result.ok && result.text !== other.text) changes.push({ before: other, after: withText(other, result.text) })
  }
  return changes
}

/** What renaming an entry does: the entries that move (with a new id and path), and the ones that stay and only get new references. */
export interface RenamePlan {
  /** The entry that is renamed first, then the ones below it (their folder is named after it). */
  moves: { before: Entry; after: Entry }[]
  rewrites: { before: Entry; after: Entry }[]
  /** Paths of entries the plan needs but that are known from the index only: they are read first, else the plan is not carried out. */
  unread: string[]
}

/** The field that names an entry: `name`, else `title`. */
export const nameFieldOf = (type: EntryType): 'name' | 'title' => ('name' in MODEL.types[type].fields ? 'name' : 'title')

/**
 * The id and the file follow the name (and, if a `folder` is given, the folder): an entity keeps its folders and takes the slug of the name as the last part, a content keeps its
 * topic and takes the slug as its id. What lies below the entity (its folder, `gummern/3` below `gummern`) moves with it, and every
 * reference to anything that moved is rewritten. Objects are not renamed (their ids are made once, a ULID).
 * Returns nothing if there is nothing to do; throws (with words for the person) if the new id is not possible or in use
 * (`taken` tells whether a path is in use), so that nothing is changed.
 */
export function planRename(entry: Entry, all: Entry[], taken: (path: string) => boolean): RenamePlan | undefined {
  const type = typeOf(entry)
  if (!type || !entry.data) return undefined
  const t = MODEL.types[type]
  if (t.class === 'object') return undefined
  const name = entry.data[nameFieldOf(type)]
  if (typeof name !== 'string' || !name.trim()) return undefined
  const slug = slugify(name)
  if (!slug) throw new Error('Der Name ergibt keine gültige ID: mindestens ein Buchstabe oder eine Ziffer.')

  const oldId = idOf(entry)
  // An id that is not the path (a ULID, made once) never follows the name: only the entries from before ULIDs do.
  if (entry.data.id !== undefined && entry.path !== entryPath(type, oldId, t.class === 'content' ? topicOf(entry.path) : undefined)) return undefined
  // An entry from before the ULIDs keeps its folder.
  const target = oldId.split('/').slice(0, -1).join('/')
  const newId = t.class === 'entity' ? [target, slug].filter(Boolean).join('/') : slug
  if (newId === oldId) return undefined

  const topic = t.class === 'content' ? topicOf(entry.path) : undefined
  const pathFor = (id: string) => entryPath(type, id, topic)
  const below = t.class === 'entity' ? all.filter((e) => e.path.startsWith(`${t.dir}/${oldId}/`)) : []

  const moving = [entry, ...below]
  const ids = new Map<string, string>()
  const moves = moving.map((before) => {
    const id = before === entry ? newId : `${newId}${idOf(before).slice(oldId.length)}`
    ids.set(idOf(before), id)
    return { before, id, path: pathFor(id) }
  })
  for (const m of moves) {
    if (taken(m.path) && !moving.some((e) => e.path === m.path)) throw new Error(`Es gibt schon einen Eintrag mit der ID „${m.id}“.`)
  }

  // References to anything that moved, in every entry (the ones that move get theirs in the text they take along).
  const rewrite = (text: string, data: Data | undefined, own: EntryType | undefined): string => {
    if (!own || !data) return text
    let result = text
    for (const [field, spec] of Object.entries(MODEL.types[own].fields) as [string, { ref?: readonly string[]; kind?: string }][]) {
      if (spec.kind === 'relations' || spec.kind === 'former') {
        // The counterpart and the sources of every relation (a former place or owner has the counterpart only).
        const list = data[field]
        if (Array.isArray(list)) for (let i = 0; i < list.length; i++) for (const part of spec.kind === 'former' ? ['with'] : ['with', 'sources']) result = replaceIdsAt(result, [field, i, part], ids)
        continue
      }
      if (!spec.ref?.includes(type)) continue
      result = replaceIds(result, field, ids)
    }
    return result
  }

  const plan: RenamePlan = { moves: [], rewrites: [], unread: [] }
  for (const m of moves) {
    if (m.before.unloaded) {
      // Known from the index only: its path and id are worked out, its text is for later (`unread`).
      plan.unread.push(m.before.path)
      plan.moves.push({ before: m.before, after: { ...m.before, path: m.path, sha: undefined, data: { ...m.before.data, id: m.id } } })
      continue
    }
    const text = rewrite(setId(m.before.text, m.id), m.before.data, typeOf(m.before))
    plan.moves.push({ before: m.before, after: makeEntry(m.path, text, undefined, '') })
  }
  for (const e of all) {
    if (moving.includes(e)) continue
    if (e.unloaded) {
      if (refsIn(e).some((id) => ids.has(id))) plan.unread.push(e.path)
      continue
    }
    const text = rewrite(e.text, e.data, typeOf(e))
    if (text !== e.text) plan.rewrites.push({ before: e, after: withText(e, text) })
  }
  return plan
}

/**
 * What deleting an entry does to the others: the references to it are taken out of their texts (an id out of a list, a single
 * reference removed), and nothing else changes. Returns the entries that change, each as it is and as it becomes.
 */
export function planRemoval(entry: Entry, all: Entry[]): { before: Entry; after: Entry }[] {
  const type = typeOf(entry)
  if (!type) return []
  const id = idOf(entry)
  const changes: { before: Entry; after: Entry }[] = []
  for (const other of all) {
    const own = typeOf(other)
    if (other === entry || !own || !other.data) continue
    let text = other.text
    for (const [field, spec] of Object.entries(MODEL.types[own].fields) as [string, { ref?: readonly string[]; kind?: string }][]) {
      if (spec.kind === 'relations' || spec.kind === 'former') {
        const list = other.data[field]
        if (!Array.isArray(list)) continue
        const next = withoutTarget(list as Relation[], id)
        if (JSON.stringify(next) === JSON.stringify(list)) continue
        const result = setField(text, field, next, list)
        if (result.ok) text = result.text
        continue
      }
      if (!spec.ref?.includes(type)) continue
      const value = other.data[field]
      const has = Array.isArray(value) ? value.includes(id) : value === id
      if (!has) continue
      const next = Array.isArray(value) ? value.filter((v) => v !== id) : undefined
      const result = setField(text, field, next, value)
      if (result.ok) text = result.text
    }
    if (text !== other.text) changes.push({ before: other, after: withText(other, text) })
  }
  return changes
}

/** A date (or date with a time) the way people read it: "Sa., 04.04.2026, 20:00 Uhr". What is no date is shown as it is. */
export function whenText(when: unknown): string {
  if (typeof when !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(when)) return String(when ?? '')
  const day = new Date(`${when.slice(0, 10)}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
  return when.length > 10 ? `${day}, ${when.slice(11, 16)} Uhr` : day
}

/** The upcoming dates of a rule (from today on); none if the rule is not right. */
export function nextDates(rule: { rrule: string; start: string }, count = 3): string[] {
  try {
    const from = new Date().toISOString().slice(0, 10)
    return occurrences({ rule }, from, `${Number(from.slice(0, 4)) + 15}-12-31`).slice(0, count).map((o) => o.start)
  } catch {
    return []
  }
}

export { parseAddress, streetKey }
