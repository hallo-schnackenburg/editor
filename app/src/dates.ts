// The dates of an event as the rows of the form: one text for the day (or the days, or an inexact date), and the times beside it.

import { isDate, isWhen, type EventDate } from '@editor/core'

export interface DateRow {
  /** The day as EDTF (2026-04-04, 1888~), two of them for several days (2026-07-17/2026-07-19), or what was typed and is no date. */
  when: string
  startTime: string
  endTime: string
  note: string
  cancelled: boolean
  sources: string[]
}

export const emptyRow = (): DateRow => ({ when: '', startTime: '', endTime: '', note: '', cancelled: false, sources: [] })

const split = (moment = ''): [string, string] => (isWhen(moment) ? [moment.slice(0, 10), moment.slice(11)] : [moment, ''])
const join = (day: string, time: string) => (time && isWhen(day) ? `${day}T${time}` : day)

export function rowOf(date: EventDate): DateRow {
  const [from, startTime] = split(date.start)
  const [to, endTime] = split(date.end)
  return { when: to && to !== from ? `${from}/${to}` : from, startTime, endTime, note: date.note ?? '', cancelled: date.cancelled === true, sources: date.sources ?? [] }
}

/** The date a row says. The times count only for a day that is known; a time for the end alone is the end of the same day. */
export function dateOf(row: DateRow): EventDate {
  const [from, to] = isDate(row.when) ? row.when.split('/') : [row.when]
  const start = join(from, row.startTime)
  const end = to ? join(to, row.endTime) : row.startTime && row.endTime && isWhen(from) ? join(from, row.endTime) : ''
  const note = row.note.trim()
  return { start, ...(end ? { end } : {}), ...(note ? { note } : {}), ...(row.sources.length > 0 ? { sources: [...row.sources] } : {}), ...(row.cancelled ? { cancelled: true } : {}) }
}

/** Whether a row can have a time: not when its date is an inexact one. While a date is being typed, it can. */
export const takesTime = (row: DateRow): boolean => !isDate(row.when) || row.when.split('/').every(isWhen)
