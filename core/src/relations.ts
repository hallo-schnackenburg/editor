// The kinds of relations (relation_kinds in contents.yaml), what a relation needs, and how it reads: at the entry it is written at and at its counterpart.
// A relation has a kind (few general ones), an exact name (a known one of the kind, stored as its key, or a text of its own) and a counterpart.

import { MODEL } from './model.generated.js'
import { valuesIn } from './values.js'

interface Words {
  label: string
  /** The label for a person of a gender; the label itself is the neutral one. */
  forms?: { female?: string; male?: string }
}

/** A known name of a kind of relation. */
export interface NameSpec extends Words {
  /** The name that says the same from the other side (parent and child): one relation, written at either entry, shown at both. */
  inverse?: string
  /** What the relation is called at the counterpart, where it cannot be written. */
  otherSide?: Words
}

export interface KindSpec {
  label: string
  on: readonly string[]
  with: { label: string; ref: readonly string[] }
  /** The kind says enough without a name (a member). */
  nameOptional?: true
  names: Record<string, NameSpec>
}

/** The relation as it is written in an entry. */
export interface RelationData {
  kind?: string
  name?: string
  with?: string
  period?: string
  sources?: string[]
  note?: string
}

export const KINDS = MODEL.relationKinds as unknown as Record<string, KindSpec>

/** A function a person is named in: which of their relations it is (the same kind, counterpart and name). */
export interface FunctionRef {
  kind?: string
  with?: string
  name?: string
}

/** The part of a relation that names it as a function. */
export const functionRefOf = (relation: RelationData): FunctionRef => ({
  ...(relation.kind ? { kind: relation.kind } : {}),
  ...(relation.with ? { with: relation.with } : {}),
  ...(relation.name ? { name: relation.name } : {}),
})

/** The relation of the person a function is: the label as it reads there, and its period (the relation stays when it ends, so the function can say so). */
export function functionText(fn: FunctionRef, person?: { relations?: unknown; gender?: unknown }): { label: string; period?: string } {
  const list = Array.isArray(person?.relations) ? (person!.relations as RelationData[]) : []
  const same = list.find((r) => r && r.kind === fn.kind && r.with === fn.with && r.name === fn.name)
  return { label: relationLabel(same ?? fn, person), ...(same?.period ? { period: same.period } : {}) }
}

/** The spec of the kind of a relation, if it has a known one. */
export const kindSpec = (relation: { kind?: string }): KindSpec | undefined => (relation.kind !== undefined && Object.hasOwn(KINDS, relation.kind) ? KINDS[relation.kind] : undefined)

/** The spec of the name of a relation, if it is a known one. */
export const nameSpec = (relation: { kind?: string; name?: string }): NameSpec | undefined => {
  const names = kindSpec(relation)?.names
  return names && relation.name !== undefined && Object.hasOwn(names, relation.name) ? names[relation.name] : undefined
}

const worded = (words: Words, holder?: { gender?: unknown }): string => (holder?.gender === 'female' || holder?.gender === 'male' ? words.forms?.[holder.gender] : undefined) ?? words.label

/** What people read: the name in the form of the entry that has the relation; without a name the label of the kind. */
export function relationLabel(relation: { kind?: string; name?: string }, holder?: { gender?: unknown }): string {
  const known = nameSpec(relation)
  return known ? worded(known, holder) : relation.name || kindSpec(relation)?.label || relation.kind || ''
}

const plain = (text: string): string => text.trim().toLocaleLowerCase('de').replace(/ von$/, '')

/** What is stored for a name as people write it: the key of a known name (in any of its forms: Bürgermeisterin, Mutter), else the text. */
export function relationName(kind: string | undefined, text: string): string {
  const names = kindSpec({ kind })?.names ?? {}
  if (Object.hasOwn(names, text.trim())) return text.trim()
  return Object.entries(names).find(([, n]) => [n.label, ...Object.values(n.forms ?? {})].some((form) => plain(form) === plain(text)))?.[0] ?? text.trim()
}

/** The names a kind offers, in the form of the entry that gets the relation. */
export const namesFor = (kind: string, holder?: { gender?: unknown }): string[] => Object.values(kindSpec({ kind })?.names ?? {}).map((n) => worded(n, holder))

/** The kinds that can stand at an entry of this type, in the order of the catalog. */
export const kindsFor = (type: string): [string, KindSpec][] => Object.entries(KINDS).filter(([, spec]) => spec.on.includes(type))

/**
 * What is wrong with a relation at an entry of `type`, apart from the references it has (that is for checkRefs): without a kind, with one that
 * does not stand at this type, without a counterpart, without the name the kind needs. The messages are keyed by the part they are about.
 */
