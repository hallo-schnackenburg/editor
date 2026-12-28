// What the editor does with entries, without any screen: reading one, finding its problems, changing a field,
// making a new one. The texts stay YAML texts all along, so that comments and the author's formatting survive.

import type { FileEntry } from './prepare.js'
import { MODEL, KINDS, fitsRank, wordedFor, type Words, cleanStatement, statementsIn, type Statement, berlinMoment, parentOf, revalued, valueFields, valuesIn, canLieIn, nameOf, namesIn, renamed, sourcesIn, withoutSources, parseAddress, streetKey, relationLabel, relationName, relationNamesIn, relationProblems, seenAt, seenRelations, type SeenRelation, checkEvent, checkParents, feastDay, occurrences, scheduleOf, spanFor, checkParent, checkSubtype, checkPath, checkRefs, isPersonAlbum, isWhen, periodStart, periodText, refsOf, refFieldsOf, SEEN_FIELDS, entryPath, newId, readObject, slugify, foldText, setField, setText, validateEntryYaml, type EntryType, type IndexEntry as Line, type Issue, type Lookup, type NameValue, type Occurrence, type Source, type Transcript, type Value, writtenIn } from '@editor/core'
import { inOrder } from './marks.js'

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
  // A file that cannot be read has no data: the tree lists it by its file name.
  if (line.broken) return { path: line.path, sha: line.sha, saved: marker(line.sha), text: marker(line.sha), unloaded: true }
  const data: Data = { id: line.id ?? line.path, type: line.type, [line.type in MODEL.types ? nameFieldOf(line.type as EntryType) : 'name']: hasNames(line.type) ? [line.title, ...(line.names ?? [])].map((value) => ({ value })) : line.title }
  for (const key of ['kind', 'subtype', 'parent', 'of', 'date', 'refs', 'tags', 'relates'] as const) if (line[key] !== undefined) data[key] = line[key]
  if (line.handle) data.handle = line.handle
  if (line.person) data.person = line.person
  if (line.gender) data.gender = line.gender
  if (line.recurring) data.recurring = true
  for (const key of ['relation_names', 'name_labels', 'use_labels', 'kind_labels', 'other_labels', 'occupations'] as const) if (line[key]) data[key] = line[key]
  if (line.written) data.written = line.written
  if (line.postal) data.postal_code = line.postal
  if (line.hint) data[line.type === 'content' ? 'published_at' : 'address'] = line.hint
  const text = marker(line.sha)
  return { path: line.path, sha: line.sha, saved: text, text, data, unloaded: true }
}

/** What is written on the pictures of an entry: from its files, or (an entry that is not read) from what the search has read, by version. */
export const writtenOn = (entry: Entry, read?: ReadonlyMap<string, string>): string => (entry.unloaded ? (read?.get(entry.sha ?? '') ?? '') : writtenIn(entry.data))

/** The ids an entry refers to: from its fields, or (an entry that is not read) from the index. */
/** Tags as they are shown: alphabetical. */
export const sortedTags = (tags: readonly string[]): string[] =>
  [...tags].sort((a, b) => a.localeCompare(b, 'de', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0))

export const refsIn = (entry: Entry): string[] => (entry.unloaded ? ((entry.data?.refs as string[] | undefined) ?? []) : entry.data ? refsOf(entry.data) : [])

export const makeEntry = (path: string, text: string, sha?: string, saved = text): Entry => ({ path, sha, saved, text, data: readObject(text) })

export function withText(entry: Entry, text: string): Entry {
  const { unloaded: _read, ...rest } = entry
  return { ...rest, text, data: readObject(text) }
}

export const isDirty = (entry: Entry) => entry.text !== entry.saved

/** The id: as the entry says, else the file name (the id is the name of the file). */
export const idOf = (entry: Entry): string => (typeof entry.data?.id === 'string' ? entry.data.id : (entry.path.split('/').pop() ?? '').replace(/\.yaml$/, ''))

/** The id of the place or folder an entry lies in (`parent`). */
export const parentIdOf = (entry: Entry | undefined): string | undefined => (entry?.data ? parentOf(entry.data) : undefined)

/** A part of an event in the older shape (the event in `part_of`, the folder in `parent`): its text in the shape of now (the event is its `parent`). */
export function migrated(text: string): string | undefined {
  if (!/^type: event\s*$/m.test(text) || !/^part_of:/m.test(text)) return undefined
  return text.replace(/^parent:.*\n/m, '').replace(/^part_of:/m, 'parent:')
}

/** The event an event is a part of: the one it lies in, if that is an event. */
export function hostOf(entry: Entry | undefined, find: (id: string) => Entry | undefined): Entry | undefined {
  if (!entry || typeOf(entry) !== 'event') return undefined
  const id = parentIdOf(entry)
  const host = id ? find(id) : undefined
  return host && typeOf(host) === 'event' ? host : undefined
}
export const typeOf = (entry: Entry): EntryType | undefined => (typeof entry.data?.type === 'string' && entry.data.type in MODEL.types ? (entry.data.type as EntryType) : undefined)

/** What a person calls it: the name, the title, or at last the id. */
/** All the names an entry goes by: its own, then its other ones. */
export const namesOf = (entry: Entry): string[] => [...new Set([titleOf(entry), ...namesIn(entry.data).map((n) => n.value)])]

/** Whether the entries of this type have a list of names (the others have a text). */
export const hasNames = (type: string | undefined): boolean => type !== undefined && (MODEL.types as unknown as Record<string, { fields: Record<string, { kind: string }> }>)[type]?.fields.name?.kind === 'names'

export function titleOf(entry: Entry): string {
  const title = entry.data?.title
  return nameOf(entry.data) ?? (typeof title === 'string' && title ? title : idOf(entry))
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
  const lookup: Lookup = (id: string) => index.get(id)
  return [...checkPath(entry.path, entry.data), ...checkRefs(entry.data, lookup), ...checkParent(entry.data, (id: string) => index.get(id)), ...checkParents(entry.data, (id: string) => index.get(id)), ...checkSubtype(entry.data), ...checkEvent(entry.data)]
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
  [/^must match pattern .*https/, 'Kein gültiger Link'],
  [/ is not a group$/, 'Das ist keine Gruppe'],
  [/^an entry cannot be in itself/, 'Ein Eintrag kann nicht in sich selbst liegen'],
  [/^not a valid id: a ULID/, 'Keine gültige ID (ULID in Kleinbuchstaben, 26 Zeichen)'],
  [/^a one-off event needs a date$/, 'Ein einmaliges Ereignis braucht mindestens einen Termin'],
  [/^only for a recurring event without a rule$/, 'Nur bei einem wiederkehrenden Ereignis ohne Regel'],
  [/^the death is before the birth$/, 'Liegt vor der Geburt'],
  [/^not a date$/, 'Kein gültiges Datum'],
  [/^not a day of the event it lies in$/, 'Liegt außerhalb des Ereignisses'],
  // The pattern of an EDTF date: the only one that knows a year like 188X.
  [/^must match pattern .*\\d\{3\}X/, 'Kein gültiges Datum'],
  [/^the end is before the start$/, 'Das Ende liegt vor dem Beginn'],
  [/ is not a kind of name of this type$/, 'Diese Art von Name gibt es hier nicht'],
  [/^another kind of name needs a label$/, 'Die Art fehlt'],
  [/^two names at the same time: /, 'Zwei Namen zur selben Zeit: Art oder Zeitraum fehlt, oder beide brauchen eine Quelle'],
  [/^another value needs a label$/, 'Die Angabe fehlt'],
  [/^two values at the same time: /, 'Zwei Angaben zur selben Zeit: der Zeitraum fehlt, oder beide brauchen eine Quelle'],
  [/^two values: /, 'Zwei Angaben: beide brauchen eine Quelle'],
  [/^missing field "label"$/, 'Die Bezeichnung fehlt'],
  [/^missing field "value"$/, 'Der Wert fehlt'],
  [/^the same value twice$/, 'Zweimal dieselbe Angabe'],
  [/^somebody unknown needs a place in the picture$/, 'Unbekannte brauchen eine Stelle im Bild'],
  [/^only in a picture$/, 'Gibt es nur auf Bildern'],
  [/^another kind of place needs a label$/, 'Die Bezeichnung fehlt'],
  [/^only a building has a use$/, 'Gibt es nur bei Gebäuden'],
  [/^the source ".*" is not in the list of sources$/, 'Diese Quelle fehlt in der Liste'],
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

/** A value as people read it, to choose between two: a list of names is the names. */
export function shownValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  return Array.isArray(value) && value.length > 0 && value.every((n) => typeof n?.value === 'string') ? value.map((n) => n.value).join(', ') : JSON.stringify(value)
}

