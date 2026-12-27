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
  const parts = new Map(rrule.trim().toUpperCase().replace(/^RRULE:/, '').split(';').filter(Boolean).map((part) => part.split('=', 2) as [string, string]))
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
