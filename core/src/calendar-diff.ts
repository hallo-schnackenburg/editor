// What a change of the entries does to the calendar: the dates that are new, that changed (their time, place, name or programme) and
// that are gone, from the calendar of the base branch and of the changed one. The preview of a pull request shows them first.

import type { Calendar, CalendarEvent } from './calendar.js'

export interface CalendarChange {
  kind: 'new' | 'changed' | 'removed'
  event: CalendarEvent
  /** The date as it was (a changed one). */
  before?: CalendarEvent
}

const sameDate = (a: CalendarEvent, b: CalendarEvent) => JSON.stringify(a) === JSON.stringify(b)

/** The changes from `base` to `head`, in the order of the calendar. Dates of one event that moved (as many gone as new) are changed ones. */
export function diffCalendar(base: Calendar | undefined, head: Calendar): CalendarChange[] {
  const ids = new Set([...(base?.events ?? []), ...head.events].map((e) => e.id))
  const changes: CalendarChange[] = []
  for (const id of ids) {
    const was = new Map((base?.events ?? []).filter((e) => e.id === id).map((e) => [e.start, e]))
    const now = new Map(head.events.filter((e) => e.id === id).map((e) => [e.start, e]))
    for (const [start, event] of now) {
      const before = was.get(start)
      if (before && !sameDate(before, event)) changes.push({ kind: 'changed', event, before })
    }
    const gone = [...was.values()].filter((e) => !now.has(e.start))
    const added = [...now.values()].filter((e) => !was.has(e.start))
    if (gone.length === added.length) gone.forEach((before, i) => changes.push({ kind: 'changed', event: added[i]!, before }))
    else {
      for (const event of gone) changes.push({ kind: 'removed', event })
      for (const event of added) changes.push({ kind: 'new', event })
    }
  }
  return changes.sort((a, b) => a.event.start.localeCompare(b.event.start) || a.event.title.localeCompare(b.event.title, 'de'))
}
