// The places form a tree: a locality (Ort: a town, a village, a district; its rank is the subtype) may lie in another locality. It contains streets and squares,
// a square may also lie in a street or another square, those contain buildings; a building may also lie directly in a locality (villages without street names). A body of
// water and a crossing (bridge, ferry) lie in a locality, or have no parent, and hold nothing. Grounds (a cemetery, a harbour, a dyke) lie in a locality, street or square, may lie in other grounds and can hold buildings. Other places (a bathing spot, a lookout; `label` says what) lie in a locality, street or square, or have no parent. `parent` holds the places it lies in, now and earlier.
// Only places that have a `kind` are checked, so that places made before the kinds existed stay valid.

import { parseAddress, streetKey } from './address.js'
import { parentOf } from './groups.js'
import { MODEL } from './model.generated.js'
import type { Issue } from './types.js'
import { nameOf, valuesIn } from './values.js'

/** Which kinds a place of a kind may lie in. An empty list: it has no parent. */
const PARENT_KINDS: Record<string, readonly string[]> = {
  locality: ['locality'],
  street: ['locality'],
  square: ['locality', 'street', 'square'],
  building: ['street', 'square', 'locality', 'grounds'],
  grounds: ['locality', 'street', 'square', 'grounds'],
  water: ['locality'],
  crossing: ['locality'],
  other: ['locality', 'street', 'square'],
}
/** Kinds that must have a parent (others may have none). */
const NEEDS_PARENT = new Set(['street', 'square', 'building'])
const WORDS: Record<string, string> = { locality: 'a locality', street: 'a street', square: 'a square', building: 'a building', grounds: 'grounds', water: 'a body of water', crossing: 'a bridge or ferry', other: 'another place' }

/** `a street, a square or a locality` */
const list = (kinds: readonly string[]): string => kinds.map((k) => WORDS[k]).reduce((all, w, i) => (i === 0 ? w : i === kinds.length - 1 ? `${all} or ${w}` : `${all}, ${w}`), '')

/** Whether a place of this kind may lie in a place of that kind (the kind of a parent). */
export const canLieIn = (kind: string, parentKind: string): boolean => (PARENT_KINDS[kind] ?? []).includes(parentKind)

export type PlaceLookup = (id: string) => { type: string; data?: Record<string, unknown> } | undefined


/** Checks the kind of a place against the kind of its parent. That it does not lie in itself is checked by checkParents, references that lead nowhere by checkRefs. */
export function checkParent(entry: unknown, find: PlaceLookup): Issue[] {
  if (typeof entry !== 'object' || entry === null) return []
  const place = entry as { id?: unknown; type?: unknown; kind?: unknown; parent?: unknown }
  if (place.type !== 'place' || typeof place.kind !== 'string' || !(place.kind in PARENT_KINDS)) return []
  const allowed = PARENT_KINDS[place.kind]
  const word = WORDS[place.kind]
  return valuesIn(entry as Record<string, unknown>, 'parent').flatMap(({ value }, i) => {
    const parent = find(value)
    const parentKind = parent?.type === 'place' ? parent.data?.kind : undefined
    if (typeof parentKind !== 'string' || !(parentKind in PARENT_KINDS) || allowed.includes(parentKind)) return []
    return [{ path: `/parent/${i}/value`, message: `${word} lies in ${list(allowed)}, not in ${WORDS[parentKind]}` }]
  })
}

/**
 * What is merely incomplete or does not fit in a place: no parent yet where one is wanted, or an address that names another street
 * or place than the parent. Warnings only: to be put right later, they refuse nothing.
 */
export function advisePlace(entry: unknown, find: PlaceLookup): Issue[] {
  if (typeof entry !== 'object' || entry === null) return []
  const place = entry as { type?: unknown; kind?: unknown; parent?: unknown; address?: unknown }
  if (place.type !== 'place' || typeof place.kind !== 'string' || !(place.kind in PARENT_KINDS)) return []
  const parentId = parentOf(place)
  if (parentId === undefined) {
    return NEEDS_PARENT.has(place.kind) ? [{ path: '/parent', message: `${WORDS[place.kind]} lies in ${list(PARENT_KINDS[place.kind])}: it has no parent yet`, warning: true }] : []
  }
  const parent = find(parentId)
  const name = parent?.type === 'place' ? nameOf(parent.data) : undefined
  const parsed = place.kind === 'building' && typeof place.address === 'string' ? parseAddress(place.address) : undefined
  if (parsed && typeof name === 'string' && streetKey(parsed.street) !== streetKey(name) && ['street', 'square'].includes(String(parent?.data?.kind))) {
    return [{ path: '/address', message: `the address names ${parsed.street}, but the building lies in ${name}`, warning: true }]
  }
  return []
}

/** The subtypes a kind of place has: the rank of a locality; none for the other kinds. */
export function placeSubtypes(kind: unknown): Record<string, string> {
  const place = MODEL.types.place as unknown as { subtypes: Record<string, string>; subtypeKinds?: Record<string, readonly string[]> }
  const keys = typeof kind === 'string' ? place.subtypeKinds?.[kind] : undefined
  return Object.fromEntries((keys ?? []).map((k) => [k, place.subtypes[k] ?? k]))
}

/** Whether a place of this rank can have the field: a Landkreis has no coordinates and no postal code (`not_for`). */
export function fitsRank(field: string, subtype: unknown): boolean {
  const spec = (MODEL.types.place.fields as unknown as Record<string, { notFor?: readonly string[] }>)[field]
  return !(typeof subtype === 'string' && spec?.notFor?.includes(subtype))
}

/** The subtype of a place goes with a kind that has it, and is one of that kind's; the use goes with a building, the label with another kind, which needs it. */
export function checkSubtype(entry: unknown): Issue[] {
  if (typeof entry !== 'object' || entry === null) return []
  const place = entry as { type?: unknown; kind?: unknown; subtype?: unknown; label?: unknown; use?: unknown }
  if (place.type !== 'place') return []
  const issues: Issue[] = []
  if (place.kind === 'other' && !place.label) issues.push({ path: '/label', message: 'another kind of place needs a label' })
  if (place.kind !== 'other' && place.label !== undefined) issues.push({ path: '/label', message: 'a label only goes with the kind other' })
  if (place.kind !== 'building' && place.use !== undefined) issues.push({ path: '/use', message: 'only a building has a use' })
  for (const field of Object.keys(MODEL.types.place.fields)) {
    if ((entry as Record<string, unknown>)[field] !== undefined && !fitsRank(field, place.subtype)) issues.push({ path: `/${field}`, message: `does not apply to ${MODEL.types.place.subtypes[place.subtype as keyof typeof MODEL.types.place.subtypes]}` })
  }
  if (place.subtype === undefined) return issues
  const own = placeSubtypes(place.kind)
  if (typeof place.subtype === 'string' && place.subtype in own) return issues
  return [...issues, { path: '/subtype', message: Object.keys(own).length > 0 ? 'not a subtype of this kind of place' : 'this kind of place has no subtype' }]
}
