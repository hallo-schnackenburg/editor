// The rows of the SQLite database of a data repository (scripts/build-sqlite.ts writes them): what a client that asks questions of the whole
// archive needs (search, filters, trees, the files of a picture). Made from the entries, never the source of anything. This is the part that
// needs no SQLite; scripts/sqlite-write.ts puts the rows into the file. Internal fields (notes, the context for the AI, the facts of the work on
// an entry) are not in it: the file is published.

import { withoutTranscripts } from './transcript.js'
import { buildCalendar } from './calendar.js'
import { MODEL } from './model.generated.js'
import { PEOPLE_FOLDER_ID } from './people.js'
import { refFieldsOf } from './consistency.js'
import { parentOf } from './groups.js'
import { isStoredPath } from './paths.js'
import { periodYears } from './period.js'
import { functionText, type FunctionRef } from './relations.js'
import { isCurrent, nameLabel, nameOf, namesIn, sourcesIn, statementsIn, today as asToday, valueFields, valueOf, valuesIn, type Value } from './values.js'
import { scheduleOf } from './recurrence.js'
import { readObject } from './yaml/read.js'
import type { RepoFile } from './repo.js'

type Data = Record<string, unknown>

export interface EntryRow {
  id: string
  path: string
  type: string
  title: string
  kind: string | null
  subtype: string | null
  parent: string | null
  of: string | null
  date: string | null
  /** The years the date spans (196X is 1960 to 1969), to sort and filter by. */
  year_from: number | null
  year_to: number | null
  lat: number | null
  lon: number | null
  /** The entry as JSON, without its internal fields; of what can change or be disputed what holds today, as plain values (`name` is a text, `place` a list of ids). All values are in `statements`. */
  data: string
}

export interface SqliteRows {
  entries: EntryRow[]
  /** `function` is what the entry names the referenced person as ("Bürgermeister:in": the label of the relation, in the form of their gender), if it does. `current`: it holds now (a former place does not). */
  refs: { from_id: string; field: string; to_id: string; position: number; current: number; function: string | null }[]
  /** The dates of the events: every occurrence of every event in the span of the calendar (this year and the next), with places, organizers, links and the parts of the programme. */
  dates: { entry: string; title: string; start: string; end: string | null; note: string | null; data: string }[]
  tags: { entry: string; tag: string }[]
  /**
   * The values of the fields that can change or be disputed (the names, the date of a birth, the place, the organizer, …), all of them in their order. `value`: a text, a date, an id or the key of an option;
   * `label`: what people read as the kind of a name (Geburtsname) or as the option (Museum); `current`: it holds now; `sources`: JSON, a list of { entry?, text?, note? }.
   */
  statements: { entry: string; field: string; position: number; value: string; kind: string | null; label: string | null; period: string | null; current: number; note: string | null; sources: string | null }[]
  texts: { entry: string; role: string; markdown: string }[]
  /** The files of an object: where they are in the store, and the small preview of a picture. */
  files: { entry: string; role: string; num: number | null; path: string; preview: string | null; sha256: string }[]
  /** The German names a client shows, from the model, so that no client keeps a copy: `type` (the types), `<type>.<field>` (the values of a field with a choice, `object.license` with the address of the license). */
  labels: { set: string; key: string; label: string; url: string | null }[]
  /** What a client needs to know of the data that is no entry: `people_folder`, the folder of the albums of the people. */
  meta: Record<string, string>
  /** What the full-text search looks into. */
  search: { id: string; title: string; names: string; tags: string; body: string }[]
}

/** Fields that are for the people who work on the archive. Not published either: the people a picture shows (`publicOf`), and what is written on a file (`transcript` at the files; Sven, 2026-12-23). */
const INTERNAL = ['faces', 'writing', 'notes', 'ai_context', 'other_persons', 'import', 'checked', 'uploaded']

const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : undefined)
const isObj = (x: unknown): x is Data => typeof x === 'object' && x !== null && !Array.isArray(x)

/**
 * An object without the people a picture or a film shows (`about`): with an entry, only by name, or unknown. Of what leads to no entry nothing is
 * published, for it may be a person; whom a document or a recording mentions is, when there is an entry. The same for whom it was addressed to (`recipient`).
 */
function publicOf(data: Data, typeOf: ReadonlyMap<string, string>): Data {
  if (data.type !== 'object') return data
  const shows = ['image', 'video'].includes(String(data.kind))
  const open: Data = { ...data }
  for (const field of ['about', 'recipient']) {
    const known = valuesIn(data, field).filter((v) => typeOf.has(v.value) && !(field === 'about' && shows && typeOf.get(v.value) === 'person'))
    if (known.length > 0) open[field] = known
    else delete open[field]
  }
  return open
}

/** The years of an EDTF date or interval: 196X is 1960 to 1969, 1960/1969 the two ends. */
export function yearsOf(date: string | undefined): { from: number | null; to: number | null } {
  const years = date ? periodYears(date) : undefined
  return { from: years?.from ?? null, to: years?.to ?? null }
}

/** The labels of the model: the types, and the values of every field with a choice. */
export function labelRows(): SqliteRows['labels'] {
  type Field = { options?: Record<string, string>; urls?: Record<string, string> }
  return Object.entries(MODEL.types).flatMap(([type, t]) => [
    { set: 'type', key: type, label: t.label as string, url: null },
    ...Object.entries(t.fields as Record<string, Field>).flatMap(([field, f]) => Object.entries(f.options ?? {}).map(([key, label]) => ({ set: `${type}.${field}`, key, label, url: f.urls?.[key] ?? null }))),
  ])
}

