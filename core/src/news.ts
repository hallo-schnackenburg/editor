// What a change to an event means for the people who read about it: a date that moved, a date that does not take place, another place. The
// app offers to make a news item for it (a content in the folder "Neuigkeiten") when the person saves the event; the text is made from the
// data, not by the assistant, and is a draft the person can change.

type Data = Record<string, unknown>
type When = { start: string; note?: string; cancelled?: boolean }

export type EventChange = { kind: 'cancelled'; start: string } | { kind: 'moved'; from: string; to: string } | { kind: 'added'; start: string } | { kind: 'place'; from: string[]; to: string[] }

export interface NewsDraft {
  title: string
  /** The text, one paragraph for each change. */
  paragraphs: string[]
}

const isObj = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v)
const datesOf = (data: Data): When[] => (Array.isArray(data.dates) ? data.dates.filter((d): d is When => isObj(d) && typeof d.start === 'string') : [])
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])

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
  if (!hadUpcoming && gone.length === 0) for (const date of added) changes.push({ kind: 'added', start: date.start })

  const placesWas = idsOf(before.places)
  const placesNow = idsOf(after.places)
  const left = placesWas.filter((id) => !placesNow.includes(id))
  const joined = placesNow.filter((id) => !placesWas.includes(id))
  const happens = now.some((d) => upcoming(d.start) && d.cancelled !== true) || isObj(after.rule)
  if (left.length > 0 && joined.length > 0 && happens) changes.push({ kind: 'place', from: left, to: joined })
  return changes
}

const day = (start: string) => new Date(`${start.slice(0, 10)}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const time = (start: string) => (start.length > 10 ? `${start.slice(11, 16)} Uhr` : undefined)
const full = (start: string) => [day(start), time(start)].filter(Boolean).join(', ')

/** The news item for the changes of an event: a title and a paragraph for each change. `place` names a place by its id. */
export function newsOf(name: string, changes: EventChange[], place: (id: string) => string): NewsDraft | undefined {
  if (changes.length === 0) return undefined
  // Markdown: the event in bold, what no longer holds struck through, what holds now in bold. The title says what happened.
  const bold = (text: string) => `**${text}**`
  const gone = (text: string) => `~~${text}~~`
  const paragraphs = changes.map((c) => {
    if (c.kind === 'cancelled') return `${bold(name)} am ${gone(full(c.start))} entfällt.`
    if (c.kind === 'added') return `${bold(name)} hat jetzt einen Termin: ${bold(full(c.start))}.`
    if (c.kind === 'moved') {
      if (c.from.slice(0, 10) === c.to.slice(0, 10) && time(c.from) && time(c.to)) return `${bold(name)} beginnt am ${day(c.from)} nicht um ${gone(time(c.from)!)}, sondern um ${bold(time(c.to)!)}.`
      return `${bold(name)} findet nicht am ${gone(full(c.from))} statt, sondern am ${bold(full(c.to))}.`
    }
    const names = (ids: string[]) => ids.map(place).join(' und ')
    return `Neuer Ort für ${bold(name)}: ${bold(names(c.to))} statt ${gone(names(c.from))}.`
  })
  const kinds = new Set(changes.map((c) => c.kind))
  const only = changes[0].kind
  const title = kinds.size > 1 ? `${name}: Änderungen` : only === 'cancelled' ? `${name} wurde abgesagt` : only === 'moved' ? `${name} wurde verschoben` : only === 'added' ? `${name} hat jetzt einen Termin` : `${name}: neuer Ort`
  return { title, paragraphs }
}

/** A paragraph of a news item without its Markdown marks (for the question that is asked before it is made). */
export const plainNews = (text: string): string => text.replace(/\*\*|~~/g, '')