/** What an issue of the model says, in German where the editor knows it (else as it is). */
export function issueText(message: string): string {
  return WORDS.find(([pattern]) => pattern.test(message))?.[1] ?? message
}

export function describeIssue(entry: Entry, issue: Issue): string {
  const type = typeOf(entry)
  const fields = (type ? MODEL.types[type].fields : {}) as Record<string, { label: string }>
  const missing = /^missing field "(.+)"$/.exec(issue.message)
  if (missing && issue.path === '/') return `${fields[missing[1]]?.label ?? missing[1]} fehlt`
  const label = fields[fieldOfIssue(issue) ?? '']?.label
  return label ? `${label}: ${issueText(issue.message)}` : issueText(issue.message)
}

/** What an entry is called in a list: its name, or for a new one without a name "Neu: Ereignis". */
export function shownTitle(entry: Entry): string {
  const type = typeOf(entry)
  return type && !calledOf(entry) ? `Neu: ${MODEL.types[type].label}` : titleOf(entry)
}

/** The ids a reference field must not offer: the entry itself, and for its `parent` also what lies in it (a circle) and, but for a place, the folders that hold something else. */
export function excludedTargets(entry: Entry, field: string, all: Entry[]): string[] {
  const out = new Set([idOf(entry)])
  if (field === 'parent') {
    for (let grew = true; grew; ) {
      grew = false
      for (const e of all) {
        const up = parentIdOf(e)
        if (!out.has(idOf(e)) && up !== undefined && out.has(up)) {
          out.add(idOf(e))
          grew = true
        }
      }
    }
    if (typeOf(entry) !== 'place') {
      const kind = filedAs(entry)
      for (const e of all) if (isFolder(e) && e.data?.of !== kind) out.add(idOf(e))
    }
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

export type FieldKind = 'string' | 'choice' | 'boolean' | 'date' | 'edtf' | 'datetime' | 'ref' | 'links' | 'tags' | 'location' | 'dates' | 'rule' | 'text' | 'files' | 'group' | 'relations' | 'names' | 'values' | 'statements' | 'sources' | 'uploadlinks' | 'other'

/** One relation of an entry: its kind (of the catalog), its exact name (the key of a known one, or a text), the counterpart, when, from where. */
export interface Relation {
  kind?: string
  with?: string
  period?: string
  sources?: string[]
  name?: string
  note?: string
}

/** A relation without the parts that are empty, the texts trimmed; a name that is a known one of its kind is its key. */
export function cleanRelation(relation: Relation): Relation {
  const out: Record<string, unknown> = {}
  if (relation.kind) out.kind = relation.kind
  const name = relationName(relation.kind, relation.name ?? '')
  if (name) out.name = name
  for (const part of ['with', 'period', 'note'] as const) {
    const value = relation[part]?.trim()
    if (value) out[part] = value
  }
  if (relation.sources && relation.sources.length > 0) out.sources = relation.sources
  return out as unknown as Relation
}

/** The relations without the ones with `id` as the counterpart. */
export const withoutTarget = (list: Relation[], id: string): Relation[] => list.filter((relation) => relation.with !== id)

/** A name without the parts that are empty; nothing without a value. */
export function cleanName(name: NameValue): NameValue | undefined {
  if (!name.value.trim()) return undefined
  const label = name.label?.trim()
  const note = name.note?.trim()
  return {
    value: name.value,
    ...(name.kind && (name.kind !== 'other' || label) ? { kind: name.kind } : {}),
    ...(name.kind === 'other' && label ? { label } : {}),
    ...(name.period ? { period: name.period } : {}),
    ...(name.sources?.length ? { sources: name.sources } : {}),
    ...(note ? { note } : {}),
  }
}

/** What people read of a source: the title of the entry it is, or its text; then the note. */
export function sourceText(source: Source, titleOfId: (id: string) => string | undefined): string {
  const what = source.entry ? (titleOfId(source.entry) ?? source.entry) : (source.text ?? '')
  return source.note ? `${what}, ${source.note}` : what
}

/** The title of the entry with this id. */
export function titleOfId(id: string, entries: readonly Entry[]): string | undefined {
  const entry = entries.find((e) => idOf(e) === id)
  return entry && titleOf(entry)
}

/** What can be a source: the contents and the objects, by title, without those that are one already. */
export const sourceOptions = (entries: readonly Entry[], taken: ReadonlySet<string>): { value: string; label: string; group: string }[] =>
  (['content', 'object'] as const).flatMap((type) =>
    entries
      .filter((e) => typeOf(e) === type && !taken.has(idOf(e)))
      .map((e) => ({ value: idOf(e), label: titleOf(e), group: MODEL.types[type].label as string }))
      .sort((a, b) => a.label.localeCompare(b.label, 'de')),
  )

/** The free texts used so far, to be offered again: the names of relations (with their kind, `function:Küster`), the labels of names, uses, places of an own kind and statements without a field, and the occupations (from the index for an entry that is not read). */
export function usedTexts(entries: readonly Entry[], what: FreeTexts): string[] {
  return [...new Set(entries.flatMap((e) => freeTexts(e, what)))].sort((a, b) => a.localeCompare(b, 'de'))
}

export type FreeTexts = 'relation_names' | 'name_labels' | 'use_labels' | 'kind_labels' | 'other_labels' | 'occupations'

/** The free texts of one entry, each once. */
function freeTexts(e: Entry, what: FreeTexts): string[] {
  const texts = (() => {
    if (e.unloaded) return (e.data?.[what] as string[] | undefined) ?? []
    if (what === 'occupations') return valuesIn(e.data, 'occupation').map((v) => v.value)
    if (what === 'other_labels') return statementsIn(e.data).map((s) => s.label)
    if (what === 'kind_labels') return typeOf(e) === 'place' && typeof e.data?.label === 'string' ? [e.data.label] : []
    if (what === 'use_labels') return valuesIn(e.data, 'use').flatMap((v) => (v.value === 'other' && v.label ? [v.label] : []))
    return what === 'relation_names' ? relationNamesIn(e.data) : namesIn(e.data).flatMap((n) => (n.kind === 'other' && n.label ? [n.label] : []))
  })()
  return [...new Set(texts)]
}

/** A free text of the entries, for the overview: what it says, where it stands (Name, Nutzung, …), and the entries that have it. */
export interface FreeText {
  what: FreeTexts
  text: string
  where: string
  entries: Entry[]
}

const kindLabel = (kind: string): string => (KINDS as Record<string, { label: string }>)[kind]?.label ?? kind

/** All free texts in use, the most frequent first: the names of what is said (of names, relations, statements), and the own types of places and uses. */
export function freeTextsIn(entries: readonly Entry[]): { labels: FreeText[]; types: FreeText[] } {
  const collect = (whats: readonly Exclude<FreeTexts, 'occupations'>[]): FreeText[] => {
    const found = new Map<string, FreeText>()
    for (const what of whats) {
      for (const e of entries) {
        for (const full of freeTexts(e, what)) {
          // The name of a relation comes with its kind (`function:Küster`).
          const at = what === 'relation_names' ? full.indexOf(':') : -1
          const where = what === 'relation_names' ? `Relation · ${kindLabel(full.slice(0, at))}` : { name_labels: 'Name', other_labels: 'Weitere Angabe', use_labels: 'Nutzung', kind_labels: 'Ort' }[what]
          const row = found.get(`${what} ${full}`) ?? { what, text: full.slice(at + 1), where, entries: [] }
          row.entries.push(e)
          found.set(`${what} ${full}`, row)
        }
      }
    }
    const rows = [...found.values()]
    for (const row of rows) row.entries.sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'de'))
    return rows.sort((a, b) => b.entries.length - a.entries.length || a.text.localeCompare(b.text, 'de') || a.where.localeCompare(b.where, 'de'))
  }
  return { labels: collect(['name_labels', 'relation_names', 'other_labels']), types: collect(['kind_labels', 'use_labels']) }
}

