// The values of an entry that can change or be disputed are lists: `value` with the `period` it holds, the `sources` it is known from (keys of the
// list of sources of the entry) and a `note`; a name also has a `kind`. This is the one place that says which value holds now, so that the
// editor, the checks and the database agree. So far these are the names; folders and accounts have a plain text as their name.

import { MODEL } from './model.generated.js'
import { parsePeriod } from './period.js'
import type { Issue } from './types.js'

type Data = Record<string, unknown>
const isObj = (x: unknown): x is Data => typeof x === 'object' && x !== null && !Array.isArray(x)
const text = (x: unknown): string | undefined => (typeof x === 'string' && x !== '' ? x : undefined)

export interface NameValue {
  value: string
  /** One of the name kinds, or `other` with a `label`; without one it is what the entry is called. */
  kind?: string
  label?: string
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

/** The lists of an entry whose items name sources by key. */
const SOURCED = ['name', 'relations']

/** The keys of sources that the values and relations of an entry name. */
export const sourceKeysOf = (data: Data): string[] => [...new Set(SOURCED.flatMap((field) => (Array.isArray(data[field]) ? data[field] : [])).flatMap((item: unknown) => (isObj(item) && Array.isArray(item.sources) ? item.sources.filter((key): key is string => typeof key === 'string') : [])))]

/** What changes in an entry when these sources go (their keys): the fields with their new values, `undefined` for one that is empty then. */
export function withoutSources(data: Data, gone: ReadonlySet<string>): Record<string, unknown> {
  const changes: Record<string, unknown> = {}
  const left = Object.entries(sourcesIn(data)).filter(([key]) => !gone.has(key))
  if (left.length !== Object.keys(sourcesIn(data)).length) changes.sources = left.length > 0 ? Object.fromEntries(left) : undefined
  for (const field of SOURCED) {
    const list = data[field]
    if (!Array.isArray(list) || !list.some((item) => isObj(item) && Array.isArray(item.sources) && item.sources.some((key) => gone.has(key)))) continue
    changes[field] = list.map((item: unknown) => {
      if (!isObj(item) || !Array.isArray(item.sources)) return item
      const { sources, ...rest } = item as Data & { sources: string[] }
      const keys = sources.filter((key) => !gone.has(key))
      return keys.length > 0 ? { ...rest, sources: keys } : rest
    })
  }
  return changes
}

/** The names and sources of an entry: kinds that go with its type, one name at a time, sources that are there. */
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
  const known = sourcesIn(entry)
  for (const field of SOURCED) {
    const list = entry[field]
    if (!Array.isArray(list)) continue
    list.forEach((item: unknown, i) => {
      if (!isObj(item) || !Array.isArray(item.sources)) return
      item.sources.forEach((key: unknown, j: number) => {
        if (typeof key === 'string' && !Object.hasOwn(known, key)) issues.push({ path: `/${field}/${i}/sources/${j}`, message: `the source "${key}" is not in the list of sources` })
      })
    })
  }
  return issues
}
