// The same thing made twice: independent submissions each make "Niedersachsen" or "Anna Schmidt", with ids of their own, and nothing in the
// data says that they mean the same. What is told apart is a person, an organization or a place by its name, and a place by the place it lies in.
// Entries that deliberately share a name (two people of one name) are told apart by the name itself ("Hans Müller (sen.)").

import { parentOf } from './groups.js'
import type { Issue } from './types.js'
import { nameOf } from './values.js'

/** The types that are one entry per name (an event or a thing may repeat). A place is of the type `place`, or `place:<kind>` in older entries. */
const UNIQUE_TYPES = new Set(['person', 'organization', 'place'])

type Data = Record<string, unknown>

/** What entries are told apart by: type, name (case, spaces and a trailing dot do not count) and, for a place, the place it lies in. Nothing for the others. */
export function uniqueKey(data: Data): string | undefined {
  const called = nameOf(data)
  if (typeof data.type !== 'string' || called === undefined) return undefined
  const type = data.type.split(':')[0]!
  if (!UNIQUE_TYPES.has(type)) return undefined
  const name = called.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de')
  if (!name) return undefined
  return `${type}\u0000${type === 'place' ? (parentOf(data) ?? '') : ''}\u0000${name}`
}

const plain = (text: string): string =>
  text
    .toLocaleLowerCase('de')
    .replace(/str\.(?=\s|$)/g, 'straße')
    .replace(/[.,;:'"()\-–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Names that are the same after case, punctuation and "Str." are taken away, or one of which holds the other ("Grenzlandmuseum" in "Grenzlandmuseum Schnackenburg"). */
export function similarNames(a: string, b: string): boolean {
  const [x, y] = [plain(a), plain(b)]
  if (!x || !y) return false
  if (x === y) return true
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return short.length >= 4 && long.includes(short)
}

export interface DuplicateGroup<T> {
  members: T[]
  /** True when not all of them share the key (they are the same place by name and address, in different places). */
  byAddress: boolean
}

/**
 * The entries that are the same thing: those with one key (uniqueKey), and places of similar names with one address, wherever they lie. An id used
 * twice is a mistake of its own (see validateRepo) and does not count as two things.
 */
export function duplicateGroups<T extends { path: string; data: Data }>(entries: T[]): DuplicateGroup<T>[] {
  const seen = new Set<unknown>()
  const list = entries.filter((e) => !seen.has(e.data.id) && !!seen.add(e.data.id))
  const root = list.map((_, i) => i)
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)))
  const join = (i: number, j: number) => void (root[find(i)] = find(j))
  const byKey = new Map<string, number>()
  list.forEach((e, i) => {
    const key = uniqueKey(e.data)
    if (!key) return
    if (byKey.has(key)) join(i, byKey.get(key)!)
    else byKey.set(key, i)
  })
  // Places with an address, by the address as it is compared; only those at one address are compared by name.
  const byAddress = new Map<string, number[]>()
  list.forEach((e, i) => {
    if (String(e.data.type).split(':')[0] !== 'place' || nameOf(e.data) === undefined || typeof e.data.address !== 'string') return
    const address = plain(e.data.address)
    if (address) byAddress.set(address, [...(byAddress.get(address) ?? []), i])
  })
  for (const places of byAddress.values()) {
    for (const [n, i] of places.entries()) {
      for (const j of places.slice(n + 1)) if (similarNames(nameOf(list[i]!.data)!, nameOf(list[j]!.data)!)) join(i, j)
    }
  }
  const groups = new Map<number, T[]>()
  list.forEach((e, i) => {
    if (e.data.type === undefined) return
    const r = find(i)
    groups.set(r, [...(groups.get(r) ?? []), e])
  })
  return [...groups.values()]
    .filter((members) => members.length > 1)
    .map((members) => ({ members, byAddress: new Set(members.map((e) => uniqueKey(e.data))).size > 1 }))
}

/** The entries that are the same thing as another one, by path: each one names the others. */
export function checkDuplicates(entries: { path: string; data: Data }[]): Map<string, Issue[]> {
  const found = new Map<string, Issue[]>()
  for (const { members: group, byAddress } of duplicateGroups(entries)) {
    for (const entry of group) {
      const others = group.filter((e) => e !== entry).map((e) => e.path).sort()
      const message = byAddress
        ? `"${nameOf(entry.data)}" is the same place as ${others.join(', ')} (same address): merge the entries`
        : `"${nameOf(entry.data)}" exists more than once (also ${others.join(', ')}): merge the entries, or tell them apart by the name`
      found.set(entry.path, [{ path: '/name', message }])
    }
  }
  return found
}

/** The accounts that have the handle of another one, by path: the address of a page (`/~/<handle>/`) belongs to one account. */
export function checkHandles(entries: { path: string; data: Data }[]): Map<string, Issue[]> {
  const byHandle = new Map<string, { path: string; id: unknown }[]>()
  for (const { path, data } of entries) if (data.type === 'account' && typeof data.handle === 'string' && data.handle) byHandle.set(data.handle, [...(byHandle.get(data.handle) ?? []), { path, id: data.id }])
  const found = new Map<string, Issue[]>()
  for (const [handle, accounts] of byHandle) {
    for (const account of accounts) {
      // An id used twice is a mistake of its own.
      const others = accounts.filter((p) => p.id !== account.id).map((p) => p.path).sort()
      if (others.length > 0) found.set(account.path, [{ path: '/handle', message: `"${handle}" is also the handle of ${others.join(', ')}` }])
    }
  }
  return found
}