/** Whether faces can be marked in a picture: when there are some (`faces`), or somebody is named already. */
export const hasFaces = (data: Record<string, unknown> | undefined, entries: Entry[]): boolean => data?.kind === 'image' && (data.faces === true || valuesIn(data, 'about').some(isSomebody(entries)))

/** Whether what is to be seen in a picture is somebody: a person, a name, somebody unknown (also an entry that is not there), not a place or a thing. */
export const isSomebody = (entries: readonly Entry[]): ((v: Pick<Value, 'value'>) => boolean) => {
  const others = new Set(entries.filter((e) => typeOf(e) !== undefined && typeOf(e) !== 'person').map(idOf))
  return (v) => !others.has(v.value)
}

/** What is to be seen in a picture as it is listed: the people in the order of the rows, then everything else. */
export function asSeen(values: readonly Value[], entries: readonly Entry[]): Value[] {
  const somebody = isSomebody(entries)
  return [...inOrder(values.filter(somebody)), ...values.filter((v) => !somebody(v))]
}

/** What an object can be, as `image:photo` or `document`, with the words for it ("Bild · Foto"). */
const OBJECT_KINDS = MODEL.types.object.kinds as unknown as Record<string, { label: string; subtypes: Record<string, string>; files?: { roles?: readonly string[]; numbered?: boolean } }>
export const objectTypes = (kinds: readonly string[] = Object.keys(OBJECT_KINDS)): Record<string, string> =>
  Object.fromEntries(kinds.flatMap((kind) => [[kind, OBJECT_KINDS[kind]!.label], ...Object.entries(OBJECT_KINDS[kind]!.subtypes).map(([key, label]) => [`${kind}:${key}`, `${OBJECT_KINDS[kind]!.label} · ${label}`])]))
export const objectTypeOf = (entry: Entry): string => [entry.data?.kind, entry.data?.subtype].filter((x) => typeof x === 'string' && x).join(':')

/** The text of an object that is of another kind from now on (`document:postcard`; without a subtype it keeps its own where the kind has it): its files get the roles of the kind, and the fields the kind has not go. */
export function withObjectType(entry: Entry, type: string): string {
  const [kind = '', subtype] = type.split(':')
  const rule = OBJECT_KINDS[kind]
  if (!rule) return entry.text
  const own = entry.data?.subtype
  const values: Record<string, unknown> = { kind, subtype: subtype ?? (kind !== entry.data?.kind && typeof own === 'string' && own in rule.subtypes ? own : undefined) }
  if (kind !== entry.data?.kind) {
    for (const [name, field] of Object.entries(MODEL.types.object.fields as Record<string, { applies?: readonly string[] }>)) if (field.applies && !field.applies.includes(kind) && entry.data?.[name] !== undefined) values[name] = undefined
    // A place in the picture, and somebody nobody knows, are only in a picture.
    if (kind !== 'image' && entry.data?.about !== undefined) {
      const about = valuesIn(entry.data, 'about').filter((v) => v.value !== 'unknown').map(({ at: _at, ...v }) => v)
      values.about = about.length > 0 ? about : undefined
    }
    const roles = rule.files?.roles
    if (Array.isArray(entry.data?.files) && roles) {
      const files = (entry.data.files as FileEntry[]).map(({ num: _num, ...file }) => ({ ...file, role: roles.includes(String(file.role)) || isAccompanying(file) ? file.role : roles[0]! }) as FileEntry)
      values.files = rule.files?.numbered ? renumbered(files) : files
    }
  }
  return withValues(entry, values)
}

/** The text of an entry with several fields changed at once (`undefined` takes one out). */
export function withValues(entry: Entry, values: Record<string, unknown>): string {
  let text = entry.text
  for (const [field, value] of Object.entries(values)) {
    const result = setField(text, field, value, entry.data?.[field])
    if (result.ok) text = result.text
  }
  return text
}

/** The text of an entry that is called this from now on (its other names stay). */
export function withTitle(entry: Entry, title: string): string {
  const type = typeOf(entry)
  if (!type || !entry.data) throw new Error('Der Name lässt sich nicht setzen.')
  const field = nameFieldOf(type)
  return withValues(entry, { [field]: field === 'name' ? renamed(entry.data, title) : title })
}

/** The relations an entry has, as written. */
export const relationsOf = (entry: Entry): Relation[] => (Array.isArray(entry.data?.relations) ? (entry.data!.relations as unknown[]).filter((r): r is Relation => typeof r === 'object' && r !== null && typeof (r as Relation).kind === 'string') : [])

/** The relations that are complete for an entry of this type: a kind, a counterpart, and a name where the kind needs one. The others are still being written. */
export const completeRelations = (type: string | undefined, list: Relation[]): Relation[] => list.map(cleanRelation).filter((r) => type !== undefined && relationProblems(type, r).length === 0)

/** The ids an entry shows up at: the counterparts of its relations, where it lives or has its seat (from the index for an entry that is not read). */
export const relatesIn = (entry: Entry): string[] => (entry.unloaded ? (Array.isArray(entry.data?.relates) ? (entry.data!.relates as string[]) : []) : seenAt(entry.data))

/** The entries that say something of `id` that is shown there (the index tells, without reading the files). */
export const referrersOf = (id: string, entries: Entry[]): Entry[] => entries.filter((e) => idOf(e) !== id && relatesIn(e).includes(id))

