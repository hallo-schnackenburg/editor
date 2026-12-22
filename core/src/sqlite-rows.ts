// The rows of the SQLite database of a data repository (scripts/build-sqlite.ts writes them): what a client that asks questions of the whole
// archive needs (search, filters, trees, the files of a picture). Made from the entries, never the source of anything. This is the part that
// needs no SQLite; scripts/sqlite-write.ts puts the rows into the file. Internal fields (notes, the context for the AI, the facts of the work on
// an entry) are not in it: the file is published.

import { buildCalendar } from './calendar.js'
import { MODEL } from './model.generated.js'
import { PEOPLE_FOLDER_ID } from './people.js'
import { refFieldsOf } from './consistency.js'
import { isStoredPath } from './paths.js'
import { periodYears } from './period.js'
import { functionText, type FunctionRef } from './relations.js'
import { isCurrent, nameLabel, nameOf, namesIn, sourcesIn } from './values.js'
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
  /** The entry as JSON, without its internal fields; of what can change or be disputed the value of today (`name` is a text). All values are in `statements`. */
  data: string
}

export interface SqliteRows {
  entries: EntryRow[]
  /** `function` is what the entry names the referenced person as ("Bürgermeister:in": the label of the relation, in the form of their gender), if it does. */
  refs: { from_id: string; field: string; to_id: string; position: number; function: string | null }[]
  /** The dates of the events: every occurrence of every event in the span of the calendar (this year and the next), with places, organizers, links and the parts of the programme. */
  dates: { entry: string; title: string; start: string; end: string | null; note: string | null; data: string }[]
  tags: { entry: string; tag: string }[]
  /**
   * The values of the fields that can change or be disputed (so far the names), all of them in their order. `label`: what people read as the kind of a name
   * (Geburtsname); `current`: it holds now; `sources`: JSON, a list of { entry?, text?, note? }.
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

/** Fields that are for the people who work on the archive. */
const INTERNAL = ['notes', 'ai_context', 'other_persons', 'import', 'checked', 'uploaded']

const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : undefined)
const isObj = (x: unknown): x is Data => typeof x === 'object' && x !== null && !Array.isArray(x)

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
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (!isStoredPath(file.path)) continue
    const data = readObject(file.text)
    if (!data) continue
    const id = str(data.id) ?? file.path.slice(file.path.lastIndexOf('/') + 1).replace(/\.yaml$/, '')
    if (seen.has(id)) continue
    seen.add(id)
    byId.set(id, data)

    const name = nameOf(data)
    const title = name ?? str(data.title) ?? id
    const date = str(data.date) ?? str(data.published_at)?.slice(0, 10)
    const years = yearsOf(date)
    const location = isObj(data.location) ? data.location : undefined
    const open = Object.fromEntries(Object.entries(data).filter(([key]) => !INTERNAL.includes(key)))
    const shown = name === undefined ? open : { ...open, name }
    const tags = (Array.isArray(data.tags) ? data.tags : []).filter((t): t is string => typeof t === 'string')
    rows.entries.push({
      id,
      path: file.path,
      type: str(data.type) ?? '',
      title,
      kind: str(data.kind) ?? null,
      subtype: str(data.subtype) ?? null,
      parent: str(data.parent) ?? null,
      of: str(data.of) ?? null,
      date: date ?? null,
      year_from: years.from,
      year_to: years.to,
      lat: typeof location?.lat === 'number' ? location.lat : null,
      lon: typeof location?.lon === 'number' ? location.lon : null,
      data: JSON.stringify(shown),
    })

    refFieldsOf(open).forEach((ref, position) => rows.refs.push({ from_id: id, field: ref.field, to_id: ref.id, position, function: null }))
    for (const tag of new Set(tags)) rows.tags.push({ entry: id, tag })

    const names = namesIn(data)
    const sources = sourcesIn(data)
    if (Array.isArray(data.name)) {
      names.forEach((n, position) => {
        const from = (n.sources ?? []).flatMap((key) => (sources[key] ? [sources[key]] : []))
        rows.statements.push({ entry: id, field: 'name', position, value: n.value, kind: n.kind ?? null, label: nameLabel(n) || null, period: n.period ?? null, current: isCurrent(n.period) ? 1 : 0, note: n.note ?? null, sources: from.length > 0 ? JSON.stringify(from) : null })
      })
    }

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

  // What an entry names a person as: its `as` says which of the relations of the person it is.
  for (const ref of rows.refs) {
    const as = byId.get(ref.from_id)?.as
    const fn = isObj(as) && isObj(as[ref.to_id]) ? (as[ref.to_id] as FunctionRef) : undefined
    const label = fn ? functionText(fn, byId.get(ref.to_id)).label : ''
    if (label) ref.function = label
  }

  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now)
  for (const event of buildCalendar(files, today, now.toISOString()).events) {
    rows.dates.push({ entry: event.id, title: event.title, start: event.start, end: event.end ?? null, note: event.note ?? null, data: JSON.stringify(event) })
  }
  return rows
}
