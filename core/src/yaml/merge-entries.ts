// Two entries that are the same thing become one: the references to the one that goes lead to the one that stays (replaceRefs), and what only
// the one that goes has is taken over (absorb). Nothing is decided here about which one stays: that is up to the person.

import { isMap, parseDocument } from 'yaml'
import { MODEL } from '../model.generated.js'

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)

/**
 * The references to the entry `from` made to lead to `to`, in the text of another entry (in a list the id is replaced and not listed twice;
 * a relation, a former place and the sources of a relation likewise; the function a person is named in, `as`, moves to the new id).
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
    if (spec.kind === 'relations' || spec.kind === 'former') {
      if (!Array.isArray(value)) continue
      const next = value.map((r: unknown) => {
        if (!isObj(r)) return r
        const copy: Obj = { ...r }
        if (copy.with === from) copy.with = to
        if (Array.isArray(copy.sources)) copy.sources = dedupe(copy.sources.map(swap))
        return copy
      })
      if (JSON.stringify(next) !== JSON.stringify(value)) set(field, next)
      continue
    }
    // A group of fields with references of their own (`origin.by`, `original.holder`): the same, one level down.
    const parts = spec.kind === 'relations' || spec.kind === 'former' ? undefined : spec.parts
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
  if (isObj(data.as) && from in data.as) {
    const { [from]: moved, ...rest } = data.as
    set('as', to in rest ? rest : { ...rest, [to]: moved })
  }
  return changed ? doc.toString() : text
}

/**
 * What the entry that stays gets from the entry that goes: every field it does not have, and the items of lists that the other has more
 * (a list of plain values or objects, each once). A field both have as a single value stays as it is.
 */
export function absorb(keep: string, gone: string): string {
  const doc = parseDocument(keep)
  const other = parseDocument(gone)
  if (doc.errors.length > 0 || other.errors.length > 0 || !isMap(doc.contents) || !isMap(other.contents)) return keep
  const mine = doc.toJS() as Obj
  const theirs = other.toJS() as Obj
  let changed = false
  for (const [field, value] of Object.entries(theirs)) {
    if (field === 'id' || field === 'type' || field === 'parent' || field === 'dates') continue
    const have = mine[field]
    const empty = have === undefined || have === null || have === '' || (Array.isArray(have) && have.length === 0)
    if (empty) {
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue
      doc.set(field, doc.createNode(value))
      changed = true
    } else if (Array.isArray(have) && Array.isArray(value)) {
      const known = new Set(have.map((v) => JSON.stringify(v)))
      const more = value.filter((v) => !known.has(JSON.stringify(v)))
      if (more.length > 0) {
        doc.set(field, doc.createNode([...have, ...more]))
        changed = true
      }
    }
  }
  return changed ? doc.toString() : keep
}
