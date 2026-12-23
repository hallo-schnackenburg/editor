import { describe, expect, it } from 'vitest'
import { buildCalendar, spanFor } from '../src/calendar.js'

const file = (id: string, body: string) => ({ path: `entities/x/${id}.yaml`, text: `id: ${id}\n${body}` })
const fest = file('fest', 'type: event\nname:\n  - value: Schützenfest\nrecurring: true\nplace:\n  - value: platz\nrule:\n  rrule: FREQ=YEARLY;BYMONTH=7;BYDAY=3FR\n  start: "2020-01-01"\n  days: 3\n')
const antreten = file('antreten', 'type: event\nname:\n  - value: Antreten\nparent: fest\ndates:\n  - start: "2027-07-16T16:00"\n')
const tanz = file('tanz', 'type: event\nname:\n  - value: Tanz\nparent: fest\ndates:\n  - start: "2026-07-18T19:00"\n  - start: "2027-07-17T20:00"\n    end: "2027-07-17T23:30"\n')
const platz = file('platz', 'type: place\nname:\n  - value: Schützenplatz\nkind: square\naddress: Marktplatz 1\nlocation:\n  lat: 53.01\n  lon: 11.05\n')
const kranz = file('kranz', 'type: event\nname:\n  - value: Kranzniederlegung\ndates:\n  - start: "2027-11-14T11:00"\n  - start: "2020-11-15T11:00"\n')

describe('spanFor', () => {
  it('runs from the first of January to the end of the next year', () => {
    expect(spanFor('2026-12-08')).toEqual({ from: '2026-01-01', to: '2027-12-31' })
    expect(spanFor('2024-02-29')).toEqual({ from: '2024-01-01', to: '2025-12-31' })
  })
})

describe('buildCalendar', () => {
  const calendar = buildCalendar([fest, antreten, tanz, platz, kranz], '2026-12-08', '2026-12-08T03:00:00Z')

  it('has the dates of the rule in the span, a feast as one date with its days', () => {
    const feasts = calendar.events.filter((e) => e.id === 'fest')
    expect(feasts.map((e) => [e.start, e.end])).toEqual([['2026-07-17', '2026-07-19'], ['2027-07-16', '2027-07-18']])
    expect(feasts[0].places).toEqual([{ id: 'platz', name: 'Schützenplatz', address: 'Marktplatz 1', location: { lat: 53.01, lon: 11.05 } }])
  })

  it('puts the parts under the occurrence they fall into, with the date of their day', () => {
    const feast = calendar.events.find((e) => e.id === 'fest' && e.start === '2027-07-16')!
    expect(feast.parts).toEqual([
      { id: 'antreten', title: 'Antreten', start: '2027-07-16T16:00' },
      { id: 'tanz', title: 'Tanz', start: '2027-07-17T20:00', end: '2027-07-17T23:30' },
    ])
  })

  it('keeps the programme of each year apart', () => {
    const feast = calendar.events.find((e) => e.id === 'fest' && e.start === '2026-07-17')!
    expect(feast.parts).toEqual([{ id: 'tanz', title: 'Tanz', start: '2026-07-18T19:00' }])
  })

  it('has the dates of a yearly rule for the rest of the year and the year after', () => {
    const silvester = file('silvester', 'type: event\nname:\n  - value: Silvesterfeier\nrecurring: true\nrule:\n  rrule: FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=31\n  start: "2025-12-31T19:00"\n')
    const dates = buildCalendar([silvester], '2026-12-08', '2026-12-08T03:00:00Z').events.map((e) => e.start)
    expect(dates).toEqual(['2026-12-31T19:00', '2027-12-31T19:00'])
  })

  it('lists no part by itself, and only listed dates inside the span', () => {
    expect(calendar.events.some((e) => e.id === 'antreten')).toBe(false)
    expect(calendar.events.filter((e) => e.id === 'kranz').map((e) => e.start)).toEqual(['2027-11-14T11:00'])
  })

  it('has the description, the organizers and the links of an event, when it has them', () => {
    const verein = file('verein', 'type: organization\nname:\n  - value: Schützengilde\n')
    const fest2 = file('fest2', 'type: event\nname:\n  - value: Frühschoppen\norganizer:\n  - value: verein\ndescription: Mit Musik.\nlinks:\n  - label: Programm\n    url: https://example.org/p\ndates:\n  - start: "2027-05-01"\n')
    const [event] = buildCalendar([verein, fest2], '2026-12-08', '2026-12-08T03:00:00Z').events
    expect(event).toMatchObject({ description: 'Mit Musik.', organizers: [{ id: 'verein', name: 'Schützengilde' }], links: [{ label: 'Programm', url: 'https://example.org/p' }] })
    expect('description' in calendar.events[0]).toBe(false)
    expect('links' in calendar.events[0]).toBe(false)
  })

  it('is sorted by the start', () => {
    const starts = calendar.events.map((e) => e.start)
    expect(starts).toEqual([...starts].sort())
  })
})
