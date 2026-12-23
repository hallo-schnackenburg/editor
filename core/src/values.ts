// The values of an entry that can change or be disputed are lists: `value` with the `period` it holds, the `sources` it is known from (keys of the
// list of sources of the entry) and a `note`; a name also has a `kind`. This is the one place that says which value holds now, so that the
// editor, the checks and the database agree. The names have a list of their own (`names`), the other fields are declared with `values` in contents.yaml;
// folders and accounts have a plain text as their name.

import { MODEL } from './model.generated.js'
import { parsePeriod } from './period.js'
import type { Issue } from './types.js'

type Data = Record<string, unknown>
const isObj = (x: unknown): x is Data => typeof x === 'object' && x !== null && !Array.isArray(x)
const text = (x: unknown): string | undefined => (typeof x === 'string' && x !== '' ? x : undefined)

/** One value of a field: a date, the id of an entry, a text, or one of the options; `other` with a `label` is a text of its own. */
export interface Value {
  value: string
  label?: string
  period?: string
  sources?: string[]
  note?: string
  /** The function a person is named in (which of their relations). */
  as?: { kind?: string; with?: string; name?: string }
  /** Where in the picture it is (a face). */
  at?: Region
  /** Of a place where something is to be found: the original is there, its call number or id there, its address, and the day somebody last saw it. */
  original?: true
  reference?: string
  uri?: string
  retrieved?: string
}

/** A part of a picture: its middle and its size, as parts of the width and the height of the picture (0 to 1). */
export interface Region {
  x: number
  y: number
  w: number
  h: number
}

/** What the model says of a field with values. `many`: several hold at the same time. */
export interface ValuesSpec {
  label: string
  kind: 'values'
  of: 'edtf' | 'ref' | 'choice' | 'text'
  ref?: readonly string[]
  options?: Record<string, string>
  many?: true
  /** A text can stand instead of an entry (an address): `other` with a `label`. */
  free?: true
  period?: true
  sourced?: true
  function?: true
  /** A value can have a place in the picture, and be `unknown`. */
  at?: true
  /** A value says where something is to be found. */
  find?: true
  applies?: readonly string[]
}

export interface NameValue {
  value: string
  /** One of the name kinds, or `other` with a `label`; without one it is what the entry is called. */
  kind?: string
  label?: string
  period?: string
  sources?: string[]
  note?: string
}

/** What is known of an entry and has no field of its own (`other`): what it is about in words (Konfession), and the value as a text. */
export interface Statement {
  label: string
  value: string
  period?: string
  sources?: string[]
  note?: string
}

/** Where something is known from: an entry (with the page, …) or a free text. */
export interface Source {
  entry?: string
  text?: string
  note?: string
}
export type Sources = Record<string, Source>

export const NAME_KINDS = MODEL.nameKinds as unknown as Record<string, { label: string; on: readonly string[] }>

/** The kinds of names an entry of this type can have. */
export const nameKindsFor = (type: string): [string, string][] => Object.entries(NAME_KINDS).flatMap(([key, kind]) => (kind.on.includes(type) ? [[key, kind.label] as [string, string]] : []))

/** What people read as the kind of a name: Geburtsname, or the label of a free one. */
export const nameLabel = (name: NameValue): string => (name.kind === undefined ? '' : name.kind === 'other' ? (name.label ?? '') : (NAME_KINDS[name.kind]?.label ?? name.kind))

/** Whether what has this period still holds: no period, or one that goes on. An end, known or not (1923/), is over. */
export const isCurrent = (period: string | undefined): boolean => !period || parsePeriod(period)?.ongoing === true

/** The fields with values of a type (`place`, or its whole path), in the order of the model. */
export function valueFields(type: unknown): [string, ValuesSpec][] {
  const fields = typeof type === 'string' ? (MODEL.types as unknown as Record<string, { fields: Record<string, { kind: string }> }>)[type.split(':')[0]!]?.fields : undefined
  return Object.entries(fields ?? {}).filter((entry): entry is [string, ValuesSpec] => entry[1].kind === 'values')
}