export function relationProblems(type: string, relation: RelationData): { part: string; message: string }[] {
  if (!relation.kind) return [{ part: 'kind', message: 'a relation needs a kind' }]
  const spec = kindSpec(relation)
  if (!spec) return [{ part: 'kind', message: `"${relation.kind}" is not a kind of relation` }]
  const out: { part: string; message: string }[] = []
  if (!spec.on.includes(type)) out.push({ part: 'kind', message: `${spec.label} does not stand at a ${MODEL.types[type as keyof typeof MODEL.types]?.label ?? type}` })
  if (!relation.with) out.push({ part: 'with', message: `${spec.label} needs a counterpart (${spec.with.label})` })
  if (!spec.nameOptional && !relation.name) out.push({ part: 'name', message: `${spec.label} needs a name` })
  return out
}

/** What another entry says of this one, as it reads here. */
export interface SeenRelation {
  /** The id of the entry it is written at. */
  from: string
  label: string
  /** The label is the name the other entry has ("Bürgermeister: Koch"), not one of this entry ("Sohn von Anna"). */
  colon?: true
  period?: string
  sources?: string[]
  note?: string
}

type Data = Record<string, unknown>
interface Known {
  id: string
  data: Data | undefined
}
const relationsIn = (data: Data | undefined): RelationData[] => (Array.isArray(data?.relations) ? data.relations.filter((r: unknown): r is RelationData => typeof r === 'object' && r !== null) : [])
const said = (from: { period?: string; sources?: string[]; note?: string }) => ({ ...(from.period ? { period: from.period } : {}), ...(from.sources?.length ? { sources: from.sources } : {}), ...(from.note ? { note: from.note } : {}) })
/** Whether `list` says the same relation from the other side. */
const saysInverse = (list: readonly RelationData[], relation: RelationData, holder: string): boolean => {
  const inverse = nameSpec(relation)?.inverse
  return inverse !== undefined && list.some((r) => r.kind === relation.kind && r.name === inverse && r.with === holder)
}

/** Fields with a place that the place shows too: who lives there, whose seat it is. */
export const SEEN_FIELDS = ['residence', 'seat'] as const

/** The ids an entry shows up at: the counterparts of its relations, where it lives or has its seat. */
export const seenAt = (data: Data | undefined): string[] => [
  ...new Set([...relationsIn(data).flatMap((r) => (typeof r.with === 'string' && r.with ? [r.with] : [])), ...SEEN_FIELDS.flatMap((field) => valuesIn(data, field).flatMap((v) => (v.value === 'other' ? [] : [v.value])))]),
]

/** The names of the relations of an entry that are texts of their own, with their kind (`function:Küster`), each once. */
export const relationNamesIn = (data: Data | undefined): string[] => [...new Set(relationsIn(data).flatMap((r) => (r.kind && r.name && !nameSpec(r) ? [`${r.kind}:${r.name}`] : [])))]

/** What `other` says of the entry `here`, as it reads there. What `here` says itself in the same sense is left out, so that a relation written at both sides shows once. */
export function seenRelations(here: Known, other: Known): SeenRelation[] {
  if (other.id === here.id) return []
  const own = relationsIn(here.data)
  const relations = relationsIn(other.data).flatMap((r): SeenRelation[] => {
    if (r.with !== here.id || saysInverse(own, r, other.id)) return []
    const known = nameSpec(r)
    const words = known?.inverse ? kindSpec(r)!.names[known.inverse] : known?.otherSide
    return [{ from: other.id, ...(words ? { label: worded(words, here.data) } : { label: relationLabel(r, other.data), colon: true as const }), ...said(r) }]
  })
  const resident = here.data?.kind === 'building' ? { label: 'Bewohner:in', forms: { female: 'Bewohnerin', male: 'Bewohner' } } : { label: 'Einwohner:in', forms: { female: 'Einwohnerin', male: 'Einwohner' } }
  const places = SEEN_FIELDS.flatMap((field) =>
    valuesIn(other.data, field).flatMap((v): SeenRelation[] => (v.value !== here.id ? [] : [{ from: other.id, ...(field === 'seat' ? { label: 'Sitz von' } : { label: worded(resident, other.data), colon: true as const }), ...said(v) }])),
  )
  return [...relations, ...places]
}

/** What is only untidy about the relations of an entry: one that is stored at both sides (it shows once, but one of them is superfluous). Reported at the entry with the larger id, so once. */
export function adviseRelations(entry: unknown, find: (id: string) => { data?: Data } | undefined): { path: string; message: string; warning: true }[] {
  if (typeof entry !== 'object' || entry === null) return []
  const { id } = entry as { id?: unknown }
  const own = (entry as Data).relations
  if (typeof id !== 'string' || !Array.isArray(own)) return []
  return own.flatMap((r: RelationData | null, index) => {
    if (typeof r?.with !== 'string' || r.with > id || !saysInverse(relationsIn(find(r.with)?.data), r, id)) return []
    return [{ path: `/relations/${index}`, message: `stored at both sides (${relationLabel(r)}): one of them is enough`, warning: true as const }]
  })
}
