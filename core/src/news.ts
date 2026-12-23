// What a change to an event means for the people who read about it: a date that moved, a date that does not take place, another place. The
// app offers to make a news item for it (a content in the folder "Neuigkeiten") when the person saves the event; the text is made from the
// data, not by the assistant, and is a draft the person can change.

import { isWhen } from './recurrence.js'
import { valuesOf } from './values.js'

type Data = Record<string, unknown>
type When = { start: string; note?: string; cancelled?: boolean }

export type EventChange = { kind: 'cancelled'; start: string } | { kind: 'moved'; from: string; to: string } | { kind: 'added'; start: string; places: string[] } | { kind: 'place'; from: string[]; to: string[] }

export interface NewsDraft {
  title: string
  /** The text, one paragraph for each change. */
  paragraphs: string[]
}

const isObj = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v)
/** The dates with a known day: an inexact one is no news. */
const datesOf = (data: Data): When[] => (Array.isArray(data.dates) ? data.dates.filter((d): d is When => isObj(d) && isWhen(d.start)) : [])

/**
 * What changed for the readers between two versions of an event, from `today` on: a listed date that is cancelled now, a listed date that has
 * another start now (it moved), and a place that was exchanged for another. Anything in the past, a date that is only added or taken out,
 * and everything else (notes, tags, texts) is no news.
 */
export function eventChanges(before: Data, after: Data, today: string): EventChange[] {
  if (before.type !== 'event' || after.type !== 'event') return []
  const upcoming = (start: string) => start.slice(0, 10) >= today
  const was = datesOf(before)
  const now = datesOf(after)
  const changes: EventChange[] = []
  const nowBy = new Map(now.map((d) => [d.start, d]))
  const wasStarts = new Set(was.map((d) => d.start))
  const gone: When[] = []
  for (const date of [...was].sort((a, b) => a.start.localeCompare(b.start))) {
    if (!upcoming(date.start)) continue
    const same = nowBy.get(date.start)
    if (same) {
      if (same.cancelled === true && date.cancelled !== true) changes.push({ kind: 'cancelled', start: date.start })
    } else if (date.cancelled !== true) gone.push(date)
  }
  const added = now.filter((d) => !wasStarts.has(d.start) && d.cancelled !== true && upcoming(d.start)).sort((a, b) => a.start.localeCompare(b.start))
  for (let i = 0; i < Math.min(gone.length, added.length); i++) changes.push({ kind: 'moved', from: gone[i].start, to: added[i].start })
  // An event that had no date to come now has one.
  const hadUpcoming = was.some((d) => upcoming(d.start) && d.cancelled !== true) || isObj(before.rule)
  if (!hadUpcoming && gone.length === 0) for (const date of added) changes.push({ kind: 'added', start: date.start, places: valuesOf(after, 'place') })

  const placesWas = valuesOf(before, 'place')
  const placesNow = valuesOf(after, 'place')
  const left = placesWas.filter((id) => !placesNow.includes(id))
  const joined = placesNow.filter((id) => !placesWas.includes(id))
  const happens = now.some((d) => upcoming(d.start) && d.cancelled !== true) || isObj(after.rule)
  if (left.length > 0 && joined.length > 0 && happens) changes.push({ kind: 'place', from: left, to: joined })
  return changes
}

/** What an event announces as it stands (no change involved): each date to come, or that it does not take place. */
export function eventStanding(event: Data, today: string): EventChange[] {
  if (event.type !== 'event') return []
  const places = valuesOf(event, 'place')
  return datesOf(event)
    .filter((d) => d.start.slice(0, 10) >= today)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((d): EventChange => (d.cancelled === true ? { kind: 'cancelled', start: d.start } : { kind: 'added', start: d.start, places }))
}

const day = (start: string) => new Date(`${start.slice(0, 10)}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const time = (start: string) => (start.length > 10 ? `${start.slice(11, 16)} Uhr` : undefined)
const full = (start: string) => [day(start), time(start)].filter(Boolean).join(', ')

/** The news item for the changes of an event: a title and a paragraph for each change. `place` names a place by its id. */
export function newsOf(name: string, changes: EventChange[], place: (id: string) => string): NewsDraft | undefined {
  if (changes.length === 0) return undefined
  // Markdown: what no longer holds is struck through. The title says what happened.
  const gone = (text: string) => `~~${text}~~`
  const paragraphs = changes.map((c) => {
    if (c.kind === 'cancelled') return `${name} am ${gone(full(c.start))} entfällt.`
    if (c.kind === 'added') {
      const at = time(c.start)
      const where = c.places.length > 0 ? `, ${c.places.map(place).join(' und ')}` : ''
      return `${name} findet statt am ${day(c.start)}${at ? ` um ${at}` : ''}${where}.`
    }
    if (c.kind === 'moved') {
      if (c.from.slice(0, 10) === c.to.slice(0, 10) && time(c.from) && time(c.to)) return `${name} beginnt am ${day(c.from)} nicht um ${gone(time(c.from)!)}, sondern um ${time(c.to)!}.`
      return `${name} findet nicht am ${gone(full(c.from))} statt, sondern am ${full(c.to)}.`
    }
    const names = (ids: string[]) => ids.map(place).join(' und ')
    return `Neuer Ort für ${name}: ${names(c.to)} statt ${gone(names(c.from))}.`
  })
  const kinds = new Set(changes.map((c) => c.kind))
  const only = changes[0].kind
  const title = kinds.size > 1 ? `Terminänderungen: ${name}` : only === 'cancelled' ? `Termin abgesagt: ${name}` : only === 'moved' ? `Termin verschoben: ${name}` : only === 'added' ? `Neuer Termin: ${name}` : `Neuer Ort: ${name}`
  return { title, paragraphs }
}

/** A paragraph of a news item without its Markdown marks (for the question that is asked before it is made). */
export const plainNews = (text: string): string => text.replace(/\*\*|~~/g, '')

const FUNCTION_WORDS = new Set(['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines', 'in', 'im', 'ins', 'an', 'am', 'ans', 'auf', 'aufs', 'aus', 'bei', 'beim', 'zu', 'zum', 'zur', 'von', 'vom', 'vor', 'hinter', 'neben', 'unter', 'über', 'zwischen', 'mit', 'nach', 'für', 'durch'])

/**
 * Whether `result` is `original` with nothing but articles and prepositions put in: every word of the original is there, unchanged and in
 * its order (the Markdown marks are part of the words), and every other word is such a little word.
 */
export function keepsText(original: string, result: string): boolean {
  const words = original.split(/\s+/).filter(Boolean)
  let at = 0
  for (const token of result.split(/\s+/).filter(Boolean)) {
    if (token === words[at]) at++
    else if (!FUNCTION_WORDS.has(token.toLowerCase().replace(/[.,;:!?]+$/, ''))) return false
  }
  return at === words.length
}
