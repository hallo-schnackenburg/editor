import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { absorb, readObject, refsOf, replaceRefs } from '../src/index.js'
import { examples } from './fixtures.js'

const A = '01kb4z8m3q7xv2n5r6t9c0d1aa'
const B = '01kb4z8m3q7xv2n5r6t9c0d1bb'
const C = '01kb4z8m3q7xv2n5r6t9c0d1cc'

describe('replaceRefs', () => {
  it('works on entries with a subtype of their type (photos, news) as on all others', () => {
    const photo = `id: ${C}\ntype: object:image:photo\ntitle: Vortrag\nabout:\n  - ${A}\n`
    expect(parse(replaceRefs(photo, A, B)).about).toEqual([B])
    const news = `id: ${C}\ntype: content:news\ntitle: Neu\nauthors:\n  - ${A}\n`
    expect(parse(replaceRefs(news, A, B)).authors).toEqual([B])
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
    const text = `id: ${C}\ntype: event\nname:\n  - value: Fest\nplaces:\n  - ${A}\n  - ${B}\norganizers:\n  - ${A}\n`
    const data = parse(replaceRefs(text, A, B))
    expect(data.places).toEqual([B])
    expect(data.organizers).toEqual([B])
  })

  it('does the same for a parent, a relation and the function a person is named in', () => {
    const place = parse(replaceRefs(`id: ${C}\ntype: place\nkind: street\nname:\n  - value: Dorfstraße\nparent: ${A}\n`, A, B))
    expect(place.parent).toBe(B)
    const text = `id: ${C}\ntype: person\nname:\n  - value: Anna\nrelations:\n  - kind: member\n    with: ${A}\n`
    expect(parse(replaceRefs(text, A, B)).relations[0].with).toBe(B)
  })

  it('leads the references in a group of fields too (origin.by, origin.place, original.holder)', () => {
    const text = `id: ${C}\ntype: object\nkind: image\nsubtype: photo\ntitle: Bild\norigin:\n  by: [${A}, ${B}]\n  place: ${A}\noriginal:\n  holder: ${A}\n`
    const data = parse(replaceRefs(text, A, B))
    expect(data.origin).toEqual({ by: [B], place: B })
    expect(data.original).toEqual({ holder: B })
  })

  it('leaves a text alone that does not refer to it', () => {
    const text = `id: ${C}\ntype: event\nname:\n  - value: Fest\nplaces:\n  - ${B}\n`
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

  it('keeps a single value that both have', () => {
    const keep = `id: ${A}\ntype: place\nkind: locality\nname:\n  - value: X\naddress: eins\n`
    const gone = `id: ${B}\ntype: place\nkind: locality\nname:\n  - value: X\naddress: zwei\n`
    expect(parse(absorb(keep, gone)).address).toBe('eins')
  })
})
