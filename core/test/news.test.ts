import { describe, expect, it } from 'vitest'
import { eventChanges, eventStanding, keepsText, newsOf, plainNews } from '../src/news.js'

const TODAY = '2027-01-01'
const event = (extra: Record<string, unknown>) => ({ type: 'event', name: 'JHV', ...extra })

describe('eventChanges', () => {
  const dates = [{ start: '2027-01-29T18:00' }]

  it('finds a date that moved, also to another time on the same day', () => {
    expect(eventChanges(event({ dates }), event({ dates: [{ start: '2027-01-30T18:00' }] }), TODAY)).toEqual([{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-30T18:00' }])
    expect(eventChanges(event({ dates }), event({ dates: [{ start: '2027-01-29T19:00' }] }), TODAY)).toEqual([{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-29T19:00' }])
  })

  it('finds no news in an inexact date, and a new date when its day is known', () => {
    expect(eventChanges(event({}), event({ dates: [{ start: '2027-07' }] }), TODAY)).toEqual([])
    expect(eventChanges(event({ dates: [{ start: '2027-07' }] }), event({ dates: [{ start: '2027-07-17' }] }), TODAY)).toEqual([{ kind: 'added', start: '2027-07-17', places: [] }])
    expect(eventChanges(event({ dates }), event({ dates: [{ start: '2027-07' }] }), TODAY)).toEqual([])
  })

  it('finds a cancelled date', () => {
    expect(eventChanges(event({ dates }), event({ dates: [{ start: '2027-01-29T18:00', cancelled: true }] }), TODAY)).toEqual([{ kind: 'cancelled', start: '2027-01-29T18:00' }])
  })

  it('finds an exchanged place, but only for an event that still happens', () => {
    expect(eventChanges(event({ dates, place: [{ value: 'a' }] }), event({ dates, place: [{ value: 'b' }] }), TODAY)).toEqual([{ kind: 'place', from: ['a'], to: ['b'] }])
    expect(eventChanges(event({ dates: [{ start: '2020-01-01' }], place: [{ value: 'a' }] }), event({ dates: [{ start: '2020-01-01' }], place: [{ value: 'b' }] }), TODAY)).toEqual([])
  })

  it('finds a first date of an event that had none to come', () => {
    expect(eventChanges(event({}), event({ dates: [{ start: '2027-03-01' }] }), TODAY)).toEqual([{ kind: 'added', start: '2027-03-01', places: [] }])
    expect(eventChanges(event({ dates: [{ start: '2020-01-01' }] }), event({ dates: [{ start: '2020-01-01' }, { start: '2027-03-01' }] }), TODAY)).toEqual([{ kind: 'added', start: '2027-03-01', places: [] }])
    expect(eventChanges(event({}), event({ dates: [{ start: '2027-03-01' }], place: [{ value: 'a' }] }), TODAY)).toEqual([{ kind: 'added', start: '2027-03-01', places: ['a'] }])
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
      title: 'Termin abgesagt: JHV Hallo Schnackenburg',
      paragraphs: ['JHV Hallo Schnackenburg am ~~Freitag, 29. Januar 2027, 18:00 Uhr~~ entfällt.'],
    })
  })

  it('writes a move to another day, and to another time on the same day', () => {
    expect(newsOf('JHV', [{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-30T18:00' }], place)?.paragraphs).toEqual(['JHV findet nicht am ~~Freitag, 29. Januar 2027, 18:00 Uhr~~ statt, sondern am Samstag, 30. Januar 2027, 18:00 Uhr.'])
    expect(newsOf('JHV', [{ kind: 'moved', from: '2027-01-29T18:00', to: '2027-01-29T19:00' }], place)?.paragraphs).toEqual(['JHV beginnt am Freitag, 29. Januar 2027 nicht um ~~18:00 Uhr~~, sondern um 19:00 Uhr.'])
  })

  it('writes a first date', () => {
    expect(newsOf('JHV', [{ kind: 'added', start: '2027-01-29T18:00', places: ['a'] }], place)).toEqual({ title: 'Neuer Termin: JHV', paragraphs: ['JHV findet statt am Freitag, 29. Januar 2027 um 18:00 Uhr, Dorfgemeinschaftshaus.'] })
    expect(newsOf('JHV', [{ kind: 'added', start: '2027-01-29', places: [] }], place)?.paragraphs).toEqual(['JHV findet statt am Freitag, 29. Januar 2027.'])
  })

  it('writes a place, and one item for several changes', () => {
    const changes = [{ kind: 'place' as const, from: ['a'], to: ['b'] }, { kind: 'cancelled' as const, start: '2027-02-05' }]
    const news = newsOf('JHV', changes, place)!
    expect(news.title).toBe('Terminänderungen: JHV')
    expect(news.paragraphs).toHaveLength(2)
    expect(news.paragraphs[1]).toBe('JHV am ~~Freitag, 5. Februar 2027~~ entfällt.')
    expect(newsOf('JHV', [changes[0]], place)).toEqual({ title: 'Neuer Ort: JHV', paragraphs: ['Neuer Ort für JHV: Mehrzweckhalle statt ~~Dorfgemeinschaftshaus~~.'] })
  })

  it('takes the marks out for the question', () => {
    expect(plainNews('JHV findet nicht in ~~A~~ statt')).toBe('JHV findet nicht in A statt')
  })

  it('has nothing to say without changes', () => {
    expect(newsOf('JHV', [], place)).toBeUndefined()
  })
})

describe('keepsText', () => {
  const was = '**Frühjahrsputz** findet statt am **Samstag, 3. April 2027** um **10:00 Uhr**, **Marktplatz**.'
  it('allows articles and prepositions put in', () => {
    expect(keepsText(was, 'Der **Frühjahrsputz** findet statt am **Samstag, 3. April 2027** um **10:00 Uhr**, auf dem **Marktplatz**.')).toBe(true)
    expect(keepsText(was, was)).toBe(true)
  })
  it('refuses any other word, a changed word and a missing one', () => {
    expect(keepsText(was, 'Der **Frühjahrsputz** findet statt am **Samstag, 3. April 2027** um **10:00 Uhr**, bei schönem **Marktplatz**.')).toBe(false)
    expect(keepsText(was, '**Frühjahrsputz** findet statt am **Samstag, 4. April 2027** um **10:00 Uhr**, **Marktplatz**.')).toBe(false)
    expect(keepsText(was, '**Frühjahrsputz** findet statt am **Samstag, 3. April 2027** um **10:00 Uhr**.')).toBe(false)
    expect(keepsText(was, 'Frühjahrsputz findet statt am Samstag, 3. April 2027 um 10:00 Uhr, Marktplatz.')).toBe(false)
  })
})

describe('eventStanding', () => {
  it('lists the dates to come, cancelled or not, with the places', () => {
    const dates = [{ start: '2020-01-01' }, { start: '2027-03-01T10:00' }, { start: '2027-02-01', cancelled: true }]
    expect(eventStanding(event({ dates, place: [{ value: 'a' }] }), TODAY)).toEqual([
      { kind: 'cancelled', start: '2027-02-01' },
      { kind: 'added', start: '2027-03-01T10:00', places: ['a'] },
    ])
    expect(eventStanding({ type: 'place' }, TODAY)).toEqual([])
  })
})
