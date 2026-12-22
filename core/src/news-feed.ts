// The news of a data repository, as far as they are published: every content of the kind news whose moment of publication (`published_at`) has come,
// newest first, with the people it names (authors, mentions) and the function a person is named in. CI writes it as news.json for the clients
// (scripts/build-news.ts); a news item with a moment still to come is not in it until that moment.

import { buildCalendar, type CalendarEvent } from './calendar.js'
import { functionText, type FunctionRef } from './relations.js'
import { nameOf } from './values.js'
import { readObject } from './yaml/read.js'
import type { RepoFile } from './repo.js'

type Data = Record<string, unknown>

/** A person or another entry the news item names; `function` is what the person is named as (the label of the relation, in the form of their gender). */
export interface NewsRef {
  id: string
  /** The type of the entry (person, event, …). */
  type?: string
  name: string
  function?: string
}

export interface NewsItem {
  id: string
  title: string
  /** The moment the item appears in the feed: a date and time with the Berlin offset. */
  published_at: string
  /** The text, Markdown. */
  text: string
  authors: NewsRef[]
  /** What the item is about (`about`), other than its authors. */
  mentions: NewsRef[]
  /** The events the item is about, as the calendar has them (the next date of each, or the last one when all are past): times, places with coordinates, organizers, note, programme, links. */
  events?: CalendarEvent[]
}

export interface News {
  version: 1
  /** The moment the list was made: the items are those published until then. */
  generated: string
  items: NewsItem[]
}

const isObj = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined)
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** The published news of the files (contents and entities of a repository) at `now`, newest first. */
export function buildNews(files: RepoFile[], now: Date = new Date()): News {
  const entries = new Map<string, Data>()
  for (const file of files) {
    const data = readObject(file.text)
    const id = data && text(data.id)
    if (data && id) entries.set(id, data)
  }
  const ref = (id: string, as: unknown): NewsRef | undefined => {
    const entry = entries.get(id)
    if (!entry) return undefined
    const fn = isObj(as) && isObj(as[id]) ? (as[id] as FunctionRef) : undefined
    const label = fn ? functionText(fn, entry).label : ''
    return { id, ...(text(entry.type) ? { type: text(entry.type) } : {}), name: nameOf(entry) ?? text(entry.title) ?? id, ...(label ? { function: label } : {}) }
  }
  // The dates of the events (the calendar's span: this year and the next): an item shows the next date of an event it is about.
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now)
  const dates = new Map<string, CalendarEvent[]>()
  for (const event of buildCalendar(files, today, now.toISOString()).events) dates.set(event.id, [...(dates.get(event.id) ?? []), event])
  const nextDate = (id: string): CalendarEvent | undefined => {
    const all = dates.get(id)
    return all ? (all.find((e) => (e.end ?? e.start).slice(0, 10) >= today) ?? all[all.length - 1]) : undefined
  }
  const items: (NewsItem & { at: number })[] = []
  for (const [id, data] of entries) {
    if (data.type !== 'content' || data.kind !== 'news') continue
    const published = text(data.published_at)
    const at = published ? Date.parse(published) : NaN
    if (!published || Number.isNaN(at) || at > now.getTime()) continue
    const authors = ids(data.authors).flatMap((a) => ref(a, data.as) ?? [])
    const byAuthor = new Set(authors.map((a) => a.id))
    const mentions = ids(data.about).filter((a) => !byAuthor.has(a)).flatMap((a) => ref(a, data.as) ?? [])
    const body = isObj(data.text) ? text(data.text.body) : undefined
    const events = ids(data.about).flatMap((a) => nextDate(a) ?? [])
    items.push({ id, title: text(data.title) ?? id, published_at: published, text: (body ?? '').trim(), authors, mentions, ...(events.length ? { events } : {}), at })
  }
  items.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))
  return { version: 1, generated: now.toISOString(), items: items.map(({ at: _at, ...item }) => item) }
}