/** What other entries say of this one, sorted by what it is, then by when; one that is not read yet has no `relation` and comes last. */
export function incomingRelations(entry: Entry, entries: Entry[]): { from: Entry; relation?: SeenRelation }[] {
  const id = idOf(entry)
  const found = referrersOf(id, entries).flatMap((from): { from: Entry; relation?: SeenRelation }[] => (from.unloaded ? [{ from }] : seenRelations({ id, data: entry.data }, { id: idOf(from), data: from.data }).map((relation) => ({ from, relation }))))
  return found.sort((a, b) => Number(!a.relation) - Number(!b.relation) || (a.relation?.label ?? '').localeCompare(b.relation?.label ?? '', 'de') || periodStart(a.relation?.period) - periodStart(b.relation?.period) || titleOf(a.from).localeCompare(titleOf(b.from), 'de'))
}

/** Whether an entry refers to `id` only in what is shown there as a relation (not also as its organizer, its place, …). */
export const onlyRelates = (entry: Entry, id: string): boolean =>
  relatesIn(entry).includes(id) && (entry.unloaded === true || refFieldsOf(entry.data).every((ref) => ref.id !== id || ref.field === 'relations.with' || (SEEN_FIELDS as readonly string[]).includes(ref.field)))

/** The text of an entry with one more relation. Refuses (throws) when the relation is not complete. */
export function withRelation(entry: Entry, relation: Relation): string {
  const next = cleanRelation(relation)
  const type = typeOf(entry)
  if (!type || relationProblems(type, next).length > 0) throw new Error('Die Relation ist nicht vollständig.')
  return setValue(entry, 'relations', 'relations', [...relationsOf(entry), next])
}

/** What a field is called at an entry: the word for who stands in it in their form (Veranstalterin), where it has one. */
export function fieldLabel(data: Data | undefined, name: string, find: (id: string) => Data | undefined): string {
  const field = (MODEL.types as unknown as Record<string, { fields: Record<string, Words> }>)[String(data?.type)]?.fields[name]
  if (!field) return name
  // Beside a rule only what differs from it is listed.
  if (data?.type === 'event' && name === 'dates' && data.rule) return 'Ausnahmen'
  return field.forms ? wordedFor(field, valuesIn(data, name).map((v) => find(v.value))) : field.label
}

/** A text with another subtype; what a place of that rank cannot have (the coordinates of a Landkreis) goes. */
export function withSubtype(text: string, subtype: string | undefined, before: unknown): ReturnType<typeof setField> {
  let done = setField(text, 'subtype', subtype || undefined, before)
  const data = done.ok ? readObject(done.text) : undefined
  if (data?.type !== 'place') return done
  for (const field of Object.keys(data)) {
    if (!done.ok || fitsRank(field, subtype)) continue
    done = setField(done.text, field, undefined, data[field])
  }
  return done
}

/** Whether a field of an entry is a list of values (what holds now and what did, with sources). */
export const hasValues = (entry: Entry, field: string): boolean => valueFields(entry.data?.type).some(([name]) => name === field)