/** The values of a field, in their order. A plain text or a list of them (a field without values, a line of the index) is read as values too. */
export function valuesIn(data: Data | undefined, field: string): Value[] {
  const have = data?.[field]
  return (Array.isArray(have) ? have : [have]).flatMap((v: unknown) => (text(v) ? [{ value: v as string }] : isObj(v) && text(v.value) ? [v as unknown as Value] : []))
}

/** The values of a field that hold now: of a field with one value at a time the topmost one. */
export function currentValues(data: Data | undefined, field: string): Value[] {
  const now = valuesIn(data, field).filter((v) => isCurrent(v.period))
  const spec = valueFields(data?.type).find(([name]) => name === field)?.[1]
  return spec && !spec.many ? now.slice(0, 1) : now
}

/** Whether a value of a field with references leads to an entry: not when it is a text of its own (`other`) or nobody known (`unknown`). */
export const leadsTo = (spec: { free?: true; at?: true }, value: string): boolean => !(spec.free && value === 'other') && !(spec.at && value === 'unknown')

/** What a value says in the data as it is today: a free one its label. */
const saying = (v: Value): string => (v.value === 'other' && v.label ? v.label : v.value)

/** The values of a field that hold now, as plain texts (ids, dates, keys of options; a free one is its label). */
export const valuesOf = (data: Data | undefined, field: string): string[] => currentValues(data, field).map(saying)

/** The topmost value of a field that holds now. */
export const valueOf = (data: Data | undefined, field: string): string | undefined => valuesOf(data, field)[0]

/** A value without the parts that are empty; nothing without a value, or for a free one without its label. */
export function cleanValue(v: Value): Value | undefined {
  const label = v.label?.trim()
  const [note, reference, uri] = [v.note?.trim(), v.reference?.trim(), v.uri?.trim()]
  if (!v.value.trim() || (v.value === 'other' && 'label' in v && !label)) return undefined
  return {
    value: v.value.trim(),
    ...(label ? { label } : {}),
    ...(v.period ? { period: v.period } : {}),
    ...(v.sources?.length ? { sources: v.sources } : {}),
    ...(note ? { note } : {}),
    ...(v.as ? { as: v.as } : {}),
    ...(v.at ? { at: v.at } : {}),
    ...(v.original ? { original: v.original } : {}),
    ...(reference ? { reference } : {}),
    ...(uri ? { uri } : {}),
    ...(v.retrieved ? { retrieved: v.retrieved } : {}),
  }
}

/**
 * The values of a field after something plain was entered for it: a text, or a list of texts, is what holds now (a value that says the same stays with all
 * it says, the earlier ones stay, an empty one takes what holds now away); a list of values is taken as it is. `undefined`: the field is empty then.
 */
export function revalued(data: Data | undefined, field: string, entered: unknown): Value[] | undefined {
  const given = (Array.isArray(entered) ? entered : [entered]).filter((v) => text(v) || isObj(v))
  const have = valuesIn(data, field)
  let next: Value[]
  if (given.some(isObj)) next = given.map((v) => (isObj(v) ? (v as unknown as Value) : { value: v as string }))
  else {
    const now = have.filter((v) => isCurrent(v.period))
    next = [...(given as string[]).map((value) => now.find((v) => saying(v) === value) ?? { value }), ...have.filter((v) => !isCurrent(v.period))]
  }
  const clean = next.flatMap((v) => cleanValue(v) ?? [])
  return clean.length > 0 ? clean : undefined
}

/** The entry as it is today: every field with values is what holds now (a list where several can, else one text), the name what it is called. Where something is to be found stays as it is: a name without its address says little. */
export function today(data: Data): Data {
  const fields = new Map(valueFields(data.type))
  return Object.fromEntries(
    Object.entries(data).flatMap(([field, value]) => {
      const spec = fields.get(field)
      const now = spec && !spec.find ? (spec.many ? valuesOf(data, field) : valueOf(data, field)) : field === 'name' ? nameOf(data) : value
      return now === undefined || (spec?.many && Array.isArray(now) && now.length === 0) ? [] : [[field, now]]
    }),
  )
}

/** All names of an entry, in their order; a plain text (a folder, an account) is its one name. */
export function namesIn(data: Data | undefined): NameValue[] {
  const name = data?.name
  if (typeof name === 'string') return name ? [{ value: name }] : []
  return Array.isArray(name) ? name.filter((n): n is NameValue & Data => isObj(n) && !!text(n.value)) : []
}

