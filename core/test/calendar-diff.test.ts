import { describe, expect, it } from 'vitest'
import { buildCalendar } from '../src/calendar.js'
import { diffCalendar } from '../src/calendar-diff.js'
import { renderCalendarPage } from '../src/calendar-page.js'

const file = (id: string, body: string) => ({ path: `entities/x/${id}.yaml`, text: `id: ${id}\n${body}` })
const markt = (start: string) => file('markt', `type: event\nname: Adventsmarkt\ndates:\n  - start: "${start}"\n`)
const today = '2026-12-08'
const make = (...files: ReturnType<typeof file>[]) => buildCalendar(files, today, '2026-12-08T03:00:00Z')

describe('diffCalendar', () => {
  it('has nothing when the dates are the same', () => {
    expect(diffCalendar(make(markt('2026-12-12T14:00')), make(markt('2026-12-12T14:00')))).toEqual([])
  })

  it('finds a new date and a date that is gone', () => {
    const none = make()
    const one = make(markt('2026-12-12T14:00'))
    expect(diffCalendar(none, one).map((c) => [c.kind, c.event.start])).toEqual([['new', '2026-12-12T14:00']])
    expect(diffCalendar(one, none).map((c) => [c.kind, c.event.start])).toEqual([['removed', '2026-12-12T14:00']])
  })

  it('takes a date that moved as a changed one, with how it was', () => {
    const [change] = diffCalendar(make(markt('2026-12-12T14:00')), make(markt('2026-12-13T14:00')))
    expect(change).toMatchObject({ kind: 'changed', event: { start: '2026-12-13T14:00' }, before: { start: '2026-12-12T14:00' } })
  })

  it('finds a changed name on the same day', () => {
    const renamed = file('markt', 'type: event\nname: Weihnachtsmarkt\ndates:\n  - start: "2026-12-12T14:00"\n')
    const [change] = diffCalendar(make(markt('2026-12-12T14:00')), make(renamed))
    expect(change).toMatchObject({ kind: 'changed', event: { title: 'Weihnachtsmarkt' }, before: { title: 'Adventsmarkt' } })
  })
})

describe('renderCalendarPage', () => {
  it('is a page for phones, not for search engines, with the changes first', () => {
    const head = make(markt('2026-12-13T14:00'))
    const html = renderCalendarPage(head, today, { title: 'Vorschau', changes: diffCalendar(make(markt('2026-12-12T14:00')), head) })
    expect(html).toContain('width=device-width')
    expect(html).toContain('noindex')
    expect(html.indexOf('Änderungen')).toBeLessThan(html.indexOf('Dezember 2026'))
    expect(html).toContain('So., 13. Dezember · 14:00 Uhr')
    expect(html).toContain('vorher: Sa., 12. Dezember · 14:00 Uhr')
  })

  it('escapes the texts', () => {
    const odd = file('x', 'type: event\nname: "<b>A&B</b>"\ndates:\n  - start: "2026-12-12"\n')
    expect(renderCalendarPage(make(odd), today, { title: 't' })).toContain('&lt;b&gt;A&amp;B&lt;/b&gt;')
  })
})
