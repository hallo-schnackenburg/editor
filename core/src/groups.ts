// The hierarchy is the field `parents` of the child: the ids of the groups an entry is in (an object in albums and collections, a content in
// topics, a topic in a topic, a place in a place). Only the child writes the relation. Nothing can be in itself, not through others.

import type { Issue } from './types.js'

export type GroupLookup = (id: string) => { type: string; data?: Record<string, unknown> } | undefined

/** The ids of the groups an entry is in. */
export const parentsOf = (entry: { parents?: unknown }): string[] => (Array.isArray(entry.parents) ? entry.parents.filter((p): p is string => typeof p === 'string') : [])

/** Whether one of the groups above `ids` is `self`. */
function reaches(self: unknown, ids: string[], find: GroupLookup): boolean {
  const seen = new Set<string>()
  for (let todo = [...ids]; todo.length > 0; ) {
    const at = todo.pop()!
    if (at === self) return true
    if (seen.has(at)) continue
    seen.add(at)
    const found = find(at)
    if (found) todo.push(...parentsOf(found.data ?? {}))
  }
  return false
}

/** Checks that the `parents` of an object are groups and that no entry lies in itself. References that lead nowhere are the business of checkRefs, the types they may lead to that of the field. */
export function checkParents(entry: unknown, find: GroupLookup): Issue[] {
  if (typeof entry !== 'object' || entry === null) return []
  const own = entry as { id?: unknown; type?: unknown; parents?: unknown }
  const issues: Issue[] = []
  if (own.type === 'object') {
    parentsOf(own).forEach((id, i) => {
      const found = find(id)
      if (found?.type === 'object' && found.data?.kind !== 'group') issues.push({ path: `/parents/${i}`, message: `"${id}" is not a group` })
    })
  }
  if (reaches(own.id, parentsOf(own), find)) issues.push({ path: '/parents', message: 'an entry cannot be in itself or in an entry that is in it' })
  return issues
}
