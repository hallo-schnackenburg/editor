// What the JSON Schema cannot say: that the paths of the files match their hashes, and that references lead to
// entries that exist and are of an allowed type. The shape is checked first (schema.ts); these checks assume it.

import { MODEL, type EntryType } from './model.generated.js'
import { fileDir } from './paths.js'
import { periodProblem, periodYears } from './period.js'
import { kindSpec, relationProblems, type RelationData } from './relations.js'
import type { Issue } from './types.js'
import { checkValues, isCurrent, leadsTo, valueFields, valueOf, valuesIn, type Value } from './values.js'

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)

/** File and variant paths of an object must belong to their hashes, in the folder of the owner of the object or in the shared one. */
export function checkFiles(entry: unknown): Issue[] {
  if (!isObj(entry) || !Array.isArray(entry.files)) return []
  const issues: Issue[] = []
  entry.files.forEach((f, i) => {
    if (!isObj(f) || typeof f.sha256 !== 'string' || typeof f.path !== 'string') return
    const own = typeof entry.owner === 'string' && /^[0-9a-hjkmnp-tv-z]{26}$/.test(entry.owner) ? fileDir(f.sha256, entry.owner) : undefined
    const dir = own && f.path.startsWith(`${own}/`) ? own : fileDir(f.sha256)
    if (!f.path.startsWith(`${dir}/original.`)) issues.push({ path: `/files/${i}/path`, message: `the path must be ${dir}/original.<ext>${own ? ` or ${own}/original.<ext>` : ''}` })
    const variants = Array.isArray(f.variants) ? f.variants : []
    variants.forEach((v: unknown, j: number) => {
      if (!isObj(v) || typeof v.sha256 !== 'string' || typeof v.path !== 'string') return
      const ok = v.path.startsWith(`${dir}/`) && new RegExp(`\\.${v.sha256.slice(0, 12)}\\.[a-z0-9]+$`).test(v.path)
      if (!ok) issues.push({ path: `/files/${i}/variants/${j}/path`, message: `the path must be in ${dir}/ and end in .${v.sha256.slice(0, 12)}.<ext>` })
    })
  })
  const nums = entry.files.map((f) => (isObj(f) ? f.num : undefined)).filter((n) => n !== undefined)
  if (new Set(nums).size !== nums.length) issues.push({ path: '/files', message: 'the numbers (num) of the files must be unique' })
  return issues
}

type Kinds = Record<string, { label: string; subtypes: Record<string, string>; files: { roles?: readonly string[]; numbered?: boolean; min?: number; max?: number } }>

/**
 * What the kind of an object (its `kind`: image, document, ...) decides: the subtype, the fields that apply, and the files
 * (their roles, their numbers, how many). Without files is fine for now (there is no upload yet): the minimum is not enforced.
 */
export function checkObject(entry: unknown): Issue[] {
  return objectIssues(entry).filter((i) => !i.warning)
}

/**
 * What is merely incomplete in an object (a page without its number, an external storage without the place):
 * to be completed later, so it never refuses a save or fails the check of a repository. Shown as warnings.
 */
export function adviseObject(entry: unknown): Issue[] {
  return objectIssues(entry).filter((i) => i.warning)
}

