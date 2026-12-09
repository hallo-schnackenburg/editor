import { describe, expect, it } from 'vitest'
import { eventChanges, newsOf, plainNews } from '../src/news.js'

const TODAY = '2027-01-01'
const event = (extra: Record<string, unknown>) => ({ type: 'event', name: 'JHV', ...extra })

describe('eventChanges', () => {
  const dates = [{ start: '2027-01-29T18:00' }]

  it('finds a date that moved, also to another time on the same day', () => {
    expect(eventChanges(event({ dates }), event({ dates: [{ start: '2027-01-30T18:00' }] }), TODAY)).toEqual([{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-30T18:00' }])
    expect(eventChanges(event({ dates }), event({ dates: [{ start: '2027-01-29T19:00' }] }), TODAY)).toEqual([{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-29T19:00' }])
  })

  it('finds a cancelled date', () => {
    expect(eventChanges(event({ dates }), event({ dates: [{ start: '2027-01-29T18:00', cancelled: true }] }), TODAY)).toEqual([{ kind: 'cancelled', start: '2027-01-29T18:00' }])
  })

  it('finds an exchanged place, but only for an event that still happens', () => {
    expect(eventChanges(event({ dates, places: ['a'] }), event({ dates, places: ['b'] }), TODAY)).toEqual([{ kind: 'place', from: ['a'], to: ['b'] }])
    expect(eventChanges(event({ dates: [{ start: '2020-01-01' }], places: ['a'] }), event({ dates: [{ start: '2020-01-01' }], places: ['b'] }), TODAY)).toEqual([])
  })

  it('finds a first date of an event that had none to come', () => {
    expect(eventChanges(event({}), event({ dates: [{ start: '2027-03-01' }] }), TODAY)).toEqual([{ kind: 'added', start: '2027-03-01' }])
    expect(eventChanges(event({ dates: [{ start: '2020-01-01' }] }), event({ dates: [{ start: '2020-01-01' }, { start: '2027-03-01' }] }), TODAY)).toEqual([{ kind: 'added', start: '2027-03-01' }])
  })

  it('finds nothing in the past, in other fields, or in other types', () => {
    expect(eventChanges(event({ dates: [{ start: '2020-01-01' }] }), event({ dates: [{ start: '2020-02-01' }] }), TODAY)).toEqual([])
    expect(eventChanges(event({ dates }), event({ dates, name: 'JHV 2', tags: ['x'] }), TODAY)).toEqual([])
    expect(eventChanges(event({ dates }), event({ dates: [...dates, { start: '2027-03-01' }] }), TODAY)).toEqual([])
    expect(eventChanges(event({ dates }), event({ dates: [] }), TODAY)).toEqual([])
    expect(eventChanges({ type: 'place' }, { type: 'place' }, TODAY)).toEqual([])
  })
})

describe('newsOf', () => {
  const place = (id: string) => ({ a: 'Dorfgemeinschaftshaus', b: 'Mehrzweckhalle' })[id] ?? id

  it('writes a cancellation', () => {
    expect(newsOf('JHV Hallo Schnackenburg', [{ kind: 'cancelled', start: '2027-01-29T18:00' }], place)).toEqual({
      title: 'JHV Hallo Schnackenburg wurde abgesagt',
      paragraphs: ['**JHV Hallo Schnackenburg** am ~~Freitag, 29. Januar 2027, 18:00 Uhr~~ entfällt.'],
    })
  })

  it('writes a move to another day, and to another time on the same day', () => {
    expect(newsOf('JHV', [{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-30T18:00' }], place)?.paragraphs).toEqual(['**JHV** findet nicht am ~~Freitag, 29. Januar 2027, 18:00 Uhr~~ statt, sondern am **Samstag, 30. Januar 2027, 18:00 Uhr**.'])
    expect(newsOf('JHV', [{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-29T19:00' }], place)?.paragraphs).toEqual(['**JHV** beginnt am Freitag, 29. Januar 2027 nicht um ~~18:00 Uhr~~, sondern um **19:00 Uhr**.'])
  })

  it('writes a first date', () => {
    expect(newsOf('JHV', [{ kind: 'added', start: '2027-01-29T18:00' }], place)).toEqual({ title: 'JHV hat jetzt einen Termin', paragraphs: ['**JHV** hat jetzt einen Termin: **Freitag, 29. Januar 2027, 18:00 Uhr**.'] })
  })

  it('writes a place, and one item for several changes', () => {
    const changes = [{ kind: 'place' as const, from: ['a'], to: ['b'] }, { kind: 'cancelled' as const, start: '2027-02-05' }]
    const news = newsOf('JHV', changes, place)!
    expect(news.title).toBe('JHV: Änderungen')
    expect(news.paragraphs).toHaveLength(2)
    expect(news.paragraphs[1]).toBe('**JHV** am ~~Freitag, 5. Februar 2027~~ entfällt.')
    expect(newsOf('JHV', [changes[0]], place)).toEqual({ title: 'JHV: neuer Ort', paragraphs: ['Neuer Ort für **JHV**: **Mehrzweckhalle** statt ~~Dorfgemeinschaftshaus~~.'] })
  })

  it('takes the marks out for the question', () => {
    expect(plainNews('**JHV** findet nicht in ~~A~~ statt')).toBe('JHV findet nicht in A statt')
  })

  it('has nothing to say without changes', () => {
    expect(newsOf('JHV', [], place)).toBeUndefined()
  })
})
