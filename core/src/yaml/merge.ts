// Brings together two changed versions of one object that started from the same text (a three-way merge by
// field). What only one side changed is taken; what both changed to the same is kept; a field that both changed
// differently is a conflict (the text keeps "mine", the conflict says what the other side had). The files are
// the exception: both sides' lists are put together, and a file that either side took out stays out. So are the sources, by their key; one that
// is still referred to afterwards is kept.

import { isMap, parseDocument } from 'yaml'
import { transcriptsIn } from '../transcript.js'
import { sourceKeysOf, sourcesIn, valueFields, type Sources } from '../values.js'

export interface Conflict {
  field: string
  mine: unknown
  theirs: unknown
}

export interface Merged {
  text: string
  conflicts: Conflict[]
  /** The fields that were taken from the other side (or put together), for a note to the person. */
  taken: string[]
  /** One of the texts could not be read (half typed): nothing was merged, and the caller must not treat the other side as seen. */
  unreadable?: true
}

type Entry = Record<string, unknown>
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const shaOf = (entry: unknown): string | undefined => (typeof (entry as Entry | null)?.sha256 === 'string' ? ((entry as Entry).sha256 as string) : undefined)
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** A file without its number: that follows from the order. */
const unnumbered = (file: unknown): Entry => Object.fromEntries(Object.entries((file ?? {}) as Entry).filter(([key]) => key !== 'num'))

/**
 * The files of both sides: mine in my order, then theirs that are new; what either side took out is gone; pages are numbered anew. A file that only
 * the other side changed (its transcript) is theirs; `clash`: both changed the same one differently (it is mine then).
 */
function mergeFiles(base: unknown, mine: unknown, theirs: unknown): { files: unknown[]; clash: boolean } {
  const known = (list: unknown[]) => new Set(list.map(shaOf).filter((s): s is string => !!s))
  const was = known(listOf(base))
  const mineNow = known(listOf(mine))
  const theirsNow = known(listOf(theirs))
  const gone = (sha: string) => was.has(sha) && (!mineNow.has(sha) || !theirsNow.has(sha))
  const find = (list: unknown, sha: string) => listOf(list).find((entry) => shaOf(entry) === sha)
  let clash = false
  const result: unknown[] = []
  const seen = new Set<string>()
  for (const entry of [...listOf(mine), ...listOf(theirs)]) {
    const sha = shaOf(entry)
    if (sha) {
      if (seen.has(sha) || gone(sha)) continue
      seen.add(sha)
      const [was, here, there] = [find(base, sha), find(mine, sha), find(theirs, sha)]
      if (was && here && there && !same(unnumbered(there), unnumbered(was))) {
        if (same(unnumbered(here), unnumbered(was))) {
          result.push({ ...(there as Entry), ...('num' in (here as Entry) ? { num: (here as Entry).num } : {}) })
          continue
        }
        if (!same(unnumbered(here), unnumbered(there))) clash = true
      }
    }
    result.push(entry)
  }
  const pages = result.filter((e): e is Entry => typeof (e as Entry | null)?.num === 'number')
  pages.sort((a, b) => Number(a.num) - Number(b.num)).forEach((page, i) => (page.num = i + 1))
  return { files: result, clash }
}

/** The sources of both sides by key: what one side took out is gone, what either added or changed is in; `clash`: a key both changed differently (`first` has it its way). */
function mergeSources(base: Sources, first: Sources, second: Sources): { sources: Sources; clash: boolean } {
  const sources: Sources = {}
  let clash = false
  for (const key of new Set([...Object.keys(first), ...Object.keys(second)])) {
    const [b, x, y] = [base[key], first[key], second[key]]
    const value = same(x, b) ? y : x
    if (!same(x, b) && !same(y, b) && !same(x, y)) clash = true
    if (value) sources[key] = value
  }
  return { sources, clash }
}

/**
 * `base` is what both started from, `mine` what is here now, `theirs` what the other side made of it. A text that
 * cannot be read (half typed) is not merged: it stays as it is.
 */
export interface MergeOptions {
  /** Lists of plain values (ids, tags), and fields where several values hold at a time, are sets: what either side took out is out, what either side added is in. */
  sets?: boolean
  /** Fields that both sides changed differently and the person decided to take from the other side. */
  theirsFields?: ReadonlySet<string>
}

const plain = (value: unknown): value is unknown[] => Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null)