function objectIssues(entry: unknown): Issue[] {
  if (!isObj(entry) || entry.type !== 'object' || typeof entry.kind !== 'string') return []
  const model = MODEL.types.object
  const kinds = (model as unknown as { kinds: Kinds }).kinds
  const kind = kinds[entry.kind]
  if (!kind) return []
  const issues: Issue[] = []
  if (typeof entry.subtype === 'string' && !(entry.subtype in kind.subtypes)) issues.push({ path: '/subtype', message: `not a subtype of ${kind.label}` })
  for (const [name, spec] of Object.entries(model.fields as Record<string, { applies?: readonly string[] }>)) {
    if (spec.applies && !spec.applies.includes(entry.kind) && entry[name] !== undefined) issues.push({ path: `/${name}`, message: `does not apply to ${kind.label}` })
  }
  const depicted = new Set(valuesIn(entry, 'depicted').map((v) => v.value))
  if (Array.isArray(entry.about)) entry.about.forEach((id, i) => typeof id === 'string' && depicted.has(id) && issues.push({ path: `/about/${i}`, message: 'is in depicted already', warning: true }))
  const files = Array.isArray(entry.files) ? entry.files.filter(isObj) : []
  const external = entry.storage === 'external'
  if (external && !Array.isArray(entry.external)) issues.push({ path: '/external', message: 'storage is external: say where (external)', warning: true })
  if (!external && entry.external !== undefined) issues.push({ path: '/external', message: 'external only goes with storage: external' })
  const rule = kind.files
  files.forEach((f, i) => {
    const roles = external ? ['thumbnail', 'screenshot'] : rule.roles
    if (roles && typeof f.role === 'string' && !roles.includes(f.role)) issues.push({ path: `/files/${i}/role`, message: `a file of ${kind.label}${external ? ' kept elsewhere' : ''} has the role ${roles.join(' or ')}` })
    if (rule.numbered && !external && typeof f.num !== 'number') issues.push({ path: `/files/${i}/num`, message: 'the pages are numbered (num)', warning: true })
  })
  if (rule.max !== undefined && !external && files.length > rule.max) issues.push({ path: '/files', message: rule.max === 0 ? `${kind.label} has no files of its own` : `${kind.label} has at most ${rule.max} file${rule.max === 1 ? '' : 's'}` })
  return issues
}

/** What a reference field accepts: the entry the id leads to, and its type. */
export type Lookup = (id: string) => { type: string; kind?: string } | undefined

/** Every id in a reference field must exist and be of one of the types the field allows. */
export function checkRefs(entry: unknown, lookup: Lookup): Issue[] {
  if (!isObj(entry) || typeof entry.type !== 'string' || !(entry.type in MODEL.types)) return []
  type Spec = { ref?: readonly string[]; kind?: string; free?: true; at?: true; parts?: Record<string, Spec> }
  const fields = MODEL.types[entry.type as EntryType].fields as Record<string, Spec>
  const issues: Issue[] = []
  const walk = (specs: Record<string, Spec>, data: Obj, at: string) => {
    for (const [name, spec] of Object.entries(specs)) {
      const value = data[name]
      if (spec.parts) {
        // A list of objects (relations) or a map of them (sources): every item has the parts; an object (original) is one.
        if (spec.kind === 'relations') (Array.isArray(value) ? value : []).forEach((item, i) => isObj(item) && walk(spec.parts!, item, `${at}/${name}/${i}`))
        else if (spec.kind === 'sources') Object.entries(isObj(value) ? value : {}).forEach(([key, item]) => isObj(item) && walk(spec.parts!, item, `${at}/${name}/${key}`))
        else if (isObj(value)) walk(spec.parts, value, `${at}/${name}`)
        continue
      }
      if (!spec.ref) continue
      // A list of ids or of values (a single value is a list too), or one id (a single reference).
      const values = spec.kind === 'values'
      const ids: unknown[] = Array.isArray(value) ? value.map((v: unknown) => (values && isObj(v) ? v.value : v)) : typeof value === 'string' ? [value] : []
      ids.forEach((id, i) => {
        if (typeof id !== 'string' || !leadsTo(spec, id)) return
        const where = Array.isArray(value) ? `${at}/${name}/${i}${values ? '/value' : ''}` : `${at}/${name}`
        const target = lookup(id)
        if (!target) issues.push({ path: where, message: `"${id}" does not exist` })
        else if (!spec.ref!.includes(target.type)) issues.push({ path: where, message: `"${id}" is a ${target.type}; allowed here: ${spec.ref!.join(', ')}` })
      })
    }
  }
  walk(fields, entry, '')
  // The counterpart of a relation must be of a type the kind takes.
  if (Array.isArray(entry.relations)) {
    entry.relations.forEach((relation, i) => {
      if (!isObj(relation) || typeof relation.with !== 'string') return
      const spec = kindSpec(relation as RelationData)?.with
      const target = lookup(relation.with)
      if (spec && target && fields.relations?.parts?.with?.ref?.includes(target.type) && !spec.ref.includes(target.type)) issues.push({ path: `/relations/${i}/with`, message: `"${relation.with}" is a ${target.type}; allowed here: ${spec.ref.join(', ')}` })
    })
  }
  return issues
}

export interface FieldRef {
  /** `about`, `relations.with` */
  field: string
  id: string
  /** It holds now (a former place does not). */
  current: boolean
  /** The function the person is named in. */
  as?: Value['as']
}

