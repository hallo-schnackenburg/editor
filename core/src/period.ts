// A period of a relation, written as EDTF: one date (1963, 1963-07, 196X, 1963?, 1963~) or an interval: 2005/2012; 2022/.. for "since 2022" (it goes
// on); 1923/ from 1923, with an end that is not known; /1970 for "until". This turns it into text for people and into a number to sort by.

const DATE = /^(\d{4}|\d{3}X|\d{2}XX)(?:-(0[1-9]|1[0-2]|XX)(?:-(0[1-9]|[12]\d|3[01]|XX))?)?([?~%]?)$/
/** The end of an interval that is still going on. */
const ONGOING = '..'
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

interface Moment {
  year: string
  month?: string
  day?: string
  /** `?` uncertain, `~` approximate, `%` both. */
  mark: string
}

function moment(text: string): Moment | undefined {
  const m = DATE.exec(text.trim())
  if (!m) return undefined
  // A day the month does not have (31 April, 29 February of a year that is no leap year); an unknown year may be a leap year.
  if (/^\d+$/.test(m[2] ?? '') && /^\d+$/.test(m[3] ?? '') && Number(m[3]) > new Date(Date.UTC(m[1].includes('X') ? 2000 : Number(m[1]), Number(m[2]), 0)).getUTCDate()) return undefined
  return { year: m[1], month: m[2], day: m[3], mark: m[4] }
}

/** One date as people read it: 1963, Juli 1963, 14.07.1963, 1960er, 20. Jahrhundert; "um" before an approximate one, "?" after an uncertain one. */
function momentText(at: Moment): string {
  let base: string
  if (at.year.endsWith('XX')) base = `${Number(at.year.slice(0, 2)) + 1}. Jahrhundert`
  else if (at.year.endsWith('X')) base = `${at.year.slice(0, 3)}0er`
  else if (at.month && at.month !== 'XX' && at.day && at.day !== 'XX') base = `${at.day}.${at.month}.${at.year}`
  else if (at.month && at.month !== 'XX') base = `${MONTHS[Number(at.month) - 1] ?? at.month} ${at.year}`
  else base = at.year
  return `${at.mark === '~' || at.mark === '%' ? 'um ' : ''}${base}${at.mark === '?' || at.mark === '%' ? '?' : ''}`
}

/** The ends of a period: undefined for one that is not known or still to come (`ongoing`), both for `/`, formerly; undefined altogether when the text is not a period. */
export function parsePeriod(text: string): { from?: Moment; to?: Moment; interval: boolean; ongoing?: true } | undefined {
  const at = text.indexOf('/')
  if (at < 0) {
    const only = moment(text)
    return only ? { from: only, to: only, interval: false } : undefined
  }
  const [a, b] = [text.slice(0, at), text.slice(at + 1)]
  if (a === '' && b === '') return { interval: true }
  const from = a === '' ? undefined : moment(a)
  if (from && b === ONGOING) return { from, interval: true, ongoing: true }
  const to = b === '' ? undefined : moment(b)
  if ((a !== '' && !from) || (b !== '' && !to)) return undefined
  return { from, to, interval: true }
}

/** Whether the text is one date, or an interval with a date at each end: the form of a date of an entry (`edtf`). */
export function isDate(text: string): boolean {
  const period = parsePeriod(text)
  return !!period?.from && !!period.to
}

/** The days a date can mean, as numbers to compare (18880000 to 18889999 for 1888); undefined for what is no single date. */
export function dateSpan(text: string): [number, number] | undefined {
  const at = moment(text)
  if (!at) return undefined
  const n = (part: string | undefined, fill: string) => Number((part ?? 'XX').replaceAll('X', fill))
  const key = (fill: string) => n(at.year, fill) * 10000 + n(at.month, fill) * 100 + n(at.day, fill)
  return [key('0'), key('9')]
}

/** "2005–2012", "seit 2022", "1923–?" (the end is not known), "bis 1970", "früher" (nothing else is known), "1923?", "1950er"; what is no period is shown as it is. */
export function periodText(text: string | undefined): string {
  if (!text) return ''
  const period = parsePeriod(text)
  if (!period) return text
  const { from, to, interval, ongoing } = period
  if (!interval) return momentText(from!)
  if (from && to) return momentText(from) === momentText(to) ? momentText(from) : `${momentText(from)}–${momentText(to)}`
  if (from) return ongoing ? `seit ${momentText(from)}` : `${momentText(from)}–?`
  return to ? `bis ${momentText(to)}` : 'früher'
}

/** The years a period spans: 196X is 1960 to 1969, 1960/1969 the two ends. An end that is not known or still to come is left out. */
export function periodYears(text: string): { from?: number; to?: number } | undefined {
  const period = parsePeriod(text)
  const year = (at: Moment | undefined, fill: string) => (at ? Number(at.year.replace(/X/g, fill)) : undefined)
  return period && { from: year(period.from, '0'), to: year(period.to, '9') }
}