export function mergeObject(base: string, mine: string, theirs: string, options: MergeOptions = {}): Merged {
  const docs = [base, mine, theirs].map((text) => parseDocument(text))
  if (docs.some((d) => d.errors.length > 0 || !isMap(d.contents))) return { text: mine, conflicts: [], taken: [], unreadable: true }
  const [b, m, t] = docs.map((d) => d.toJS() as Record<string, unknown>)
  const doc = docs[1]
  const conflicts: Conflict[] = []
  const taken: string[] = []
  const many = new Set(['other', ...valueFields(m.type).flatMap(([field, spec]) => (spec.many ? [field] : []))])
  const placed = new Set(valueFields(m.type).flatMap(([field, spec]) => (spec.at ? [field] : [])))
  /** What a value is about: the same one written differently by both sides is a question. Faces without an entry are the same only at the same place. */
  const about = (field: string, v: unknown): unknown => (field === 'other' ? JSON.stringify([(v as Entry).label, (v as Entry).period]) : placed.has(field) && ['other', 'unknown'].includes(String((v as Entry).value)) ? JSON.stringify([(v as Entry).label, (v as Entry).at]) : (v as Entry).value)
  /** A list that is merged as a set: plain values, or values of which several hold, unless both sides wrote something else about the same one. */
  const isSet = (field: string): boolean => {
    if ([m[field], t[field]].every(plain) && (b[field] === undefined || plain(b[field]))) return true
    if (!many.has(field) || ![m[field], t[field]].every(Array.isArray)) return false
    const was = new Set(listOf(b[field]).map((v) => JSON.stringify(v)))
    const fresh = (list: unknown) => listOf(list).filter((v) => !was.has(JSON.stringify(v)))
    const mineOf = new Map(fresh(m[field]).map((v) => [about(field, v), JSON.stringify(v)]))
    return fresh(t[field]).every((v) => (mineOf.get(about(field, v)) ?? JSON.stringify(v)) === JSON.stringify(v))
  }

  const set = (field: string, value: unknown) => {
    if (value === undefined || value === null || (Array.isArray(value) && value.length === 0 && field !== 'files')) doc.delete(field)
    else if (doc.has(field)) doc.set(field, doc.createNode(value))
    else {
      // New fields go before the files, as when they are typed in.
      const map = doc.contents as import('yaml').YAMLMap
      const at = map.items.findIndex((pair) => String((pair.key as { value?: unknown }).value) === 'files')
      map.items.splice(at === -1 ? map.items.length : at, 0, doc.createPair(field, value) as (typeof map.items)[number])
    }
  }

  for (const field of new Set([...Object.keys(b), ...Object.keys(m), ...Object.keys(t)])) {
    if (same(m[field], t[field]) || same(t[field], b[field])) continue
    if (field === 'files') {
      const first = options.theirsFields?.has(field) ? [t, m] : [m, t]
      const { files, clash } = mergeFiles(b.files, first[0].files, first[1].files)
      // What a person has to decide is the text, not the technical data of the file around it.
      const texts = (data: Entry) => transcriptsIn(data).map((said) => said.text).join('\n\n')
      if (clash && first[0] === m) conflicts.push({ field, mine: texts(m), theirs: texts(t) })
      if (!same(files, m.files)) {
        set('files', files)
        taken.push(field)
      }
    } else if (same(m[field], b[field])) {
      set(field, t[field])
      taken.push(field)
    } else if (field === 'id') {
      continue
    } else if (field === 'sources') {
      const first = options.theirsFields?.has(field) ? [t, m] : [m, t]
      const { sources, clash } = mergeSources(sourcesIn(b), sourcesIn(first[0]), sourcesIn(first[1]))
      set(field, Object.keys(sources).length > 0 ? sources : undefined)
      if (clash && first[0] === m) conflicts.push({ field, mine: m[field], theirs: t[field] })
      if (!same(sources, m[field])) taken.push(field)
    } else if (options.theirsFields?.has(field)) {
      set(field, t[field])
      taken.push(field)
    } else if (options.sets && isSet(field)) {
      const key = (v: unknown) => JSON.stringify(v)
      const was = new Set(listOf(b[field]).map(key))
      const mineNow = new Set(listOf(m[field]).map(key))
      const theirsNow = new Set(listOf(t[field]).map(key))
      const merged = [...listOf(m[field]).filter((v) => !(was.has(key(v)) && !theirsNow.has(key(v)))), ...listOf(t[field]).filter((v) => !was.has(key(v)) && !mineNow.has(key(v)))]
      if (!same(merged, m[field])) {
        set(field, merged)
        taken.push(field)
      }
    } else conflicts.push({ field, mine: m[field], theirs: t[field] })
  }
  // One side took a source out that the other still (or newly) refers to: it stays.
  if (taken.length > 0) {
    const now = doc.toJS() as Record<string, unknown>
    const have = sourcesIn(now)
    const lost = sourceKeysOf(now).filter((key) => !(key in have)).flatMap((key) => { const source = sourcesIn(m)[key] ?? sourcesIn(t)[key] ?? sourcesIn(b)[key]; return source ? [[key, source] as const] : [] })
    if (lost.length > 0) set('sources', { ...have, ...Object.fromEntries(lost) })
  }
  return { text: taken.length > 0 ? doc.toString() : mine, conflicts, taken }
}