/** The references of an entry with the field they are in: each pair once, in order of appearance. */
export function refFieldsOf(entry: unknown): FieldRef[] {
  if (!isObj(entry) || typeof entry.type !== 'string' || !(entry.type in MODEL.types)) return []
  type Spec = { ref?: readonly string[]; kind?: string; free?: true; at?: true; parts?: Record<string, Spec> }
  const found = new Map<string, FieldRef>()
  const add = (field: string, id: string, current: boolean, as?: Value['as']) => {
    const known = found.get(`${field}\0${id}`)
    if (!known) found.set(`${field}\0${id}`, { field, id, current, ...(as ? { as } : {}) })
    else {
      known.current ||= current
      known.as ??= as
    }
  }
  const walk = (specs: Record<string, Spec>, data: Obj, prefix: string, current = true) => {
    for (const [name, spec] of Object.entries(specs)) {
      const value = data[name]
      const field = prefix ? `${prefix}.${name}` : name
      if (spec.parts) {
        if (spec.kind === 'relations') (Array.isArray(value) ? value : []).forEach((item) => isObj(item) && walk(spec.parts!, item, field, typeof item.period !== 'string' || isCurrent(item.period)))
        else if (spec.kind === 'sources') Object.values(isObj(value) ? value : {}).forEach((item) => isObj(item) && walk(spec.parts!, item, field))
        else if (isObj(value)) walk(spec.parts, value, field)
        continue
      }
      if (!spec.ref) continue
      if (spec.kind === 'values') for (const v of valuesIn(data, name)) !leadsTo(spec, v.value) || add(field, v.value, isCurrent(v.period), v.as)
      else for (const id of Array.isArray(value) ? value : [value]) if (typeof id === 'string') add(field, id, current)
    }
  }
  walk(MODEL.types[entry.type as EntryType].fields as Record<string, Spec>, entry, '')
  return [...found.values()]
}

/** The ids an entry refers to, through the fields that are references (each once, in order of appearance). */
export function refsOf(entry: unknown): string[] {
  return [...new Set(refFieldsOf(entry).map((r) => r.id))]
}

/** The dates and periods of an entry, wherever they are: a day that does not exist, an end before the beginning. */
export function checkDates(entry: unknown): Issue[] {
  if (!isObj(entry)) return []
  const found: [string, unknown][] = []
  for (const [name, spec] of valueFields(entry.type)) if (spec.of === 'edtf' && Array.isArray(entry[name])) entry[name].forEach((item: unknown, i: number) => isObj(item) && found.push([`/${name}/${i}/value`, item.value]))
  for (const name of ['relations', 'name', ...valueFields(entry.type).map(([field]) => field)]) {
    if (Array.isArray(entry[name])) entry[name].forEach((item: unknown, i: number) => isObj(item) && found.push([`/${name}/${i}/period`, item.period]))
  }
  const issues = found.flatMap(([path, value]) => {
    const message = typeof value === 'string' ? periodProblem(value) : undefined
    return message ? [{ path, message }] : []
  })
  const [born, died] = ['born', 'died'].map((field) => valueOf(entry, field)).map((value) => (value ? periodYears(value) : undefined))
  if (born?.from && died?.to && died.to < born.from) issues.push({ path: '/died', message: 'the death is before the birth' })
  return issues
}

/** The relations of an entry: what its kind needs (see relationProblems), a relation of an entry with itself. */
export function checkRelations(entry: unknown): Issue[] {
  if (!isObj(entry) || !Array.isArray(entry.relations)) return []
  const issues: Issue[] = []
  entry.relations.forEach((relation, i) => {
    if (!isObj(relation)) return
    if (typeof entry.type === 'string') for (const { part, message } of relationProblems(entry.type, relation as RelationData)) issues.push({ path: `/relations/${i}/${part}`, message })
    if (typeof relation.with === 'string' && relation.with === entry.id) issues.push({ path: `/relations/${i}/with`, message: 'an entry cannot have a relation with itself' })
  })
  return issues
}

/** Everything that is checked without other entries: the schema's job is done before; this is the rest. */
export const checkConsistency = (entry: unknown): Issue[] => [...checkFiles(entry), ...checkObject(entry), ...checkRelations(entry), ...checkValues(entry), ...checkDates(entry)]
