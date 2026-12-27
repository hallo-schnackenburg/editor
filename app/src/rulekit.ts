import { firstAdvent, isWhen, occurrences } from '@editor/core'
import { ruleText } from './ruletext.js'

// The parts of a rule as the form offers them, and the rule made of them. A rule can say more than the form: `kitOf` has nothing for such a one, and it is edited as text.

export interface Kit {
  basis: 'calendar' | 'easter' | 'advent'
  freq: string
  interval: number | null
  weekdays: string[]
  /** Which of the weekdays: 1 to 4, -1 (the last) or every one. */
  nth: string
  month: string
  monthday: number | null
  direction: 'before' | 'after'
  offset: number | null
  ending: 'never' | 'count' | 'until'
  count: number | null
  /** A day (2027-12-31). */
  until: string
}

export const WEEKDAYS = [['MO', 'Mo'], ['TU', 'Di'], ['WE', 'Mi'], ['TH', 'Do'], ['FR', 'Fr'], ['SA', 'Sa'], ['SU', 'So']] as const
const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']

export const emptyKit = (): Kit => ({ basis: 'calendar', freq: 'YEARLY', interval: 1, weekdays: [], nth: '', month: '', monthday: null, direction: 'before', offset: 1, ending: 'never', count: 10, until: '' })

export function compose(kit: Kit): string {
  const parts: string[] = ['FREQ=' + (kit.basis === 'calendar' ? kit.freq : 'YEARLY')]
  if (kit.interval && kit.interval > 1) parts.push(`INTERVAL=${kit.interval}`)
  if (kit.basis === 'calendar') {
    if (kit.month) parts.push(`BYMONTH=${kit.month}`)
    if (kit.monthday) parts.push(`BYMONTHDAY=${kit.monthday}`)
    if (kit.weekdays.length > 0) parts.push(`BYDAY=${WEEKDAYS.filter(([d]) => kit.weekdays.includes(d)).map(([d]) => `${kit.nth}${d}`).join(',')}`)
  } else {
    const days = kit.offset ?? 0
    parts.push(`${kit.basis === 'easter' ? 'BYEASTER' : 'BYADVENT'}=${days === 0 ? 0 : kit.direction === 'before' ? -days : days}`)
  }
  if (kit.ending === 'count' && kit.count && kit.count > 0) parts.push(`COUNT=${kit.count}`)
  if (kit.ending === 'until' && /^\d{4}-\d{2}-\d{2}$/.test(kit.until)) parts.push(`UNTIL=${kit.until.replaceAll('-', '')}`)
  return parts.join(';')
}

/** The parts of a rule; nothing when it says more than they can. */
export function kitOf(rrule: string): Kit | undefined {
  // The third of the Fridays (BYDAY=FR;BYSETPOS=3) is the third Friday, in a month.
  const plain = rrule.trim().toUpperCase().replace(/^RRULE:/, '')
  const nth = /(?:^|;)BYDAY=([A-Z]{2})(?:;|$)/.exec(plain) && !plain.includes('BYMONTHDAY') && (/BYMONTH=\d+(;|$)/.test(plain) || plain.includes('FREQ=MONTHLY')) ? /(?:^|;)BYSETPOS=([1-4]|-1)(?:;|$)/.exec(plain)?.[1] : undefined
  const text = nth ? plain.replace(/;?BYSETPOS=-?\d/, '').replace('BYDAY=', `BYDAY=${nth}`) : plain
  const parts = new Map(text.split(';').filter(Boolean).map((part) => part.split('=', 2) as [string, string]))
  const kit = emptyKit()
  for (const [key, value = ''] of parts) {
    const number = /^-?\d+$/.test(value) ? Number(value) : undefined
    if (key === 'FREQ' && FREQS.includes(value)) kit.freq = value
    else if (key === 'INTERVAL' && number && number > 0) kit.interval = number
    else if (key === 'BYMONTH' && number && number >= 1 && number <= 12) kit.month = String(number)
    else if (key === 'BYMONTHDAY' && number && number >= 1 && number <= 31) kit.monthday = number
    else if (key === 'BYDAY') {
      const days = value.split(',').map((day) => /^([1-4]|-1)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(day))
      if (days.some((day) => !day || day[1] !== days[0]![1])) return undefined
      kit.nth = days[0]![1] ?? ''
      kit.weekdays = days.map((day) => day![2])
    } else if ((key === 'BYEASTER' || key === 'BYADVENT') && number !== undefined) {
      kit.basis = key === 'BYEASTER' ? 'easter' : 'advent'
      kit.direction = number > 0 ? 'after' : 'before'
      kit.offset = Math.abs(number)
    } else if (key === 'COUNT' && number && number > 0) [kit.ending, kit.count] = ['count', number]
    else if (key === 'UNTIL' && /^\d{8}$/.test(value)) [kit.ending, kit.until] = ['until', `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`]
    else return undefined
  }
  // Said twice, or together with what the form has only instead of it.
  const same = (text: string) => text.split(';').filter((part) => part && part !== 'INTERVAL=1').sort().join(';')
  const said = [...parts].map(([key, value]) => (key === 'BYDAY' ? `BYDAY=${WEEKDAYS.filter(([d]) => kit.weekdays.includes(d)).map(([d]) => `${kit.nth}${d}`).join(',')}` : `${key}=${value.replace(/^(-?)0+(?=\d)/, '$1')}`)).join(';')
  return same(said) === same(compose(kit)) ? kit : undefined
}