/** The name the entry is called by: the topmost without a kind that is in use now; if there is none, the topmost of all. */
function calledBy(names: readonly NameValue[]): NameValue | undefined {
  return names.find((n) => !n.kind && isCurrent(n.period)) ?? names[0]
}

/** What an entry is called today. */
export const nameOf = (data: Data | undefined): string | undefined => calledBy(namesIn(data))?.value

/** The statements of an entry that have no field of their own, in their order. */
export const statementsIn = (data: Data | undefined): Statement[] => (Array.isArray(data?.other) ? data.other.filter((s): s is Statement & Data => isObj(s) && !!text(s.label) && !!text(s.value)) : [])

/** A statement without the parts that are empty; nothing when neither its label nor its value is there (one of them missing is an issue, not nothing). */
export function cleanStatement(s: Partial<Statement>): Partial<Statement> | undefined {
  const [label, value, note] = [s.label?.trim(), s.value?.trim(), s.note?.trim()]
  if (!label && !value) return undefined
  return { ...(label ? { label } : {}), ...(value ? { value } : {}), ...(s.period ? { period: s.period } : {}), ...(s.sources?.length ? { sources: s.sources } : {}), ...(note ? { note } : {}) }
}

/** The value of the field `name` of an entry that is called `value` from now on (a correction, no history): in the form its type has. */
export function renamed(data: Data, value: string): string | NameValue[] {
  const field = (MODEL.types as unknown as Record<string, { fields: Record<string, { kind: string }> }>)[String(data.type)]?.fields.name
  if (field?.kind !== 'names') return value
  const names = namesIn(data)
  const old = calledBy(names)
  return old ? names.map((n) => (n === old ? { ...n, value } : n)) : [{ value }]
}

/** The sources of an entry, by their key. */
export const sourcesIn = (data: Data | undefined): Sources => (isObj(data?.sources) ? (Object.fromEntries(Object.entries(data.sources).filter(([, s]) => isObj(s))) as Sources) : {})

const FILLERS = new Set(['der', 'die', 'das', 'des', 'dem', 'den', 'ein', 'eine', 'einer', 'von', 'vom', 'mit', 'im', 'in', 'am', 'an', 'aus', 'zu', 'zur', 'zum', 'und'])

/** A short readable key for a source, from its text or the title of its entry (`words`: a slug): its first two words that say something; a number after it when it is taken. */
export function sourceKey(words: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const parts = words.split('-').filter(Boolean)
  const telling = parts.filter((w) => !FILLERS.has(w))
  const base = (telling.length > 0 ? telling : parts).slice(0, 2).join('-').slice(0, 40).replace(/-+$/, '') || 'quelle'
  for (let n = 1; ; n++) {
    const key = n === 1 ? base : `${base}-${n}`
    if (!used.has(key)) return key
  }
}

/** The lists of an entry whose items name sources by key (names, relations, values). */
const sourced = (data: Data): string[] => Object.keys(data).filter((field) => Array.isArray(data[field]) && (data[field] as unknown[]).some((item) => isObj(item) && Array.isArray(item.sources)))

/** The keys of sources that the values and relations of an entry name. */
export const sourceKeysOf = (data: Data): string[] => [...new Set(sourced(data).flatMap((field) => data[field] as unknown[]).flatMap((item: unknown) => (isObj(item) && Array.isArray(item.sources) ? item.sources.filter((key): key is string => typeof key === 'string') : [])))]

/** What changes in an entry when these sources go (their keys): the fields with their new values, `undefined` for one that is empty then. */
export function withoutSources(data: Data, gone: ReadonlySet<string>): Record<string, unknown> {
  const changes: Record<string, unknown> = {}
  const left = Object.entries(sourcesIn(data)).filter(([key]) => !gone.has(key))
  if (left.length !== Object.keys(sourcesIn(data)).length) changes.sources = left.length > 0 ? Object.fromEntries(left) : undefined
  for (const field of sourced(data)) {
    const list = data[field] as unknown[]
    if (!list.some((item) => isObj(item) && Array.isArray(item.sources) && item.sources.some((key) => gone.has(key)))) continue
    changes[field] = list.map((item: unknown) => {
      if (!isObj(item) || !Array.isArray(item.sources)) return item
      const { sources, ...rest } = item as Data & { sources: string[] }
      const keys = sources.filter((key) => !gone.has(key))
      return keys.length > 0 ? { ...rest, sources: keys } : rest
    })
  }
  return changes
}

