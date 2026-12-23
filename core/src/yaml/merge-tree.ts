// Brings a branch up to date with the base branch: every entry that both sides changed is merged by field (mergeObject, lists of ids as
// sets), what only one side changed is taken, and what a side deleted is gone. A change of only the layout of a file is no change. Afterwards
// the references to entries that are gone are taken out of the entries that were touched, as when an entry is deleted. What cannot be
// decided (a field both sides changed differently, an entry one side deleted and the other changed) is a conflict, to be answered per field.

import { isMap, parseDocument } from 'yaml'
import { MODEL } from '../model.generated.js'
import { ENTRY_PATH } from '../paths.js'
import { nameOf as called, sourcesIn, withoutSources } from '../values.js'
import { mergeObject } from './merge.js'

export type Texts = Record<string, string | undefined>
export type Choice = 'mine' | 'theirs'

export interface TreeConflict {
  path: string
  /** The key to answer with: `<path>#<field>`; `<path>#` for a whole entry. */
  key: string
  id: string
  name: string
  /** The field, or undefined for a whole entry (one side deleted it, or the entries cannot be read). */
  field?: string
  mine: unknown
  theirs: unknown
}

export interface TreeMerge {
  /** What differs from the branch (mine) afterwards: entries to write and entries to remove. */
  writes: { path: string; text: string }[]
  removals: string[]
  conflicts: TreeConflict[]
  /** The references to deleted entries that were taken out, in how many entries. */
  cleaned: number
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function read(text: string | undefined): Obj | undefined {
  if (text === undefined) return undefined
  const doc = parseDocument(text)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return undefined
  return doc.toJS() as Obj
}

/** Whether two texts say the same (the layout of a file does not matter). */
function alike(a: string | undefined, b: string | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  const x = read(a)
  const y = read(b)
  return !!x && !!y && JSON.stringify(x) === JSON.stringify(y)
}

const nameOf = (data: Obj | undefined, path: string): string => called(data) ?? String(data?.title ?? path)

/** The references to the entries in `gone` taken out of an entry (a list loses the id, a single reference and a relation with it go). */
export function dropRefs(text: string, gone: ReadonlySet<string>): string {
  const doc = parseDocument(text)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return text
  const data = doc.toJS() as Obj
  // The type path has subtypes (`object:image:photo`): the fields are those of the first part.
  const type = typeof data.type === 'string' ? data.type.split(':')[0]! : undefined
  if (type === undefined || !(type in MODEL.types)) return text
  let changed = false
  for (const [field, spec] of Object.entries(MODEL.types[type as keyof typeof MODEL.types].fields) as [string, { ref?: readonly string[]; kind?: string }][]) {
    const value = data[field]
    if (spec.kind === 'relations') {
      if (!Array.isArray(value)) continue
      const next = value.flatMap((r: unknown) => {
        if (!isObj(r)) return [r]
        if (typeof r.with === 'string' && gone.has(r.with)) return []
        return [r]
      })
      if (JSON.stringify(next) !== JSON.stringify(value)) {
        if (next.length > 0) doc.set(field, doc.createNode(next))
        else doc.delete(field)
        changed = true
      }
      continue
    }
    if (!spec.ref) continue
    if (Array.isArray(value)) {
      const next = value.filter((v) => { const id = spec.kind === 'values' && isObj(v) ? v.value : v; return !(typeof id === 'string' && gone.has(id)) })
      if (next.length === value.length) continue
      if (next.length > 0) doc.set(field, doc.createNode(next))
      else doc.delete(field)
      changed = true
    } else if (typeof value === 'string' && gone.has(value)) {
      doc.delete(field)
      changed = true
    }
  }
  // A source that is an entry goes with it, and the values and relations no longer name it.
  const now = doc.toJS() as Obj
  const keys = new Set(Object.entries(sourcesIn(now)).flatMap(([key, source]) => (source.entry && gone.has(source.entry) ? [key] : [])))
  if (keys.size > 0) {
    for (const [field, value] of Object.entries(withoutSources(now, keys))) {
      if (value === undefined) doc.delete(field)
      else doc.set(field, doc.createNode(value))
    }
    changed = true
  }
  return changed ? doc.toString() : text
}

/**
 * `base` is the last commit both branches have in common, `mine` the branch that is brought up to date, `theirs` the base branch; each holds
 * the entries that either side changed (a missing key is an entry that is not there). `answers` decides conflicts by their key.
 */
export function mergeTrees(input: { base: Texts; mine: Texts; theirs: Texts }, answers: Record<string, Choice> = {}): TreeMerge {
  const { base, mine, theirs } = input
  const paths = [...new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])].filter((p) => ENTRY_PATH.test(p)).sort()
  /** What the branch has afterwards: undefined is gone. Only what differs from `mine` is in here. */
  const result = new Map<string, string | undefined>()
  const conflicts: TreeConflict[] = []

  for (const path of paths) {
    const b = base[path]
    const m = mine[path]
    const t = theirs[path]
    if (alike(t, b) || alike(m, t)) continue
    if (alike(m, b)) {
      result.set(path, t)
      continue
    }
    const info = (field: string | undefined, mineValue: unknown, theirsValue: unknown): TreeConflict => {
      const data = read(m) ?? read(t) ?? read(b)
      return { path, key: `${path}#${field ?? ''}`, id: String(data?.id ?? ''), name: nameOf(data, path), ...(field ? { field } : {}), mine: mineValue, theirs: theirsValue }
    }
    const whole = () => {
      const answer = answers[`${path}#`]
      if (answer === undefined) conflicts.push(info(undefined, m === undefined ? '(gelöscht)' : 'geändert', t === undefined ? '(gelöscht)' : 'geändert'))
      else if (answer === 'theirs') result.set(path, t)
    }
    if (b === undefined || m === undefined || t === undefined) {
      whole()
      continue
    }
    const theirsFields = new Set(Object.entries(answers).filter(([key, choice]) => choice === 'theirs' && key.startsWith(`${path}#`)).map(([key]) => key.slice(path.length + 1)))
    const merged = mergeObject(b, m, t, { sets: true, theirsFields })
    if (merged.unreadable) {
      whole()
      continue
    }
    for (const c of merged.conflicts) if (answers[`${path}#${c.field}`] !== 'mine') conflicts.push(info(c.field, c.mine, c.theirs))
    if (merged.text !== m) result.set(path, merged.text)
  }

  // What is gone afterwards: the entries of the base that neither side keeps.
  const finalOf = (path: string): string | undefined => (result.has(path) ? result.get(path) : mine[path])
  const gone = new Set<string>()
  for (const path of paths) {
    if (base[path] === undefined || finalOf(path) !== undefined) continue
    const id = read(base[path])?.id
    if (typeof id === 'string') gone.add(id)
  }
  let cleaned = 0
  if (gone.size > 0) {
    for (const path of paths) {
      const text = finalOf(path)
      if (text === undefined) continue
      const next = dropRefs(text, gone)
      if (next === text) continue
      result.set(path, next)
      cleaned++
    }
  }

  const writes: TreeMerge['writes'] = []
  const removals: string[] = []
  for (const [path, text] of result) {
    if (text === undefined) {
      if (mine[path] !== undefined) removals.push(path)
    } else if (text !== mine[path]) writes.push({ path, text })
  }
  return { writes, removals, conflicts, cleaned }
}