/** A number to sort periods by: the beginning, else the end (an X counts as 0, a missing month or day as the first). Without a period: infinity. */
export function periodStart(text: string | undefined): number {
  const period = text ? parsePeriod(text) : undefined
  const at = period?.from ?? period?.to
  if (!at) return Number.POSITIVE_INFINITY
  const n = (part: string | undefined) => (part && part !== 'XX' ? Number(part.replaceAll('X', '0')) : 0)
  return n(at.year) * 10000 + n(at.month) * 100 + n(at.day)
}

/** Why a period cannot be right, or nothing: a day that does not exist, the end before the beginning. A period that does not fit the form is the schema's business. */
export function periodProblem(text: string): string | undefined {
  const period = parsePeriod(text)
  if (!period) return 'not a date'
  if (!period.from || !period.to || !period.interval) return undefined
  const key = (at: Moment) => periodStart(`${at.year}${at.month ? `-${at.month}` : ''}${at.day ? `-${at.day}` : ''}`)
  return key(period.to) < key(period.from) ? 'the period ends before it begins' : undefined
}

const OPEN = /^(?:heute|jetzt|aktuell|laufend|offen|gegenwart)$/i
const NOT_KNOWN = /^(?:\?|unbekannt)$/i

/** One date as people write it (2022, 1970er, 20. Jahrhundert, Juli 1963, 14.7.1963, um 1923, 1923?) as EDTF; undefined when it is none. */
function readMoment(raw: string): string | undefined {
  let text = raw.trim()
  let mark = ''
  const about = /^(?:ca\.?|circa|um)\s+/i.exec(text)
  if (about) { mark = '~'; text = text.slice(about[0].length).trim() }
  if (text.endsWith('?')) { mark = mark === '~' ? '%' : '?'; text = text.slice(0, -1).trim() }
  let m: RegExpExecArray | null
  let date: string | undefined
  if ((m = /^(\d{3})0er$/i.exec(text))) date = `${m[1]}X`
  else if ((m = /^(\d{1,2})\.\s*Jahrhundert$/i.exec(text))) date = `${String(Number(m[1]) - 1).padStart(2, '0')}XX`
  else if ((m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(text))) date = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  else if ((m = /^(\d{1,2})\.\s*(\d{4})$/.exec(text))) date = `${m[2]}-${m[1].padStart(2, '0')}`
  else if ((m = /^([A-Za-zäöüÄÖÜ]+)\s+(\d{4})$/.exec(text))) {
    const i = MONTHS.findIndex((name) => name.toLowerCase().startsWith(m![1].toLowerCase().replace(/\.$/, '')) && m![1].length >= 3)
    if (i >= 0) date = `${m[2]}-${String(i + 1).padStart(2, '0')}`
  } else if (DATE.test(text)) return text.replace(/[?~%]$/, '') + (mark || /[?~%]$/.exec(text)?.[0] || '')
  return date ? date + mark : undefined
}

/**
 * What a person typed as a period, as EDTF: "2022 bis heute", "seit 2022", "2005–2012", "1923–?", "bis 1970", "1970er", "um 1923?",
 * "Juli 1963", or EDTF itself. Undefined when it is no period.
 */
export function readPeriod(raw: string): string | undefined {
  const text = raw.trim()
  if (!text) return undefined
  if (parsePeriod(text)) return text
  if (/^(?:früher|ehemals)$/i.test(text)) return '/'
  let m: RegExpExecArray | null
  if ((m = /^(?:seit|ab|von)\s+(.+)$/i.exec(text))) { const a = readMoment(m[1]); return a && `${a}/${ONGOING}` }
  // A beginning with a dash or dots after it ("2026-", "2026-...", "2026…") goes on.
  if ((m = /^(.*\d.*?)\s*(?:[-–—]\s*(?:\.{2,}|…)?|\.{2,}|…)$/.exec(text))) { const a = readMoment(m[1]); if (a) return `${a}/${ONGOING}` }
  if ((m = /^(?:bis|until)\s+(.+)$/i.exec(text))) { const b = readMoment(m[1]); return b && `/${b}` }
  // Days of one month or year: "17.–19.7.2026", "31.7.–2.8.2026".
  if ((m = /^(\d{1,2})\.(?:\s*(\d{1,2})\.)?\s*(?:[-–—]|bis)\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(text))) {
    const out = `${readMoment(`${m[1]}.${m[2] ?? m[4]}.${m[5]}`)}/${readMoment(`${m[3]}.${m[4]}.${m[5]}`)}`
    return parsePeriod(out) ? out : undefined
  }
  const parts = text.split(/\s*(?:–|—|\bbis\b)\s*|\s+-\s+|(?<=\d)\s*-\s*(?=\d{4}\b|\d{1,2}\.|heute|jetzt)/i).map((p) => p.trim())
  if (parts.length === 2) {
    const [x, y] = parts
    const a = x && !NOT_KNOWN.test(x) ? readMoment(x) : ''
    // Without a word for the end ("2005–") it goes on.
    const b = NOT_KNOWN.test(y) ? '' : a && (!y || OPEN.test(y)) ? ONGOING : y ? readMoment(y) : ''
    if (a === undefined || b === undefined || (!a && !b)) return undefined
    const out = `${a}/${b}`
    return parsePeriod(out) ? out : undefined
  }
  const one = readMoment(text)
  return one && parsePeriod(one) ? one : undefined
}
