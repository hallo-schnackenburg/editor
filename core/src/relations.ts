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
export const relationLabel = (relation: { kind?: string; role?: string }, holder?: { gender?: unknown }): string => {
  const spec = kindSpec(relation)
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
