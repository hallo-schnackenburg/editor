// The hierarchy is the field `parent` of the child: the id of the one entry it lies in. Places lie in places, everything else is filed in
// folders: a folder holds entries of one kind (`of`) and lies in a folder of that kind. A part of an event lies in that event. Only the child writes the relation. Nothing can lie
// in itself, not through others.

import { MODEL } from './model.generated.js'
import type { Issue } from './types.js'
import { valueOf } from './values.js'
import { feastDay, isWhen, scheduleOf } from './recurrence.js'

export type GroupLookup = (id: string) => { type: string; data?: Record<string, unknown> } | undefined

/** The id of the entry this one lies in now (a place can have lain in others before). */
export const parentOf = (entry: { type?: unknown; parent?: unknown }): string | undefined => valueOf(entry as Record<string, unknown>, 'parent')

/** What an entry is filed as: a folder by what it holds, any other entry by its type (a content, an object, a person, ...). */
export const filedAs = (entry: { type?: unknown; of?: unknown }): string | undefined => (entry.type === 'folder' ? (typeof entry.of === 'string' ? entry.of : undefined) : typeof entry.type === 'string' ? entry.type : undefined)

const OF = MODEL.types.folder.fields.of.options as Record<string, string>

/** Whether the entry is one of the entries above `start` (following `parent` upwards). */
function reaches(self: unknown, start: string | undefined, find: GroupLookup): boolean {
  const seen = new Set<string>()
  for (let at = start; at !== undefined; ) {
    if (at === self) return true
    if (seen.has(at)) return false
    seen.add(at)
    at = parentOf(find(at)?.data ?? {})
  }
  return false
}

/**
 * Checks that the `parent` of an entry is a folder that holds what the entry is (a place is checked by checkParent), and that no entry lies in
 * itself. References that lead nowhere are the business of checkRefs.
 */
export function checkParents(entry: unknown, find: GroupLookup): Issue[] {
  if (typeof entry !== 'object' || entry === null) return []
  const own = entry as { id?: unknown; type?: unknown; of?: unknown; parent?: unknown }
  const issues: Issue[] = []
  const parent = parentOf(own)
  // The folder of news (the subtype `news`) holds contents, and only news lie in it.
  const kind = (entry as { kind?: unknown }).kind
  const subtype = (entry as { subtype?: unknown }).subtype
  if (own.type === 'folder' && subtype === 'news' && own.of !== 'content') issues.push({ path: '/subtype', message: 'a folder of news holds contents' })
  if (own.type === 'content' && kind === 'news' && parent === undefined) issues.push({ path: '/parent', message: 'a news item lies in a folder of news' })
  if (parent === undefined) return issues
  if (own.type === 'event' && find(parent)?.type === 'event') {
    // A part of an event: its parent is an event that is no part itself.
    const host = find(parent)!
    if (find(parentOf(host.data ?? {}) ?? '')?.type === 'event') issues.push({ path: '/parent', message: 'a part of an event has no parts of its own' })
    // A programme item on a day the event does not take place on would be in no calendar. An event without days of its own (a schedule in words), or before its rule begins, says nothing.
    const feast = scheduleOf(host.data ?? {})
    if (feast.rule || feast.dates?.some((d) => isWhen(d?.start))) {
      scheduleOf(entry as Record<string, unknown>).dates?.forEach((d, i) => {
        if (d && !d.cancelled && isWhen(d.start) && d.start >= (feast.rule?.start ?? '').slice(0, 10) && !feastDay(feast, d.start)) issues.push({ path: `/dates/${i}/start`, message: 'not a day of the event it lies in', warning: true })
      })
    }
  } else if (own.type !== 'place') {
    const found = find(parent)
    const wanted = filedAs(own)
    if (own.type === 'content' && found?.data && found.type === 'folder' && (found.data.subtype === 'news') !== (kind === 'news')) {
      issues.push({ path: '/parent', message: kind === 'news' ? `"${parent}" is not a folder of news` : `"${parent}" is a folder of news; only news lie in it` })
    }
    if (found && found.type !== 'folder') issues.push({ path: '/parent', message: `"${parent}" is not a folder` })
    else if (found && wanted && found.data?.of !== wanted) issues.push({ path: '/parent', message: `"${parent}" holds ${OF[String(found.data?.of)] ?? 'something else'}, not ${OF[wanted] ?? wanted}` })
  }
  if (reaches(own.id, parent, find)) issues.push({ path: '/parent', message: 'an entry cannot lie in itself or in an entry that lies in it' })
  return issues
}