export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

/** The parts without what does not go with how often it is (no weekdays for a rule by the day). */
export function trim(kit: Kit): Kit {
  const none = { month: '', monthday: null, weekdays: [], nth: '' }
  if (kit.basis !== 'calendar' || kit.freq === 'DAILY') return { ...kit, ...none }
  if (kit.freq === 'WEEKLY') return { ...kit, ...none, weekdays: kit.weekdays }
  const month = kit.freq === 'YEARLY' ? kit.month : ''
  if (kit.freq === 'YEARLY' && !month) return { ...kit, ...none }
  if (kit.monthday) return { ...kit, ...none, month, monthday: kit.monthday }
  return kit.nth && kit.weekdays.length === 1 ? { ...kit, month } : { ...kit, ...none, month }
}

/** The parts the window "Andere Regel" shows; nothing when the rule says more than it can. */
export function windowKit(rrule: string): Kit | undefined {
  const kit = kitOf(rrule)
  return kit && compose(trim(kit)) === compose(kit) ? kit : undefined
}

const partsOf = (day: string) => {
  const [year, month, date] = day.slice(0, 10).split('-').map(Number)
  const weekday = WEEKDAYS[(new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7][0]
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { year, month, date, weekday, nth: Math.ceil(date / 7), last: date + 7 > length }
}

/** What is still open is filled in from the first day, so that the window shows what the rule means. */
export function filled(kit: Kit, day: string): Kit {
  const full = trim(kit)
  if (full.basis !== 'calendar' || full.freq === 'DAILY') return full
  const at = partsOf(day)
  if (full.freq === 'WEEKLY') return full.weekdays.length > 0 ? full : { ...full, weekdays: [at.weekday] }
  if (full.freq === 'YEARLY' && !full.month) full.month = String(at.month)
  return full.monthday || full.nth ? full : { ...full, monthday: at.date }
}

export interface Preset {
  key: string
  rrule: string
  label: string
}

/** The days around Easter that have a name or lie in the week before or after it. */
const AROUND_EASTER = (days: number) => Math.abs(days) <= 7 || [-48, 39, 49, 50].includes(days)
const AROUND_ADVENT = (days: number) => (days >= -14 && days <= 7) || days === 14 || days === 21

/** The rules a first day suggests, each as a sentence: every year on its date, on the third Friday of its month, … */
export function presetsFor(day: string): Preset[] {
  if (!isWhen(day)) return []
  const { year, month, date, weekday, nth, last } = partsOf(day)
  const from = (anchor: string) => Math.round((Date.parse(day.slice(0, 10)) - Date.parse(anchor)) / 86_400_000)
  const easter = from(occurrences({ rule: { rrule: 'FREQ=YEARLY;BYEASTER=0', start: `${year}-01-01` } }, `${year}-01-01`, `${year}-12-31`)[0]!.start)
  const advent = from(firstAdvent(year).toISOString().slice(0, 10))
  const rules: [string, string | false][] = [
    ['date', `FREQ=YEARLY;BYMONTH=${month};BYMONTHDAY=${date}`],
    ['nth', nth < 5 && `FREQ=YEARLY;BYMONTH=${month};BYDAY=${nth}${weekday}`],
    ['last', last && `FREQ=YEARLY;BYMONTH=${month};BYDAY=-1${weekday}`],
    ['easter', AROUND_EASTER(easter) && `FREQ=YEARLY;BYEASTER=${easter}`],
    ['advent', AROUND_ADVENT(advent) && `FREQ=YEARLY;BYADVENT=${advent}`],
    ['month-nth', nth < 5 && `FREQ=MONTHLY;BYDAY=${nth}${weekday}`],
    ['month-last', last && `FREQ=MONTHLY;BYDAY=-1${weekday}`],
    ['week', `FREQ=WEEKLY;BYDAY=${weekday}`],
  ]
  return rules.flatMap(([key, rrule]) => (rrule ? [{ key, rrule, label: ruleText(rrule)! }] : []))
}

/** Which of the suggestions of its first day a rule is. */
export function presetOf(rrule: string, day: string): string | undefined {
  const kit = kitOf(rrule)
  const same = kit && compose(kit)
  return presetsFor(day).find((p) => p.rrule === same)?.key
}

/** The same kind of rule for another first day; where that day has none, the nearest there is. */
export function presetAt(key: string, day: string): Preset | undefined {
  const all = presetsFor(day)
  const other: Record<string, string> = { nth: 'last', last: 'nth', 'month-nth': 'month-last', 'month-last': 'month-nth' }
  return all.find((p) => p.key === key) ?? all.find((p) => p.key === other[key]) ?? all[0]
}

/** Words that are a rule as soon as there is a first day. */
export const wordsKey = (text: string): string | undefined =>
  ({ jährlich: 'date', 'jedes jahr': 'date', monatlich: 'month-nth', 'jeden monat': 'month-nth', wöchentlich: 'week', 'jede woche': 'week' })[text.trim().toLocaleLowerCase('de')]

/** The first day of a rule from a day on (the start of a rule need not be one of its days). */
export function firstOf(rule: { rrule: string; start: string }): string {
  if (!isWhen(rule.start)) return rule.start
  const to = `${Number(rule.start.slice(0, 4)) + 30}-12-31`
  try {
    return occurrences({ rule }, rule.start.slice(0, 10), to)[0]?.start ?? rule.start
  } catch {
    return rule.start
  }
}