/** Sets one field. An empty value takes the field out of the entry; a plain text or a list of them for a field with values is what holds now. The text is the one thing it is based on, so nothing can clash. */
export function setValue(entry: Entry, field: string, kind: FieldKind, value: unknown): string {
  let v: unknown = value
  if (kind === 'links') v = (value as { label: string; url: string }[]).filter((l) => l.label.trim() && l.url.trim())
  if (kind === 'names') v = (value as NameValue[]).flatMap((n) => cleanName(n) ?? [])
  if (kind === 'statements') {
    const list = (value as Partial<Statement>[]).flatMap((s) => cleanStatement(s) ?? [])
    v = list.length > 0 ? list : undefined
  }
  if (kind === 'sources') v = Object.keys(value as object).length > 0 ? value : undefined
  if (kind === 'tags') v = [...new Set((value as string[]).map((t) => t.trim()).filter(Boolean))]
  if (kind === 'dates') v = (value as { start: string }[]).filter((d) => d.start)
  if (kind === 'rule') {
    const { rrule, start, days } = value as { rrule: string; start: string; days?: number | null }
    v = rrule.trim() && start ? { rrule: rrule.trim(), start, ...(typeof days === 'number' && Number.isInteger(days) && days > 1 ? { days } : {}) } : undefined
  }
  if (kind === 'location') {
    const { lat, lon } = value as { lat: number | null; lon: number | null }
    v = typeof lat === 'number' && typeof lon === 'number' && !Number.isNaN(lat) && !Number.isNaN(lon) ? { lat, lon } : undefined
  }
  if (kind === 'relations') {
    const list = completeRelations(typeOf(entry), value as Relation[])
    v = list.length > 0 ? list : undefined
  }
  if (hasValues(entry, field)) v = revalued(entry.data, field, value)
  if (kind === 'uploadlinks') v = (value as unknown[]).length > 0 ? value : undefined
  // That there are no faces and no writing is something somebody saw; everything else is simply not so.
  if (kind === 'boolean' && value === false && field !== 'faces' && field !== 'writing') v = undefined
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

/** What is said about where an object is to be found, beside the name of the place. */
export const foundParts = (v: Value): string[] =>
  [v.original ? 'Original' : undefined, v.uri].filter((part): part is string => !!part)

/** A file that only accompanies what is to be found elsewhere: a small picture of it. */
export const isAccompanying = (file: { role?: unknown }): boolean => file.role === 'thumbnail' || file.role === 'screenshot'

/** The files with one of them only as a preview of what is to be found elsewhere, or as the thing itself again. */
export function withPreview(files: FileEntry[], sha: string, kind: string, preview: boolean): FileEntry[] {
  const rule = OBJECT_KINDS[kind]?.files
  const next = files.map((file) => {
    if (file.sha256 !== sha) return file
    const { num: _num, ...rest } = file
    return { ...rest, role: preview ? 'thumbnail' : (rule?.roles?.[0] ?? 'main') } as FileEntry
  })
  return rule?.numbered ? renumbered(next) : next
}

/**
 * The list of files of an object with one more file: the role it has follows from the kind of the object (the first role of the kind), pages are numbered on, and an object that has room for one file takes the new one in place of the old.
 */
export function withFile(existing: FileEntry[], file: FileEntry, kind: string): { files: FileEntry[] } | { problem: string } {
  const rule = ((MODEL.types.object as unknown as { kinds: Record<string, { files?: { roles?: readonly string[]; numbered?: boolean; max?: number } }> }).kinds[kind]?.files ?? {}) as { roles?: readonly string[]; numbered?: boolean; max?: number }
  if (existing.some((f) => f.sha256 === file.sha256)) return { problem: 'Diese Datei gehört schon dazu.' }
  const own = existing.filter((f) => !isAccompanying(f))
  if (rule.max === 0) return { problem: 'Dieses Objekt hat keine eigenen Dateien.' }
  const entry: FileEntry = { ...file, role: rule.roles?.[0] ?? 'main' }
  if (rule.max === 1) return { files: [entry, ...existing.filter(isAccompanying)] }
  if (rule.max !== undefined && own.length >= rule.max) return { problem: `Hier sind höchstens ${rule.max} Dateien vorgesehen.` }
  if (rule.numbered) entry.num = Math.max(0, ...existing.map((f) => (typeof f.num === 'number' ? f.num : 0))) + 1
  return { files: [...existing, entry] }
}

/** The files with what is written on one of them (nothing: it is taken out). */
export const withTranscript = (files: FileEntry[], sha: string, transcript: Transcript | undefined): FileEntry[] =>
  files.map((file) => {
    if (file.sha256 !== sha) return file
    const { transcript: _was, ...rest } = file
    return transcript ? { ...rest, transcript } : rest
  })

/** The files with the numbers (of the pages) following the order of the list again: after a file moved or was removed. */
export const renumbered = (files: FileEntry[]): FileEntry[] => {
  let num = 0
  return files.map((file) => (isAccompanying(file) ? file : { ...file, num: ++num }))
}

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

/** What a place in the tree suggests for a new entry: the type (if the place decides it), what it is made in (`parent`), the kind of a place, what a folder holds (`of`). */
export interface NewContext {
  type?: EntryType
  parent?: string
  kind?: string
  of?: FolderKind
}

export interface NewOptions {
  /** The id of what a new entry lies in: the place a place lies in, the folder of anything else. */
  parent?: string
  kind?: string
  /** A folder: what it holds. */
  of?: string
  /** The moment of making (a news item and an article are published then, unless it is planned for later); now when not given. */
  now?: Date
}

/**
 * A new entry of this type with the name (or title) given. Its id is a ULID, made once, and the file is named by it, wherever the entry
 * is in the tree: the tree is the field `parent`, never the path.
 */
export function newEntry(type: EntryType, label: string, options: NewOptions = {}, random?: (bytes: Uint8Array) => Uint8Array): Entry {
  const t = MODEL.types[type]
  if (!label.trim()) throw new Error('Ein Name fehlt: mindestens ein Buchstabe oder eine Ziffer.')
  const id = newId(undefined, random)
  const field = nameFieldOf(type)
  const of = options.of && 'of' in t.fields ? `of: ${options.of}\n` : ''
  const published = type === 'content' && (options.kind === 'news' || options.kind === 'article') ? `published_at: ${berlinMoment(options.now)}\n` : ''
  const extra = `${options.kind && 'kind' in t.fields ? `kind: ${options.kind}\n` : ''}${options.parent && 'parent' in t.fields ? (type === 'place' ? `parent:\n  - value: ${options.parent}\n` : `parent: ${options.parent}\n`) : ''}${published}`
  return makeEntry(entryPath(type, id), foldText(`id: ${id}\ntype: ${type}\n${of}${field}:${hasNames(type) ? '\n  - value:' : ''} ${JSON.stringify(label.trim())}\n${extra}`), undefined, '')
}

/** What a folder can hold: contents, objects, or the entries of one type of entities. Places are not filed in folders. */
export type FolderKind = 'content' | 'object' | 'person' | 'organization' | 'event' | 'thing'
export const FOLDER_KINDS: readonly FolderKind[] = ['content', 'object', 'person', 'organization', 'event', 'thing']

/** What the tree of each kind of folder is called on screen (plural). */
export const FOLDER_TITLES: Record<FolderKind, string> = { content: 'Inhalte', object: 'Objekte', thing: 'Dinge', event: 'Ereignisse', organization: 'Organisationen', person: 'Personen' }

/** A folder. */
export const isFolder = (e: Entry): boolean => typeOf(e) === 'folder'

/** What an entry is filed as: a folder by what it holds, any other entry (not a place) by its type. */
export function filedAs(e: Entry): FolderKind | undefined {
  const type = typeOf(e)
  const kind = type === 'folder' ? e.data?.of : type
  return FOLDER_KINDS.find((k) => k === kind)
}

/**
 * A tree of folders for one kind of entries: the folders of that kind and the entries filed as that kind. What is in no (existing) folder is at
 * the top, together with the folders that lie in none.
 */
export interface GroupIndex {
  /** Every folder and entry of the kind by id. */
  byId: Map<string, Entry>
  /** What lies at the top: folders first, then the entries, by title. */
  roots: Entry[]
  /** What is in a folder, folders first, then by title. */
  members: Map<string, Entry[]>
  /** The folder an entry is in (none: it is at the top). */
  up: Map<string, string | undefined>
}

export function folderIndex(entries: Entry[], kind: FolderKind): GroupIndex {
  const mine = entries.filter((e) => filedAs(e) === kind)
  const byId = new Map(mine.map((e) => [idOf(e), e]))
  const up = new Map<string, string | undefined>()
  const members = new Map<string, Entry[]>()
  const roots: Entry[] = []
  for (const e of mine) {
    const id = parentIdOf(e)
    const holder = id !== undefined && id !== idOf(e) ? byId.get(id) : undefined
    // What it lies in: a folder, or for an event the event it is a part of (an event that is a part has no parts).
    const above = holder && (isFolder(holder) || (kind === 'event' && typeOf(holder) === 'event' && !hostOf(holder, (x) => byId.get(x)))) ? id : undefined
    up.set(idOf(e), above)
    if (above === undefined) roots.push(e)
    else members.set(above, [...(members.get(above) ?? []), e])
  }
  // Sorted by the name without what comes before its first letter or digit (a space or a quotation mark must not put it on top).
  const key = (e: Entry) => titleOf(e).replace(/^[^\p{L}\p{N}]+/u, '')
  const order = (a: Entry, b: Entry) => Number(isFolder(b)) - Number(isFolder(a)) || key(a).localeCompare(key(b), 'de', { numeric: true, sensitivity: 'base' }) || titleOf(a).localeCompare(titleOf(b), 'de')
  // The news of a folder of news: the latest first, those without a moment at the end.
  const published = (e: Entry) => Date.parse(String(e.data?.published_at ?? '')) || -Infinity
  const latest = (a: Entry, b: Entry) => published(b) - published(a) || order(a, b)
  for (const [id, list] of members) {
    const holder = byId.get(id)
    // The parts of an event in the order of the programme.
    if (holder && !isFolder(holder)) list.sort(programmeOrder(holder, order))
    else list.sort(holder?.data?.subtype === 'news' ? latest : order)
  }
  roots.sort(order)
  return { byId, roots, members, up }
}

/** A place that other places lie in: a locality, a street, a square or grounds. */
export const holds = (e?: Entry): e is Entry => !!e && typeOf(e) === 'place' && ['locality', 'street', 'square', 'grounds'].includes(String(e.data?.kind))

/** What a new place in a street, on a square or on grounds is: a building. */
const kindIn = (parent: Entry | undefined) => (['street', 'square', 'grounds'].includes(String(parent?.data?.kind)) ? 'building' : undefined)

/**
 * What a new entry at the node `path` of the tree is like. `own`: the entry the node stands for. A new place gets that place as its
 * parent; directly under "Orte" it is a locality. (The other nodes are folders and the tops of the trees of folders: newContextIn.)
 */
export function newContextFor(path: string, own?: Entry, find?: (id: string) => Entry | undefined): NewContext | undefined {
  if (own) return newContextBelow(own, find)
  return path === 'entities/places' ? { type: 'place', kind: 'locality' } : undefined
}

/** What a new entry in a folder (or at the top of the tree of a kind, without `folder`) is: an entry of that kind, or with `asFolder` a folder. */
export function newContextIn(kind: FolderKind, folder?: Entry, asFolder = false): NewContext {
  // What is made in the folder of news is news.
  const news = !asFolder && kind === 'content' && folder?.data?.subtype === 'news'
  return { ...(asFolder ? { type: 'folder' as const, of: kind } : { type: kind as EntryType }), ...(folder ? { parent: idOf(folder) } : {}), ...(news ? { kind: 'news' } : {}) }
}

/** What a new entry below this one is: in a place that holds others a place, in a folder an entry of what it holds. */
export function newContextBelow(e: Entry, find: (id: string) => Entry | undefined = () => undefined): NewContext | undefined {
  // A new event below an event is a part of it; a part has no parts.
  if (typeOf(e) === 'event') return hostOf(e, find) ? undefined : { type: 'event', parent: idOf(e) }
  if (holds(e)) return { type: 'place', parent: idOf(e), kind: kindIn(e) }
  const kind = isFolder(e) ? filedAs(e) : undefined
  return kind ? newContextIn(kind, e) : undefined
}

/** What something is dropped on in the tree: a place that holds others (`parent`), a folder, or the top of one of the trees. */
export interface DropTarget {
  parent?: Entry
  folder?: Entry
  /** "Orte" itself: a place dropped there lies in none. */
  places?: true
  /** The top of the tree of this kind (Inhalte, Objekte, Personen, ...): what is dropped there is in no folder. */
  root?: FolderKind
  /** An event that is no part of another: an event dropped on it becomes a part of it. */
  event?: Entry
}

/** What a place or a folder or an entry is as a target when something is dropped beside it, as its sibling: what it lies in, or the top of its tree if it lies in none. */
export function siblingTarget(entry: Entry | undefined, entries: readonly Entry[]): DropTarget | undefined {
  if (!entry) return undefined
  const type = typeOf(entry)
  const parentId = parentIdOf(entry)
  const parent = parentId ? entries.find((e) => idOf(e) === parentId) : undefined
  if (type === 'place') {
    if (!parentId) return { places: true }
    return holds(parent) ? { parent } : undefined
  }
  const kind = filedAs(entry)
  if (!kind) return undefined
  // Beside a part of an event is another part of it.
  if (type === 'event' && parent && typeOf(parent) === 'event') return { event: parent }
  return parent && isFolder(parent) ? { folder: parent } : { root: kind }
}

/** Where something goes when it is dropped on a target: what it lies in then (`parent`; none: the top). Only this changes, the id and the file never. */
export interface ParentMove {
  parent?: string
}

/**
 * What dropping `dragged` on `target` does, if it can be done: it lies in the target instead of where it lay. Not into itself or into
 * what lies below it, not in a place of a kind the model does not allow, not in a folder that holds something else, not where it already is.
 * Dropped on the top of its tree, it lies in none.
 */
export function moveOf(dragged: Entry, target: DropTarget, entries: readonly Entry[]): ParentMove | undefined {
  const type = typeOf(dragged)
  const id = idOf(dragged)
  if (!type) return undefined
  let into: Entry | undefined
  if (type === 'place') {
    if (target.folder || target.root) return undefined
    if (target.parent) into = target.parent
    else if (!target.places) return undefined
    if (into) {
      if (!holds(into)) return undefined
      const kind = typeof dragged.data?.kind === 'string' ? dragged.data.kind : undefined
      if (kind !== undefined && !canLieIn(kind, String(into.data?.kind))) return undefined
    }
  } else {
    const kind = filedAs(dragged)
    if (target.event) {
      // An event becomes a part of another one: in its folder, one level only (no parts of parts, none for an event that has parts).
      const host = target.event
      const byId = new Map(entries.map((e) => [idOf(e), e]))
      if (type !== 'event' || idOf(host) === id || hostOf(host, (x) => byId.get(x))) return undefined
      if (entries.some((e) => typeOf(e) === 'event' && parentIdOf(e) === id)) return undefined
      return idOf(host) === parentIdOf(dragged) ? undefined : { parent: idOf(host) }
    }
    if (!kind || target.parent || target.places) return undefined
    if (target.root) {
      if (target.root !== kind || (type === 'content' && dragged.data?.kind === 'news')) return undefined
    } else if (target.folder) {
      if (!isFolder(target.folder) || target.folder.data?.of !== kind) return undefined
      // Only news lie in the folder of news, and news lie nowhere else.
      if ((target.folder.data.subtype === 'news') !== (type === 'content' && dragged.data?.kind === 'news')) return undefined
      into = target.folder
    } else return undefined
  }
  if (into) {
    // Not into itself or what lies below the dragged one.
    const byId = new Map(entries.map((e) => [idOf(e), e]))
    const seen = new Set<string>()
    for (let at: string | undefined = idOf(into); at !== undefined && !seen.has(at); at = parentIdOf(byId.get(at))) {
      if (at === id) return undefined
      seen.add(at)
    }
  }
  const next = into ? idOf(into) : undefined
  return next === parentIdOf(dragged) ? undefined : { parent: next }
}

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
  const key = streetKey(calledOf(entry) ?? '')
  if (key.length < 4) return []
  return entries
    .flatMap((e) => {
      const name = calledOf(e)
      if (e.path === entry.path || typeOf(e) !== type || name === undefined) return []
      const score = likeness(key, streetKey(name))
      return score > 0 ? [{ e, score }] : []
    })
    .sort((a, b) => b.score - a.score || titleOf(a.e).localeCompare(titleOf(b.e)))
    .slice(0, limit)
    .map((x) => x.e)
}

