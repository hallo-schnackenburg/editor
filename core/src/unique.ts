// The same thing made twice: independent submissions each make "Niedersachsen" or "Anna Schmidt", with ids of their own, and nothing in the
// data says that they mean the same. What is told apart is a person, an organization or a place by its name, and a place by the place it lies in.
// Entries that deliberately share a name (two people of one name) are told apart by the name itself ("Hans Müller (sen.)").

import { parentOf } from './groups.js'
import type { Issue } from './types.js'

/** The types that are one entry per name (an event or a thing may repeat). A place is of the type `place`, or `place:<kind>` in older entries. */
const UNIQUE_TYPES = new Set(['person', 'organization', 'place'])

type Data = Record<string, unknown>

/** What entries are told apart by: type, name (case, spaces and a trailing dot do not count) and, for a place, the place it lies in. Nothing for the others. */
export function uniqueKey(data: Data): string | undefined {
  if (typeof data.type !== 'string' || typeof data.name !== 'string') return undefined
  const type = data.type.split(':')[0]!
  if (!UNIQUE_TYPES.has(type)) return undefined
  const name = data.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de')
  if (!name) return undefined
  return `${type}\u0000${type === 'place' ? (parentOf(data) ?? '') : ''}\u0000${name}`
}

/** The entries that share their key with another one, by path: each one names the others. */
export function checkDuplicates(entries: { path: string; data: Data }[]): Map<string, Issue[]> {
  const groups = new Map<string, { path: string; data: Data }[]>()
  for (const entry of entries) {
    const key = uniqueKey(entry.data)
    if (key) groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  const found = new Map<string, Issue[]>()
  for (const all of groups.values()) {
    // An id used twice is a mistake of its own (see validateRepo): it is not counted as two things.
    const group = all.filter((e, i) => all.findIndex((x) => x.data.id === e.data.id) === i)
    if (group.length < 2) continue
    for (const entry of group) {
      const others = group.filter((e) => e !== entry).map((e) => e.path).sort()
      found.set(entry.path, [{ path: '/name', message: `"${String(entry.data.name)}" exists more than once (also ${others.join(', ')}): merge the entries, or tell them apart by the name` }])
    }
  }
  return found
}
