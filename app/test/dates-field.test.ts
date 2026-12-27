// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import { validateEntryYaml, type EventDate } from '@editor/core'
import DatesField from '../src/DatesField.svelte'
import { dateOf, emptyRow, rowOf, takesTime } from '../src/dates.js'
import { makeEntry, setValue } from '../src/logic.js'

describe('the rows of the dates', () => {
  it('say what the entry says, there and back', () => {
    const dates: EventDate[] = [
      { start: '2026-07-18' }, { start: '2026-07-18T20:00' }, { start: '2026-07-18T20:00', end: '2026-07-18T23:00' }, { start: '2026-07-17', end: '2026-07-19' },
      { start: '2026-07-17T15:00', end: '2026-07-19T12:00' }, { start: '1728' }, { start: '1888~', note: 'laut Chronik', sources: ['chronik'] }, { start: '1939', end: '1945' }, { start: '195X', cancelled: true },
    ]
    for (const date of dates) expect(dateOf(rowOf(date))).toEqual(date)
  })

  it('have a time only for a day that is known', () => {
    const row = (when: string) => ({ ...emptyRow(), when, startTime: '20:00', endTime: '22:00' })
    expect([row(''), row('4.4.202'), row('2026-04-04'), row('2026-04-04/2026-04-05')].map(takesTime)).toEqual([true, true, true, true])
    expect([row('1888~'), row('2026-04'), row('2026-04-04?'), row('2026-04-04/2026-05')].map(takesTime)).toEqual([false, false, false, false])
    expect(dateOf(row('1888~'))).toEqual({ start: '1888~' })
    expect(dateOf(row('4.4.202'))).toEqual({ start: '4.4.202' })
  })
})

let shown: Record<string, unknown> | undefined
afterEach(() => {
  if (shown) unmount(shown)
  document.body.innerHTML = ''
})

/** The field with what the entry has; what the person does goes to `kept`. */
function field(value: EventDate[]) {
  const kept: EventDate[][] = []
  shown = mount(DatesField, { target: document.body, props: { width: 1000, id: 'f-dates', value, sources: { chronik: { text: 'Chronik' } }, entries: [], make: () => 'neu', onchange: (dates: EventDate[]) => kept.push(dates) } })
  flushSync()
  const type = (selector: string, text: string) => {
    const input = document.querySelector<HTMLInputElement>(selector)!
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  return { kept, type, has: (selector: string) => document.querySelector(selector) !== null }
}

it('takes the day as people write it, and has no time for an inexact one', () => {
  const { kept, type, has } = field([{ start: '2026-07-18T20:00' }])
  type('#f-dates', '17.–19.7.2026')
  expect(kept.at(-1)).toEqual([{ start: '2026-07-17T20:00', end: '2026-07-19' }])
  type('#f-dates', 'um 1888')
  expect(kept.at(-1)).toEqual([{ start: '1888~' }])
  expect(has('.time')).toBe(false)
  type('#f-dates', '4.4.2027')
  expect(kept.at(-1)).toEqual([{ start: '2027-04-04T20:00' }])
})

it('takes a day from the calendar, and the cursor goes to the time', async () => {
  const { kept, type } = field([])
  type('#f-dates', '1.4.2027')
  open()
  day('2027-04-04').click()
  flushSync()
  await new Promise((done) => setTimeout(done))
  expect(kept.at(-1)).toEqual([{ start: '2027-04-04' }])
  expect(document.querySelector<HTMLInputElement>('#f-dates')!.value).toBe('04.04.2027')
  expect(document.activeElement).toBe(document.querySelector('.time input'))
})

const calendar = () => document.querySelector<HTMLElement>('.month')
const day = (iso: string) => document.querySelector<HTMLElement>(`[data-day="${iso}"]`)!
const open = () => { document.querySelector<HTMLElement>('[aria-label="Datum im Kalender wählen"]')!.click(); flushSync() }

it('closes the calendar by Escape, a click beside it, its button, and when the cursor leaves it', () => {
  field([{ start: '2027-01-29' }])
  const outer = vi.fn()
  window.addEventListener('keydown', outer)
  const ways: [string, () => void][] = [
    ['Escape', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))],
    ['a click', () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
    ['its button', () => document.querySelector<HTMLElement>('[aria-label="Datum im Kalender wählen"]')!.click()],
    ['the cursor', () => document.querySelector<HTMLElement>('#f-dates')!.focus()],
  ]
  for (const [name, way] of ways) {
    open()
    expect(calendar(), name).not.toBeNull()
    calendar()!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    flushSync()
    expect(calendar(), `${name}, a click in it`).not.toBeNull()
    way()
    flushSync()
    expect(calendar(), name).toBeNull()
  }
  // The window or form the calendar is in does not hear of the Escape.
  window.removeEventListener('keydown', outer)
  expect(outer).not.toHaveBeenCalled()
})

it('shows the month of the day, in whole weeks from Monday, and goes on by the keys', async () => {
  field([{ start: '2027-01-29' }])
  open()
  const shown = () => [calendar()!.querySelector('.name')!.textContent, document.querySelector<HTMLElement>('[data-day]')!.dataset.day, document.querySelectorAll('[data-day]').length]
  expect(shown()).toEqual(['Januar 2027', '2026-12-28', 42])
  await new Promise((done) => setTimeout(done))
  expect(document.activeElement).toBe(day('2027-01-29'))
  const press = async (key: string) => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await new Promise((done) => setTimeout(done)) }
  await press('ArrowDown')
  expect([shown()[0], document.activeElement]).toEqual(['Februar 2027', day('2027-02-05')])
  await press('ArrowLeft')
  expect(document.activeElement).toBe(day('2027-02-04'))
  // the 31st goes to the last day of a shorter month
  for (let i = 0; i < 4; i++) await press('ArrowLeft')
  await press('PageDown')
  expect(document.activeElement).toBe(day('2027-02-28'))
})

it('writes a year so that it stays a text', () => {
  const entry = makeEntry('x.yaml', 'id: 01kb4z8m3q7xv2n5r6t9c0ev5r\ntype: event\nname:\n  - value: Brand\n')
  const text = setValue(entry, 'dates', 'dates', [{ start: '1728' }])
  expect(validateEntryYaml(text)).toEqual([])
})