/** The names, values and sources of an entry: kinds that go with its type, one name (and one value, where only one can be) at a time, sources that are there. */
export function checkValues(entry: unknown): Issue[] {
  if (!isObj(entry) || typeof entry.type !== 'string') return []
  const issues: Issue[] = []
  if (Array.isArray(entry.name)) {
    const kinds = new Set(nameKindsFor(entry.type).map(([key]) => key))
    const names = entry.name as (NameValue | undefined)[]
    names.forEach((name, i) => {
      if (!isObj(name)) return
      if (name.kind !== undefined && name.kind !== 'other' && name.kind in NAME_KINDS && !kinds.has(name.kind)) issues.push({ path: `/name/${i}/kind`, message: `${NAME_KINDS[name.kind]!.label} is not a kind of name of this type` })
      if (name.kind === 'other' && !text(name.label)) issues.push({ path: `/name/${i}/label`, message: 'another kind of name needs a label' })
      if (name.kind !== 'other' && name.label !== undefined) issues.push({ path: `/name/${i}/label`, message: 'a label only goes with the kind other' })
    })
    const current = names.flatMap((name, i) => (isObj(name) && !name.kind && isCurrent(text(name.period)) ? [{ name: name as NameValue, i }] : []))
    if (current.length > 1) for (const { name, i } of current) if (!name.sources?.length) issues.push({ path: `/name/${i}`, message: 'two names at the same time: give one a kind or a period, or both a source' })
  }
  for (const [field, spec] of valueFields(entry.type)) {
    if (!Array.isArray(entry[field])) continue
    const values = (entry[field] as unknown[]).flatMap((v, i) => (isObj(v) && text(v.value) ? [{ v: v as unknown as Value, i }] : []))
    for (const { v, i } of values) {
      if (spec.of !== 'choice' && !spec.free) continue
      if (v.value === 'other' && !text(v.label)) issues.push({ path: `/${field}/${i}/label`, message: 'another value needs a label' })
      if (v.value !== 'other' && v.label !== undefined) issues.push({ path: `/${field}/${i}/label`, message: 'a label only goes with the value other' })
    }
    const current = values.filter(({ v }) => isCurrent(v.period))
    if (!spec.many && current.length > 1) {
      for (const { v, i } of current) if (!v.sources?.length) issues.push({ path: `/${field}/${i}`, message: spec.period ? 'two values at the same time: give one a period, or both a source' : 'two values: give both a source' })
    }
    const seen = new Set<string>()
    for (const { v, i } of values) {
      const key = JSON.stringify([v.value, v.label, v.period, v.as && [v.as.kind, v.as.with, v.as.name], v.at && [v.at.x, v.at.y, v.at.w, v.at.h], v.reference, v.uri])
      if (seen.has(key)) issues.push({ path: `/${field}/${i}`, message: 'the same value twice' })
      seen.add(key)
      if (spec.at && v.value === 'unknown' && !v.at) issues.push({ path: `/${field}/${i}/at`, message: 'somebody unknown needs a place in the picture' })
    }
  }
  const told = new Set<string>()
  if (Array.isArray(entry.other)) {
    entry.other.forEach((s: unknown, i) => {
      if (!isObj(s) || !text(s.label) || !text(s.value)) return
      const key = JSON.stringify([s.label, s.value, s.period])
      if (told.has(key)) issues.push({ path: `/other/${i}`, message: 'the same value twice' })
      told.add(key)
    })
  }
  const known = sourcesIn(entry)
  for (const field of sourced(entry)) {
    ;(entry[field] as unknown[]).forEach((item: unknown, i) => {
      if (!isObj(item) || !Array.isArray(item.sources)) return
      item.sources.forEach((key: unknown, j: number) => {
        if (typeof key === 'string' && !Object.hasOwn(known, key)) issues.push({ path: `/${field}/${i}/sources/${j}`, message: `the source "${key}" is not in the list of sources` })
      })
    })
  }
  return issues
}
