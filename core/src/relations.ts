// The kinds of relations (relation_kinds in contents.yaml) and what a relation of a kind needs: where it can stand, what it takes
// as counterpart. A relation that fits no kind has a `role` instead, free text, and takes any counterpart.

import { MODEL } from './model.generated.js'

export interface KindSpec {
  label: string
  /** The label for a person of a gender (`gender` of the entry the relation stands at); the label itself is the neutral one. */
  forms?: { female?: string; male?: string }
  on: readonly string[]
  with?: { label: string; ref: readonly string[]; kinds?: readonly string[] }
  period?: true
  note?: { label: string }
  /** The note is what people read as the name of the relation (an office: the title is the note, the kind only says that it is one). */
  labelFromNote?: true
  /** The kind that says the same from the other side: one relation, stored at either entry, shown at both. */
  inverse?: string
}

/** The relation as it is written in an entry. */
export interface RelationData {
  kind?: string
  role?: string
  with?: string
  period?: string
  sources?: string[]
  note?: string
}

export const KINDS = MODEL.relationKinds as unknown as Record<string, KindSpec>

/** The spec of the kind of a relation, if it has a known one. */
export const kindSpec = (relation: { kind?: string }): KindSpec | undefined => (relation.kind !== undefined ? KINDS[relation.kind] : undefined)

/** What people read: the label of the kind, or the free text. */
export const relationLabel = (relation: { kind?: string; role?: string; note?: string }, holder?: { gender?: unknown }): string => {
  const spec = kindSpec(relation)
  if (spec?.labelFromNote && relation.note) return relation.note
  const form = holder?.gender === 'female' || holder?.gender === 'male' ? spec?.forms?.[holder.gender] : undefined
  return form ?? spec?.label ?? relation.role ?? relation.kind ?? ''
}

/** The kinds that can stand at an entry of this type, in the order of the catalog. */
export const kindsFor = (type: string): [string, KindSpec][] => Object.entries(KINDS).filter(([, spec]) => spec.on.includes(type))

/**
 * What is wrong with a relation at an entry of `type`, apart from the references it has (that is for checkRefs): without a kind or a
 * role, with both, with a kind that does not stand at this type, without the counterpart the kind takes, with one it does not take,
 * without the text the kind needs. The messages are keyed by the part they are about.
 */
export function relationProblems(type: string, relation: RelationData): { part: string; message: string }[] {
  const out: { part: string; message: string }[] = []
  const has = (value: string | undefined) => value !== undefined && value !== ''
  if (has(relation.kind) === has(relation.role)) return [{ part: has(relation.kind) ? 'role' : 'kind', message: has(relation.kind) ? 'a relation has a kind or a role, not both' : 'a relation needs a kind or a role' }]
  const spec = kindSpec(relation)
  if (!has(relation.kind)) return out
  if (!spec) return [{ part: 'kind', message: `"${relation.kind}" is not a kind of relation` }]
  if (!spec.on.includes(type)) out.push({ part: 'kind', message: `${spec.label} does not stand at a ${MODEL.types[type as keyof typeof MODEL.types]?.label ?? type}` })
  if (spec.with && !has(relation.with)) out.push({ part: 'with', message: `${spec.label} needs a counterpart (${spec.with.label})` })
  if (!spec.with && has(relation.with)) out.push({ part: 'with', message: `${spec.label} takes no counterpart` })
  if (spec.note && !has(relation.note)) out.push({ part: 'note', message: `${spec.label} needs ${spec.note.label}` })
  return out
}

/** A relation as another entry has it (the parts that matter for showing it at the counterpart). */
export interface StoredRelation extends RelationData {}

/** A relation stored at another entry, as it reads at the entry it points to: the kind of the other side, with the holder as counterpart. */
export interface DerivedRelation {
  kind: string
  /** The id of the entry that holds the stored relation. */
  with: string
  period?: string
  sources?: string[]
  note?: string
}

/**
 * The relations of the entry `id` that are stored at other entries and have a kind with an inverse: each is read at `id` as the
 * inverse kind, with the holder as counterpart. What the entry has stored itself in the same sense (same inverse kind, same
 * counterpart) is left out, so that a relation written at both sides shows once.
 */
export function derivedRelations(id: string, own: readonly RelationData[], others: Iterable<{ id: string; relations: readonly RelationData[] }>): DerivedRelation[] {
  const out: DerivedRelation[] = []
  for (const other of others) {
    if (other.id === id) continue
    for (const r of other.relations) {
      const inverse = r.kind !== undefined && r.with === id ? KINDS[r.kind]?.inverse : undefined
      if (!inverse || own.some((o) => o.kind === inverse && o.with === other.id)) continue
      out.push({ kind: inverse, with: other.id, ...(r.period ? { period: r.period } : {}), ...(r.sources ? { sources: r.sources } : {}), ...(r.note ? { note: r.note } : {}) })
    }
  }
  return out
}

/** What is only untidy about the relations of an entry: one that is stored at both sides (it shows once, but one of them is superfluous). Reported at the entry with the larger id, so once. */
export function adviseRelations(entry: unknown, find: (id: string) => { data?: Record<string, unknown> } | undefined): { path: string; message: string; warning: true }[] {
  if (typeof entry !== 'object' || entry === null) return []
  const { id, relations } = entry as { id?: unknown; relations?: unknown }
  if (typeof id !== 'string' || !Array.isArray(relations)) return []
  const out: { path: string; message: string; warning: true }[] = []
  relations.forEach((r: RelationData, index) => {
    const inverse = r?.kind !== undefined ? KINDS[r.kind]?.inverse : undefined
    if (!inverse || typeof r.with !== 'string' || r.with > id) return
    const theirs = find(r.with)?.data?.relations
    if (Array.isArray(theirs) && theirs.some((t: RelationData) => t?.kind === inverse && t.with === id)) out.push({ path: `/relations/${index}`, message: `stored at both sides (${KINDS[r.kind!].label} here, ${KINDS[inverse].label} at the other entry): one of them is enough`, warning: true })
  })
  return out
}
