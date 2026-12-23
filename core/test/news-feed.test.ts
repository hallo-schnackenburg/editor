import { describe, expect, it } from 'vitest'
import { buildNews } from '../src/index.js'

const file = (id: string, body: string) => ({ path: `x/${id}.yaml`, text: `id: ${id}\n${body}` })
const christian = file('p1', 'type: person\nname:\n  - value: Christian Järnecke\ngender: male\nrelations:\n  - kind: function\n    with: o1\n    name: Samtgemeindebürgermeister\n')
const samtgemeinde = file('o1', 'type: organization\nname:\n  - value: Samtgemeinde\n')
const fest = file('e1', 'type: event\nname:\n  - value: Adventsfeier\n')
const news = (id: string, title: string, published: string, extra = '') => file(id, `type: content:news\ntitle: ${JSON.stringify(title)}\npublished_at: ${published}\ntext:\n  body: |\n    Text ${id}\n${extra}`)
const now = new Date('2026-12-09T20:00:00Z')

describe('the published news', () => {
  it('has the items whose moment has come, newest first', () => {
    const result = buildNews([news('n1', 'Alt', '2026-12-01T10:00:00+01:00'), news('n2', 'Neu', '2026-12-09T20:15:00+01:00'), news('n3', 'Später', '2026-12-31T00:00:00+01:00')], now)
    expect(result.items.map((i) => i.title)).toEqual(['Neu', 'Alt'])
    expect(result.generated).toBe('2026-12-09T20:00:00.000Z')
    expect(result.items[0]).toMatchObject({ id: 'n2', published_at: '2026-12-09T20:15:00+01:00', text: 'Text n2' })
  })

  it('leaves out what is not news, or has no moment', () => {
    const article = file('a1', 'type: content:article\ntitle: A\npublished_at: 2026-12-01T10:00:00+01:00\n')
    const bare = file('n9', 'type: content:news\ntitle: Ohne\ntext:\n  body: x\n')
    expect(buildNews([article, bare, fest], now).items).toEqual([])
  })

  it('names the authors with their function, and the mentions apart from them', () => {
    const item = news('n1', 'Wasser', '2026-12-09T16:00:00+01:00', 'author:\n  - value: p1\n    as:\n      kind: function\n      with: o1\n      name: Samtgemeindebürgermeister\nabout:\n  - value: p1\n  - value: e1\n')
    const [one] = buildNews([item, christian, samtgemeinde, fest], now).items
    expect(one.authors).toEqual([{ id: 'p1', type: 'person', name: 'Christian Järnecke', function: 'Samtgemeindebürgermeister' }])
    expect(one.mentions).toEqual([{ id: 'e1', type: 'event', name: 'Adventsfeier' }])
  })

  it('skips references that lead nowhere', () => {
    const [one] = buildNews([news('n1', 'T', '2026-12-09T16:00:00+01:00', 'about:\n  - value: gone\n')], now).items
    expect(one.mentions).toEqual([])
  })

  it('has the next date of the events it is about, with place, organizers and coordinates', () => {
    const entity = (id: string, body: string) => ({ path: `entities/x/${id}.yaml`, text: `id: ${id}\n${body}` })
    const platz = entity('pl1', 'type: place:square\nname:\n  - value: Marktplatz\naddress: Am Markt\nlocation:\n  lat: 53.03\n  lon: 11.56\n')
    const stadt = entity('o2', 'type: organization\nname:\n  - value: Stadt\n')
    const putz = entity('e2', 'type: event\nname:\n  - value: Frühjahrsputz\ndates:\n  - start: 2027-04-03T10:00\nplace:\n  - value: pl1\norganizer:\n  - value: o2\n')
    const past = entity('e3', 'type: event\nname:\n  - value: Alt\ndates:\n  - start: 2026-03-01T10:00\n')
    const item = news('n1', 'Neuer Termin', '2026-12-09T16:00:00+01:00', 'about:\n  - value: e2\n  - value: e3\n  - value: e1\n')
    const [one] = buildNews([item, platz, stadt, putz, past, fest], now).items
    expect(one.events?.map((e) => e.title)).toEqual(['Frühjahrsputz', 'Alt'])
    expect(one.events?.[0]).toMatchObject({ start: '2027-04-03T10:00', places: [{ name: 'Marktplatz', address: 'Am Markt', location: { lat: 53.03, lon: 11.56 } }], organizers: [{ id: 'o2', name: 'Stadt' }] })
    expect(buildNews([news('n2', 'Ohne', '2026-12-09T16:00:00+01:00')], now).items[0].events).toBeUndefined()
  })
})
