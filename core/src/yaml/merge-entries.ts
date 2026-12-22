// Two entries that are the same thing become one: the references to the one that goes lead to the one that stays (replaceRefs), and what only
// the one that goes has is taken over (absorb). Nothing is decided here about which one stays: that is up to the person.

import { isMap, parseDocument } from 'yaml'
import { MODEL } from '../model.generated.js'
import { isCurrent, namesIn, sourceKey, sourcesIn, valueFields } from '../values.js'

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)

/**
 * The references to the entry `from` made to lead to `to`, in the text of another entry (in a list the id is replaced and not listed twice;
 * a value, a relation and a source likewise).
 */
export function replaceRefs(text: string, from: string, to: string): string {
  const doc = parseDocument(text)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return text
  const data = doc.toJS() as Obj
  // The type path has subtypes (`object:image:photo`, `content:news`): the fields are those of the first part.
  const type = typeof data.type === 'string' ? data.type.split(':')[0]! : undefined
  if (type === undefined || !(type in MODEL.types)) return text
  const swap = (id: unknown) => (id === from ? to : id)
  const dedupe = <T>(list: T[]): T[] => list.filter((v, i) => typeof v !== 'string' || list.indexOf(v) === i)
  let changed = false
  const set = (field: string, value: unknown) => {
    doc.set(field, doc.createNode(value))
    changed = true
  }
  for (const [field, spec] of Object.entries(MODEL.types[type as keyof typeof MODEL.types].fields) as [string, { ref?: readonly string[]; kind?: string; parts?: Record<string, { ref?: readonly string[] }> }][]) {
    const value = data[field]
    if (spec.kind === 'values') {
      if (!spec.ref || !Array.isArray(value)) continue
      const next = value.map((v: unknown) => (!isObj(v) ? v : { ...v, value: swap(v.value), ...(isObj(v.as) && v.as.with === from ? { as: { ...v.as, with: to } } : {}) }))
      const known = next.map((v) => JSON.stringify(v))
      if (JSON.stringify(next) !== JSON.stringify(value)) set(field, next.filter((_, i) => known.indexOf(known[i]!) === i))
      continue
    }
    if (spec.kind === 'relations') {
      if (!Array.isArray(value)) continue
      const next = value.map((r: unknown) => {
        if (!isObj(r)) return r
        const copy: Obj = { ...r }
        if (copy.with === from) copy.with = to
        return copy
      })
      if (JSON.stringify(next) !== JSON.stringify(value)) set(field, next)
      continue
    }
    if (spec.kind === 'sources') {
      if (!isObj(value)) continue
      const next = Object.fromEntries(Object.entries(value).map(([key, source]) => [key, isObj(source) && source.entry === from ? { ...source, entry: to } : source]))
      if (JSON.stringify(next) !== JSON.stringify(value)) set(field, next)
      continue
    }
    // A group of fields with references of their own (`original.holder`): the same, one level down.
    const parts = spec.parts
    if (parts && isObj(value)) {
      const copy: Obj = { ...value }
      for (const [name, part] of Object.entries(parts)) {
        const inner = copy[name]
        if (!part.ref) continue
        if (Array.isArray(inner) && inner.includes(from)) copy[name] = dedupe(inner.map(swap))
        else if (inner === from) copy[name] = to
      }
      if (JSON.stringify(copy) !== JSON.stringify(value)) set(field, copy)
      continue
    }
    if (!spec.ref) continue
    if (Array.isArray(value)) {
      if (!value.includes(from)) continue
      set(field, dedupe(value.map(swap)))
    } else if (value === from) set(field, to)
  }
  return changed ? doc.toString() : text
}

/** The entry that goes with the keys of its sources as they are at the one that stays: the same source has its key, another one that has a taken key gets a new one. */
function withOwnKeys(theirs: Obj, mine: Obj): Obj {
  const own = sourcesIn(mine)
  const other = sourcesIn(theirs)
  if (Object.keys(own).length === 0 || Object.keys(other).length === 0) return theirs
  const taken = new Set([...Object.keys(own), ...Object.keys(other)])
  const keys = new Map<string, string>()
  for (const [key, source] of Object.entries(other)) {
    const same = Object.entries(own).find(([, s]) => s.entry === source.entry && s.text === source.text && s.note === source.note)?.[0]
    const next = same ?? (key in own ? sourceKey(key, taken) : key)
    taken.add(next)
    keys.set(key, next)
  }
  const swap = (list: unknown) => (Array.isArray(list) ? list.map((item) => (isObj(item) && Array.isArray(item.sources) ? { ...item, sources: item.sources.map((key: string) => keys.get(key) ?? key) } : item)) : list)
  return { ...Object.fromEntries(Object.entries(theirs).map(([field, value]) => [field, swap(value)])), sources: Object.fromEntries(Object.entries(other).map(([key, source]) => [keys.get(key)!, source])) }
}

/**
 * What the entry that stays gets from the entry that goes: every field it does not have, and the items of lists that the other has more
 * (a list of plain values or objects, each once). A field both have as a single value stays as it is; of values of which one holds at a time only the former ones come along.
 */
export function absorb(keep: string, gone: string): string {
  const doc = parseDocument(keep)
  const other = parseDocument(gone)
  if (doc.errors.length > 0 || other.errors.length > 0 || !isMap(doc.contents) || !isMap(other.contents)) return keep
  const mine = doc.toJS() as Obj
  const theirs = withOwnKeys(other.toJS() as Obj, mine)
  const specs = new Map(valueFields(mine.type))
  let changed = false
  for (const [field, value] of Object.entries(theirs)) {
    if (field === 'id' || field === 'type' || field === 'parent') continue
    const have = mine[field]
    const empty = have === undefined || have === null || have === '' || (Array.isArray(have) && have.length === 0)
    // The dates of an event are its own: they come along only when it has none.
    if (field === 'dates' && !empty) continue
    if (empty) {
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue
      doc.set(field, doc.createNode(value))
      changed = true
    } else if (field === 'sources' && isObj(have) && isObj(value)) {
      const more = Object.entries(value).filter(([key]) => !(key in have))
      if (more.length > 0) {
        doc.set(field, doc.createNode({ ...have, ...Object.fromEntries(more) }))
        changed = true
      }
    } else if (Array.isArray(have) && Array.isArray(value)) {
      const known = new Set(have.map((v) => JSON.stringify(v)))
      const called = field === 'name' ? new Set(namesIn(mine).map((n) => n.value)) : undefined
      const spec = specs.get(field)
      const said = new Set(spec || field === 'other' ? have.map((v) => (isObj(v) ? `${String(v.value)}\0${String(v.label ?? '')}` : '')) : [])
      // Of the names those come along that say what they are (a kind, a period that is over); what the entry that goes was called is not a second name of the one that stays.
      const more = value.filter((v) => !known.has(JSON.stringify(v)) && !(called && isObj(v) && (called.has(String(v.value)) || (!v.kind && isCurrent(v.period as string | undefined)))) && !((spec || field === 'other') && isObj(v) && (said.has(`${String(v.value)}\0${String(v.label ?? '')}`) || (spec && !spec.many && isCurrent(v.period as string | undefined)))))
      if (more.length > 0) {
        doc.set(field, doc.createNode([...have, ...more]))
        changed = true
      }
    }
  }
  return changed ? doc.toString() : keep
}
