// The calendar of the events of a data repository for a span of days: every occurrence of every event (its rule and listed dates, a part of
// an event with the dates of that event), the parts of an event under the occurrence of the event they fall into. CI writes it as
// calendar.json for its clients (scripts/build-calendar.ts, consumers.yaml): the calendar site (repository calendar) and the website make the page and the ICS feed from it.

import { occurrences, type EventDate, type Rule, type Schedule, type Within } from './recurrence.js'
import { nameOf } from './values.js'
import { readObject } from './yaml/read.js'
import type { RepoFile } from './repo.js'

type Data = Record<string, unknown>

/** What gives the dates of an event: its own rule and dates, or (a part) those of the event it lies in, with its time in that. */
export function scheduleOf(data: Data, parent?: Data): Schedule {
  const rule = typeof data.rule === 'object' && data.rule !== null ? (data.rule as Rule) : undefined
  const within = typeof data.within === 'object' && data.within !== null ? (data.within as Within) : undefined
  const parentRule = parent && typeof parent.rule === 'object' && parent.rule !== null ? (parent.rule as Rule) : undefined
  return {
    ...(rule ? { rule } : {}),
    ...(Array.isArray(data.dates) ? { dates: data.dates as EventDate[] } : {}),
    ...(within ? { within } : {}),
    ...(parent ? { parent: { ...(parentRule ? { rule: parentRule } : {}), ...(Array.isArray(parent.dates) ? { dates: parent.dates as EventDate[] } : {}) } } : {}),
  }
}

export interface CalendarPart {
  id: string
  title: string
  start: string
  end?: string
}

export interface CalendarEvent {
  id: string
  title: string
  /** A day (2027-07-16) or a day and time (2027-07-16T16:00), as in the entries: local time, Europe/Berlin. */
  start: string
  /** The last day, or the time the event ends. */
  end?: string
  note?: string
  /** The text of the event, as written (Markdown). */
  description?: string
  places: { id: string; name: string; address?: string; location?: { lat: number; lon: number } }[]
  /** Who holds it: the names of the persons and organisations. */
  organizers?: { id: string; name: string }[]
  links?: { label: string; url: string }[]
  /** The programme: the parts of the event that fall on this occurrence, earliest first. */
  parts: CalendarPart[]
}

export interface Calendar {
  version: 1
  generated: string
  timezone: 'Europe/Berlin'
  from: string
  to: string
  events: CalendarEvent[]
}

const day = (when: string) => when.slice(0, 10)
const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

/** The span of the calendar for a day: from the first of January of its year to the end of the year after (the rest of the year and twelve months more). */
export function spanFor(today: string): { from: string; to: string } {
  const year = Number(today.slice(0, 4))
  return { from: `${year}-01-01`, to: `${year + 1}-12-31` }
}

/** The calendar of the events among the files of a repository (the files of `entities/`, as text). */
export function buildCalendar(files: readonly RepoFile[], today: string, generated = new Date().toISOString()): Calendar {
  const { from, to } = spanFor(today)
  const all = new Map<string, Data>()
  for (const file of files) {
    if (!file.path.startsWith('entities/')) continue
    const data = readObject(file.text)
    if (data && typeof data.id === 'string') all.set(data.id, data)
  }
  const events = [...all.values()].filter((d) => d.type === 'event')
  const parentOf = (d: Data) => (typeof d.parent === 'string' ? all.get(d.parent) : undefined)
  const hostOf = (d: Data) => {
    const p = parentOf(d)
    return p?.type === 'event' ? p : undefined
  }
  const title = (d: Data) => String(nameOf(d) ?? d.id)
  const coordinates = (value: unknown) => {
    const { lat, lon } = (value ?? {}) as Data
    return typeof lat === 'number' && typeof lon === 'number' ? { lat, lon } : undefined
  }
  const placesOf = (d: Data) =>
    (Array.isArray(d.places) ? d.places : []).flatMap((id) => {
      const place = typeof id === 'string' ? all.get(id) : undefined
      return place && nameOf(place) !== undefined
        ? [{
            id: String(id),
            name: nameOf(place)!,
            ...(typeof place.address === 'string' && place.address ? { address: place.address } : {}),
            ...(coordinates(place.location) ? { location: coordinates(place.location) } : {}),
          }]
        : []
    })
  const organizersOf = (d: Data) =>
    (Array.isArray(d.organizers) ? d.organizers : []).flatMap((id) => {
      const who = typeof id === 'string' ? all.get(id) : undefined
      const name = nameOf(who)
      return name !== undefined ? [{ id: String(id), name }] : []
    })
  const linksOf = (d: Data) =>
    (Array.isArray(d.links) ? d.links : []).flatMap((link) => {
      const { label, url } = (link ?? {}) as Data
      return typeof label === 'string' && typeof url === 'string' ? [{ label, url }] : []
    })

  // The parts, with their dates (those of the event they lie in, moved to their day).
  const parts = new Map<string, (CalendarPart & { day: string })[]>()
  for (const part of events) {
    const host = hostOf(part)
    if (!host || hostOf(host)) continue
    for (const o of occurrences(scheduleOf(part, host), from, to)) {
      const list = parts.get(String(host.id)) ?? []
      list.push({ id: String(part.id), title: title(part), start: o.start, ...(o.end ? { end: o.end } : {}), day: day(o.start) })
      parts.set(String(host.id), list)
    }
  }

  const out: CalendarEvent[] = []
  for (const event of events) {
    if (hostOf(event)) continue
    for (const o of occurrences(scheduleOf(event), from, to)) {
      const first = day(o.start)
      const last = o.end ? day(o.end) : first
      const inside = (parts.get(String(event.id)) ?? []).filter((p) => p.day >= first && p.day <= last).sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title, 'de'))
      out.push({
        id: String(event.id),
        title: title(event),
        start: o.start,
        ...(o.end ? { end: o.end } : {}),
        ...(o.note ? { note: o.note } : {}),
        ...(typeof event.description === 'string' && event.description ? { description: event.description } : {}),
        places: placesOf(event),
        ...(organizersOf(event).length ? { organizers: organizersOf(event) } : {}),
        ...(linksOf(event).length ? { links: linksOf(event) } : {}),
        parts: inside.map(({ day: _day, ...part }) => part),
      })
    }
  }
  out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title, 'de'))
  return { version: 1, generated, timezone: 'Europe/Berlin', from, to, events: out }
}