/** Whether two names of people may mean the same person: the same words in any order, all the words of one in the other (at least two), or one letter apart. */
export function samePersonNames(a: string, b: string): boolean {
  const [x, y] = [a, b].map((name) => slugify(name).split('-').filter(Boolean).sort())
  if (x.length < 2 || y.length < 2) return false
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  if (short.every((word) => long.includes(word))) return true
  const [s, t] = [slugify(a), slugify(b)]
  return Math.abs(s.length - t.length) <= 1 && distance(s, t) <= 1
}

/**
 * The accounts that may belong to a person the team knows, with that person (one at a time, the same name first): accounts without a person, unless
 * the team said that it is somebody else. An account that is like nobody is no problem.
 */
export function accountMatches(entries: readonly Entry[]): { account: Entry; person: Entry }[] {
  const accounts = entries.filter((e) => typeOf(e) === 'account' && !e.data?.person)
  if (accounts.length === 0) return []
  const persons = entries.filter((e) => typeOf(e) === 'person').sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'de') || idOf(a).localeCompare(idOf(b)))
  return accounts.flatMap((account) => {
    const name = titleOf(account)
    const others = new Set(refsIn(account))
    const alike = persons.filter((p) => !others.has(idOf(p)) && namesOf(p).some((n) => samePersonNames(name, n)))
    const person = alike.find((p) => slugify(titleOf(p)) === slugify(name)) ?? alike[0]
    return person ? [{ account, person }] : []
  })
}

