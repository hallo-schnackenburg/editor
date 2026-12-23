import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { absorb, readObject, refsOf, replaceRefs } from '../src/index.js'
import { examples } from './fixtures.js'

const A = '01kb4z8m3q7xv2n5r6t9c0d1aa'
const B = '01kb4z8m3q7xv2n5r6t9c0d1bb'
const C = '01kb4z8m3q7xv2n5r6t9c0d1cc'

describe('replaceRefs', () => {
  it('works on entries with a subtype of their type (photos, news) as on all others', () => {
    const photo = `id: ${C}\ntype: object:image:photo\ntitle: Vortrag\nabout:\n  - value: ${A}\n`
    expect(parse(replaceRefs(photo, A, B)).about).toEqual([{ value: B }])
    const news = `id: ${C}\ntype: content:news\ntitle: Neu\nauthor:\n  - value: ${A}\n`
    expect(parse(replaceRefs(news, A, B)).author).toEqual([{ value: B }])
  })

  it('leaves no reference to the old id in any entry of the examples', () => {
    for (const { path, text } of examples()) {
      for (const id of refsOf(readObject(text))) {
        const next = replaceRefs(text, id, 'zzzzzzzzzzzzzzzzzzzzzzzzzz')
        expect(refsOf(readObject(next)), `${path}: ${id}`).not.toContain(id)
      }
    }
  })

  it('leads the references to the entry that stays, each id once', () => {
    const text = `id: ${C}\ntype: event\nname:\n  - value: Fest\nplace:\n  - value: ${A}\n  - value: ${B}\norganizer:\n  - value: ${A}\n`
    const data = parse(replaceRefs(text, A, B))
    expect(data.place).toEqual([{ value: B }])
    expect(data.organizer).toEqual([{ value: B }])
  })

  it('does the same for a parent, and a relation', () => {
    const place = parse(replaceRefs(`id: ${C}\ntype: place\nkind: street\nname:\n  - value: Dorfstraße\nparent:\n  - value: ${A}\n`, A, B))
    expect(place.parent).toEqual([{ value: B }])
    const text = `id: ${C}\ntype: person\nname:\n  - value: Anna\nrelations:\n  - kind: member\n    with: ${A}\n`
    expect(parse(replaceRefs(text, A, B)).relations[0].with).toBe(B)
  })

  it('leads the references where something is to be found too', () => {
    const text = `id: ${C}\ntype: object\nkind: image\nsubtype: photo\ntitle: Bild\nmade_by: [{ value: ${A} }, { value: ${B} }]\nmade_in: [{ value: ${A} }]\nfound_at:\n  - value: ${A}\n    original: true\n`
    const data = parse(replaceRefs(text, A, B))
    expect([data.made_by, data.made_in]).toEqual([[{ value: B }], [{ value: B }]])
    expect(data.found_at).toEqual([{ value: B, original: true }])
  })

  it('leaves a text alone that does not refer to it', () => {
    const text = `id: ${C}\ntype: event\nname:\n  - value: Fest\nplace:\n  - value: ${B}\n`
    expect(replaceRefs(text, A, B)).toBe(text)
  })
})

describe('absorb', () => {
  it('takes over what the other has and this one has not, and the items of lists', () => {
    const keep = `id: ${A}\ntype: place\nkind: locality\nname:\n  - value: Niedersachsen\ntags:\n  - land\n`
    const gone = `id: ${B}\ntype: place\nkind: locality\nname:\n  - value: Niedersachsen\naddress: Hannover\ntags:\n  - land\n  - nord\n`
    const data = parse(absorb(keep, gone))
    expect(data.id).toBe(A)
    expect(data.address).toBe('Hannover')
    expect(data.tags).toEqual(['land', 'nord'])
  })

  it('takes over the dates of an event only when it has none, with their sources', () => {
    const fire = (id: string, more: string) => `id: ${id}\ntype: event\nname:\n  - value: Brand\n${more}`
    const gone = fire(B, 'sources:\n  chronik: { text: Chronik }\ndates:\n  - start: "1728"\n    sources: [chronik]\n')
    expect(parse(absorb(fire(A, ''), gone))).toMatchObject({ dates: [{ start: '1728', sources: ['chronik'] }], sources: { chronik: { text: 'Chronik' } } })
    expect(parse(absorb(fire(A, 'dates:\n  - start: 1730-05-01\n'), gone)).dates).toHaveLength(1)
  })

  it('keeps a single value that both have', () => {
    const keep = `id: ${A}\ntype: place\nkind: locality\nname:\n  - value: X\naddress: eins\n`
    const gone = `id: ${B}\ntype: place\nkind: locality\nname:\n  - value: X\naddress: zwei\n`
    expect(parse(absorb(keep, gone)).address).toBe('eins')
  })
})