/** `now`: the moment the calendar span of the dates is counted from. */
export function sqliteRows(files: readonly RepoFile[], now: Date = new Date()): SqliteRows {
  const rows: SqliteRows = { entries: [], refs: [], dates: [], tags: [], statements: [], texts: [], files: [], labels: labelRows(), meta: { people_folder: PEOPLE_FOLDER_ID }, search: [] }
  const seen = new Set<string>()
  const byId = new Map<string, Data>()
  const named = new Map<SqliteRows['refs'][number], FunctionRef>()
  const types = new Map(files.flatMap((file): [string, string][] => {
    const data = isStoredPath(file.path) ? readObject(file.text) : undefined
    return data && str(data.id) ? [[String(data.id), str(data.type) ?? '']] : []
  }))
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (!isStoredPath(file.path)) continue
    const read = readObject(file.text)
    if (!read) continue
    const data = publicOf(read, types)
    const id = str(data.id) ?? file.path.slice(file.path.lastIndexOf('/') + 1).replace(/\.yaml$/, '')
    if (seen.has(id)) continue
    seen.add(id)
    byId.set(id, data)

    const name = nameOf(data)
    const title = name ?? str(data.title) ?? id
    const date = valueOf(data, 'date') ?? str(data.published_at)?.slice(0, 10)
    const years = yearsOf(date)
    const location = isObj(data.location) ? data.location : undefined
    const open = Object.fromEntries(Object.entries(data).flatMap(([key, value]) => (INTERNAL.includes(key) ? [] : [[key, key === 'files' ? withoutTranscripts(value) : value]])))
    const shown = asToday(open)
    const tags = (Array.isArray(data.tags) ? data.tags : []).filter((t): t is string => typeof t === 'string')
    rows.entries.push({
      id,
      path: file.path,
      type: str(data.type) ?? '',
      title,
      kind: str(data.kind) ?? null,
      subtype: str(data.subtype) ?? null,
      parent: parentOf(data) ?? null,
      of: str(data.of) ?? null,
      date: date ?? null,
      year_from: years.from,
      year_to: years.to,
      lat: typeof location?.lat === 'number' ? location.lat : null,
      lon: typeof location?.lon === 'number' ? location.lon : null,
      data: JSON.stringify(shown),
    })

    refFieldsOf(open).forEach((ref, position) => {
      const row: SqliteRows['refs'][number] = { from_id: id, field: ref.field, to_id: ref.id, position, current: ref.current ? 1 : 0, function: null }
      rows.refs.push(row)
      if (ref.as) named.set(row, ref.as)
    })
    for (const tag of new Set(tags)) rows.tags.push({ entry: id, tag })

    const names = namesIn(data)
    const sources = sourcesIn(data)
    const state = (field: string, list: readonly (Value & { kind?: string })[], labelOf: (v: Value) => string | undefined) =>
      list.forEach((v, position) => {
        const from = (v.sources ?? []).flatMap((key) => (sources[key] ? [sources[key]] : []))
        rows.statements.push({ entry: id, field, position, value: v.value, kind: v.kind ?? null, label: labelOf(v) || null, period: v.period ?? null, current: isCurrent(v.period) ? 1 : 0, note: v.note ?? null, sources: from.length > 0 ? JSON.stringify(from) : null })
      })
    if (Array.isArray(data.name)) state('name', names, nameLabel)
    // Who wrote a text and what it is about is no statement that changes: these are in `refs`.
    for (const [field, spec] of valueFields(data.type)) if (!spec.function && !INTERNAL.includes(field)) state(field, valuesIn(data, field), (v) => v.label ?? spec.options?.[v.value])

    // What has no field of its own: what it is about is the label.
    state('other', statementsIn(data), (v) => v.label)

    // When it took place: every listed date, one with an end as start/end.
    if (data.type === 'event') state('dates', (scheduleOf(data).dates ?? []).filter((d) => d && !d.cancelled && typeof d.start === 'string').map((d) => ({ value: d.end ? `${d.start}/${d.end}` : d.start, ...(d.sources ? { sources: d.sources } : {}), ...(d.note ? { note: d.note } : {}) })), () => undefined)

    // The texts: the roles of a content, and the free texts of the other entries.
    const texts: [string, string][] = []
    if (isObj(data.text)) for (const [role, value] of Object.entries(data.text)) if (typeof value === 'string' && value !== '') texts.push([role, value])
    for (const role of ['description', 'caption'] as const) {
      const value = str(data[role])
      if (value) texts.push([role, value])
    }
    for (const [role, markdown] of texts) rows.texts.push({ entry: id, role, markdown })

    for (const f of Array.isArray(data.files) ? data.files : []) {
      if (!isObj(f) || typeof f.path !== 'string' || typeof f.sha256 !== 'string') continue
      const preview = (Array.isArray(f.variants) ? f.variants : []).find((v: unknown) => isObj(v) && v.kind === 'preview' && typeof v.path === 'string') as Data | undefined
      rows.files.push({ entry: id, role: str(f.role) ?? 'main', num: typeof f.num === 'number' ? f.num : null, path: f.path, preview: (preview?.path as string | undefined) ?? null, sha256: f.sha256 })
    }

    rows.search.push({ id, title, names: names.map((n) => n.value).filter((value) => value !== title).join(' '), tags: tags.join(' '), body: texts.map(([, markdown]) => markdown).join('\n\n') })
  }

  // What an entry names a person as: the value says which of the relations of the person it is (`as`).
  for (const ref of rows.refs) {
    const fn = named.get(ref)
    const label = fn ? functionText(fn, byId.get(ref.to_id)).label : ''
    if (label) ref.function = label
  }

  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now)
  for (const event of buildCalendar(files, today, now.toISOString()).events) {
    rows.dates.push({ entry: event.id, title: event.title, start: event.start, end: event.end ?? null, note: event.note ?? null, data: JSON.stringify(event) })
  }
  return rows
}