/** The name of an entry under the entry its folder is named after: "Am Markt 3" under "Am Markt" is "Nr. 3". A name that only adds a qualifier in brackets ("Schnackenburg (Kern)") stays whole. */
export function shortName(name: string, parentName?: string): string {
  if (parentName && name.length > parentName.length + 1 && name.startsWith(`${parentName} `) && !name.startsWith(`${parentName} (`)) {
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
  let found = places.filter((e) => HOLDERS.includes(String(e.data?.kind)) && streetKey(nameOf(e.data) ?? '') === key)
  if (town) {
    const townKey = streetKey(town)
    const inTown = found.filter((e) => {
      const seen = new Set<string>()
      for (let at: Entry | undefined = e; at && !seen.has(idOf(at)); at = byId.get(parentIdOf(at) ?? '')) {
        seen.add(idOf(at))
        if (streetKey(nameOf(at.data) ?? '') === townKey) return true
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
  if (typeOf(entry) !== 'place' || !d || (d.kind !== undefined && d.kind !== 'building') || parentIdOf(entry) !== undefined) return undefined
  for (const text of [d.address, nameOf(d)]) {
    if (typeof text !== 'string') continue
    const parsed = parseAddress(text)
    const parent = parsed && findHolder(parsed.street, parsed.town, entries)
    if (parsed && parent && idOf(parent) !== idOf(entry)) return { parent, number: parsed.number }
  }
  return undefined
}

/** A building named only by its number ("3", "Nr. 3") in a street or place is named after it: "Niedernstraße 3". Else its own name. */
export function fullName(entry: Entry, entries: readonly Entry[]): string | undefined {
  const d = entry.data
  const name = nameOf(d)?.trim()
  if (typeOf(entry) !== 'place' || d?.kind !== 'building' || !name || !parentIdOf(entry)) return undefined
  const number = /^(?:nr\.?\s*)?(\d+[a-zA-Z]?)$/i.exec(name)?.[1]
  if (!number) return name
  const parent = entries.find((e) => idOf(e) === parentIdOf(entry))
  const above = nameOf(parent?.data)
  return above ? `${above} ${number}` : name
}

/** The kind a place has from how its name ends ("Elbstraße" is a street, "Marktplatz" a square, "Friedhof" grounds, "…brücke" a crossing); nothing if the name says nothing clear. */
export function kindFromName(name: string): 'street' | 'square' | 'grounds' | 'crossing' | 'water' | undefined {
  const n = name.trim()
  if (/\d$/.test(n)) return undefined
  if (/(friedhof|sportplatz|campingplatz|spielplatz|hafen|deich|park)$/i.test(n)) return 'grounds'
  if (/(straße|strasse|str\.|allee|gasse|chaussee|damm)$/i.test(n)) return 'street'
  if (/platz$/i.test(n)) return 'square'
  if (/(brücke|fähre|fähranleger)$/i.test(n)) return 'crossing'
  if (/(bach|fluss|kanal|graben|teich|weiher)$/i.test(n) || /(^|\s)(elbe|see)$/i.test(n)) return 'water'
  return undefined
}

/** The rank a place has from how its name begins ("Amt Lenzen-Elbtalaue", "Samtgemeinde Elbtalaue", "Landkreis Prignitz"); nothing if the name says nothing clear. */
export function rankFromName(name: string): 'joint_municipality' | 'county' | undefined {
  const n = name.trim()
  if (/^(amt|samtgemeinde|verbandsgemeinde|verwaltungsgemeinschaft)\s+\S/i.test(n)) return 'joint_municipality'
  if (/^(land)?kreis\s+\S/i.test(n)) return 'county'
  return undefined
}

/** The postal code a place has from the place above it (the nearest one that has one), and the name of that place. Nothing if none above has one. */
export function inheritedPostalCode(entry: Entry, entries: readonly Entry[]): { code: string; from: string } | undefined {
  const byId = new Map(entries.map((e) => [idOf(e), e]))
  const seen = new Set<string>([idOf(entry)])
  for (let at = byId.get(parentIdOf(entry) ?? ''); at && !seen.has(idOf(at)); at = byId.get(parentIdOf(at) ?? '')) {
    seen.add(idOf(at))
    const code = at.data?.postal_code
    const from = nameOf(at.data)
    if (typeof code === 'string' && code && from) return { code, from }
  }
  return undefined
}

/**
 * The address a building gets from where it lies: its name ("Gummern 3": the name of the place it is in, and a house number), the postal
 * code of the nearest place above it that has one, and the name of that place ("Gummern 3, 29493 Schnackenburg"). Nothing for any other entry.
 */
export function autoAddress(entry: Entry, entries: readonly Entry[]): string | undefined {
  const d = entry.data
  if (typeOf(entry) !== 'place' || d?.kind !== 'building' || !nameOf(d) || !parentIdOf(entry)) return undefined
  const byId = new Map(entries.map((e) => [idOf(e), e]))
  const parent = byId.get(parentIdOf(entry)!)
  const parentName = nameOf(parent?.data)
  if (!parentName) return undefined
  const label = fullName(entry, entries)
  if (!label || !label.startsWith(`${parentName} `) || !/^\d/.test(label.slice(parentName.length + 1))) return undefined
  const seen = new Set<string>()
  for (let at = parent; at && !seen.has(idOf(at)); at = byId.get(parentIdOf(at) ?? '')) {
    seen.add(idOf(at))
    const code = at.data?.postal_code
    const town = nameOf(at.data)
    if (typeof code === 'string' && code && town) return `${label}, ${code} ${town}`
  }
  return undefined
}

/**
 * A street or place is renamed: the addresses of what lies in it that start with its old name get the new one ("Elbstrasse 9, 29493
 * Schnackenburg" becomes "Elbstraße 9, ..."). Returns the entries that change, each as it is and as it becomes.
 */
export function planAddresses(entry: Entry, oldName: string, entries: readonly Entry[]): { before: Entry; after: Entry }[] {
  const name = nameOf(entry.data)
  if (typeOf(entry) !== 'place' || !name || !name.trim() || name === oldName) return []
  const id = idOf(entry)
  const byId = new Map(entries.map((e) => [idOf(e), e]))
  const lies = (e: Entry): boolean => {
    const seen = new Set<string>()
    for (let at = byId.get(parentIdOf(e) ?? ''); at && !seen.has(idOf(at)); at = byId.get(parentIdOf(at) ?? '')) {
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

/** What an entry is called, if it has a name or title already. */
export function calledOf(entry: Entry): string | undefined {
  const title = entry.data?.title
  return nameOf(entry.data) ?? (typeof title === 'string' && title ? title : undefined)
}

/** The field that names an entry: `name`, else `title`. */
export const nameFieldOf = (type: EntryType): 'name' | 'title' => ('name' in MODEL.types[type].fields ? 'name' : 'title')

/**
 * What deleting an entry does to the others: the references to it are taken out of their texts (an id out of a list, a single
 * reference removed), and nothing else changes. Returns the entries that change, each as it is and as it becomes.
 */
export function planRemoval(entry: Entry, all: Entry[]): { before: Entry; after: Entry }[] {
  const type = typeOf(entry)
  if (!type) return []
  return planRemovalOf(idOf(entry), type, all, entry)
}

/**
 * The references to an id taken out of the other entries, whether the entry itself is still there or not. Without a `type` (the entry is gone,
 * only the reference is left) it goes out of every field that refers to anything.
 */
export function planRemovalOf(id: string, type: EntryType | undefined, all: Entry[], entry?: Entry): { before: Entry; after: Entry }[] {
  const takes = (spec: { ref?: readonly string[] }) => (type ? !!spec.ref?.includes(type) : !!spec.ref)
  const changes: { before: Entry; after: Entry }[] = []
  for (const other of all) {
    const own = typeOf(other)
    if (other === entry || !own || !other.data) continue
    let text = other.text
    for (const [field, spec] of Object.entries(MODEL.types[own].fields) as [string, { ref?: readonly string[]; kind?: string }][]) {
      // A source that is this entry goes, and what named it no longer does.
      if (spec.kind === 'sources') {
        const keys = new Set(Object.entries(sourcesIn(other.data)).flatMap(([key, source]) => (source.entry === id ? [key] : [])))
        if (keys.size > 0) text = withValues(withText(other, text), withoutSources(readObject(text) ?? {}, keys))
        continue
      }
      if (spec.kind === 'values') {
        const list = valuesIn(other.data, field)
        const next = list.filter((v) => v.value !== id).map((v) => (v.as?.with === id ? { ...v, as: undefined } : v))
        if (JSON.stringify(next) === JSON.stringify(list)) continue
        const result = setField(text, field, revalued(undefined, field, next), other.data[field])
        if (result.ok) text = result.text
        continue
      }
      if (spec.kind === 'relations') {
        const list = other.data[field]
        if (!Array.isArray(list)) continue
        const next = withoutTarget(list as Relation[], id)
        if (JSON.stringify(next) === JSON.stringify(list)) continue
        const result = setField(text, field, next, list)
        if (result.ok) text = result.text
        continue
      }
      if (!takes(spec)) continue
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

/** A date (or date with a time) the way people read it: "Sa., 04.04.2026, 20:00 Uhr". An inexact one as a period is read (um 1888). */
export function whenText(when: unknown): string {
  if (!isWhen(when)) return typeof when === 'string' ? periodText(when) : String(when ?? '')
  const day = new Date(`${when.slice(0, 10)}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
  return when.length > 10 ? `${day}, ${when.slice(11, 16)} Uhr` : day
}

/** The day of a moment without its time (an inexact date as it is), and its time (none: empty). */
export const dayOfWhen = (when: string | undefined): string | undefined => (isWhen(when) ? when.slice(0, 10) : when)
export const timeOfWhen = (when: string | undefined): string => (isWhen(when) ? when.slice(11) : '')

const today = () => new Date().toISOString().slice(0, 10)
const until = () => `${Number(today().slice(0, 4)) + 15}-12-31`

/** The upcoming dates of a rule (from today on); none if the rule is not right. */
export function nextDates(rule: { rrule: string; start: string; days?: number }, count = 3): Occurrence[] {
  try {
    return occurrences({ rule }, today(), until()).slice(0, count)
  } catch {
    return []
  }
}

type ListedDate = import('@editor/core').EventDate
/** The next date of a rule nothing is said about yet: the one an exception is most likely about. */
export function nextException(rule: { rrule: string; start: string; days?: number }, dates: ListedDate[]): ListedDate | undefined {
  try {
    const next = occurrences({ rule, dates }, today(), until()).find((o) => o.source === 'rule')
    return next && { start: next.start, ...(next.end ? { end: next.end } : {}) }
  } catch {
    return undefined
  }
}

/** A date as a day or a span ("Fr., 17.07.2026 – So., 19.07.2026", "Sa., 18.07.2026, 20:00–23:00 Uhr", "1939–1945"). */
export function occurrenceText({ start, end }: { start: string; end?: string }): string {
  if (!end || end === start) return whenText(start)
  if (!isWhen(start) && !isWhen(end)) return periodText(`${start}/${end}`)
  if (timeOfWhen(start) && timeOfWhen(end) && dayOfWhen(start) === dayOfWhen(end)) return `${whenText(start).replace(/ Uhr$/, '')}–${timeOfWhen(end)} Uhr`
  return `${whenText(start)} – ${whenText(end)}`
}

/** One date of a part of an event, and the occurrence of the event it falls into (none: outside of it). */
export interface ProgrammeDate {
  part: Entry
  start?: string
  end?: string
  feast?: string
  day?: number
}

/** The dates of a part: the listed ones, and those its rule gives this year and the next. */
function datesOfPart(host: Entry, part: Entry): ProgrammeDate[] {
  const own = scheduleOf(part.data ?? {})
  const span = spanFor(today())
  try {
    const listed = (own.dates ?? []).filter((d) => d && !d.cancelled && typeof d.start === 'string')
    const ruled = own.rule ? occurrences(own, span.from, span.to).filter((o) => o.source === 'rule') : []
    return [...listed, ...ruled].map((d) => ({ part, start: d.start, ...(d.end ? { end: d.end } : {}), ...feastDay(scheduleOf(host.data ?? {}), d.start) }))
  } catch {
    return []
  }
}

/** The programme of an event: the dates of its parts, the latest occurrence first, inside it by day and time; parts without a date at the end. */
export function programmeOf(host: Entry, entries: Entry[]): ProgrammeDate[] {
  const rows = entries.filter((e) => typeOf(e) === 'event' && parentIdOf(e) === idOf(host)).flatMap((part) => {
    const dates = datesOfPart(host, part)
    return dates.length > 0 ? dates : [{ part }]
  })
  const group = (r: ProgrammeDate) => r.feast ?? r.start?.slice(0, 10) ?? ''
  return rows.sort((a, b) => group(b).localeCompare(group(a)) || (a.start ?? '').localeCompare(b.start ?? '') || titleOf(a.part).localeCompare(titleOf(b.part), 'de'))
}

/** The order of the parts of an event: by the day of the event and the time of the latest date of each, whatever year it is from. */
function programmeOrder(host: Entry, order: (a: Entry, b: Entry) => number): (a: Entry, b: Entry) => number {
  const keys = new Map<Entry, { day: number; time: string }>()
  const keyOf = (e: Entry) => {
    const known = keys.get(e)
    if (known) return known
    const last = datesOfPart(host, e).sort((a, b) => a.start!.localeCompare(b.start!)).at(-1)
    const key = { day: last?.day ?? 1e6, time: last?.day ? last.start!.slice(11) : (last?.start ?? '') }
    keys.set(e, key)
    return key
  }
  return (a, b) => keyOf(a).day - keyOf(b).day || keyOf(a).time.localeCompare(keyOf(b).time) || order(a, b)
}

export { parseAddress, streetKey }

/** A link that was given out for an album (`upload_links`): `version` is what it is made from; the last one of the list is the one that works. */
export interface UploadLinkRecord {
  version: string
  from?: string
  by?: string
  ended?: string
}

/** An album of photos that may get an upload link: not the album of a person's own stream (Alben › Personen). */
export const isPhotoAlbum = (data: Record<string, unknown> | undefined): boolean => data?.type === 'folder' && data.subtype === 'album' && data.of === 'object' && !isPersonAlbum(data)

/** The version of a new link: random, short, of lower-case letters and digits. */
export const newLinkVersion = (): string => Math.random().toString(36).slice(2, 10).padEnd(8, '0')

/** The version of the link that works: the last one of the list (1 while nothing was recorded). */
export const activeLinkVersion = (links: UploadLinkRecord[]): string => links.at(-1)?.version ?? '1'

/**
 * The list with a new link at its end: the one that worked until now is marked as ended today (a link of the first kind, made before anything was
 * recorded, has the version 1 and is added first).
 */
export function renewedLinks(links: UploadLinkRecord[], version: string, today: string, by?: string): UploadLinkRecord[] {
  const before = links.length > 0 ? links : [{ version: '1' }]
  return [...before.slice(0, -1), { ...before[before.length - 1], ended: today }, { version, from: today, ...(by ? { by } : {}) }]
}
