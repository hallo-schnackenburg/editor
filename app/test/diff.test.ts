import { describe, expect, it } from 'vitest'
import { fieldChanges, lineDiff, wordDiff } from '../src/diff.js'

const content = (text: string, extra = '') => `id: osterfeuer\ntype: content\ntitle: Osterfeuer\n${extra}text:\n  body: |\n    ${text}\n`

describe('fieldChanges', () => {
  it('names the fields that differ, with the words of the model, and what was and is', () => {
    const changes = fieldChanges(content('Alt.'), content('Neu.', 'author:\n  - value: erika-mustermann\n'))
    expect(changes).toEqual([
      { field: 'author', label: 'Autor:in', list: [{ kind: 'add', text: 'erika-mustermann' }] },
      { field: 'text.body', label: 'Text: Text', before: 'Alt.', after: 'Neu.' },
    ])
  })

  it('shows the dates of an event as people read them', () => {
    const event = (dates: string) => `id: a\ntype: event\nname:\n  - value: Brand\nsources:\n  chronik: { text: Chronik }\n${dates}`
    const [change] = fieldChanges(event(''), event('dates:\n  - start: 1888~\n    sources: [chronik]\n  - start: 2026-07-18T20:00\n    end: 2026-07-18T23:00\n    cancelled: true\n'))
    expect(change.list?.map((l) => l.text)).toEqual(['um 1888 · Chronik', 'Sa., 18.07.2026, 20:00–23:00 Uhr · ausgefallen'])
  })

  it('shows the roles of a text one by one', () => {
    const before = 'id: a\ntype: content\ntitle: A\ntext:\n  body: |\n    x\n'
    const after = 'id: a\ntype: content\ntitle: A\ntext:\n  body: |\n    x\n  teaser: |\n    Kurz.\n'
    expect(fieldChanges(before, after)).toEqual([{ field: 'text.teaser', label: 'Text: Teaser', after: 'Kurz.' }])
  })

  it('has everything on one side for an entry that is added or removed', () => {
    const entry = 'id: erika\ntype: person\nname:\n  - value: Erika\nlinks:\n  - label: Home\n    url: https://a.example\n'
    expect(fieldChanges(undefined, entry).map((c) => [c.field, c.before, c.after])).toEqual([
      ['id', undefined, 'erika'],
      ['type', undefined, 'person'],
      ['name', undefined, 'Erika'],
      ['links', undefined, 'Home · https://a.example'],
    ])
    expect(fieldChanges(entry, undefined).every((c) => c.after === undefined && c.before !== undefined)).toBe(true)
  })

  it('has nothing for two versions that read the same', () => {
    expect(fieldChanges(content('Gleich.'), content('Gleich.'))).toEqual([])
    expect(fieldChanges('id: a\ntype: person\nname:\n  - value: A\n', 'name: A\ntype: person\nid: a\n# comment\n')).toEqual([])
  })
})

describe('lineDiff', () => {
  it('has what stays, what is taken out and what is put in', () => {
    expect(lineDiff('a\nb\nc\n', 'a\nx\nc\nd\n')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'x' },
      { kind: 'same', text: 'c' },
      { kind: 'add', text: 'd' },
    ])
  })

  it('is all added or all removed when there is only one side', () => {
    expect(lineDiff(undefined, 'a\nb\n').map((l) => l.kind)).toEqual(['add', 'add'])
    expect(lineDiff('a\n', undefined).map((l) => l.kind)).toEqual(['del'])
    expect(lineDiff('a\n', 'a\n')).toEqual([{ kind: 'same', text: 'a' }])
  })
})

describe('wordDiff', () => {
  it('shows a changed text as one text with what was taken out and put in', () => {
    expect(wordDiff('Der Chor singt am Markt', 'Der Kinderchor singt am Markt')).toEqual([
      { kind: 'same', text: 'Der ' },
      { kind: 'del', text: 'Chor' },
      { kind: 'add', text: 'Kinderchor' },
      { kind: 'same', text: ' singt am Markt' },
    ])
  })

  it('puts what is taken out before what is put in', () => {
    expect(wordDiff('a b c d e f', 'a x y c d e f')).toEqual([
      { kind: 'same', text: 'a ' },
      { kind: 'del', text: 'b ' },
      { kind: 'add', text: 'x y ' },
      { kind: 'same', text: 'c d e f' },
    ])
  })

  it('leaves it to the two versions when little of the text is left', () => {
    expect(wordDiff('Der Chor singt', 'Ein ganz anderer Text hier')).toBeUndefined()
  })

  it('is part of the changes of a field, not of a field that was added or taken out', () => {
    const was = 'id: 01m8rsew55x6a8vkshp3cy8kg1\ntype: place\nname:\n  - value: Elbstraße\ndescription: Die Straße am Deich\n'
    const is = 'id: 01m8rsew55x6a8vkshp3cy8kg1\ntype: place\nname:\n  - value: Elbstraße\ndescription: Die lange Straße am Deich\ncaption: neu\n'
    const changes = fieldChanges(was, is)
    expect(changes.find((c) => c.field === 'description')?.parts?.map((p) => p.kind)).toEqual(['same', 'add', 'same'])
    expect(changes.find((c) => c.field === 'caption')).toMatchObject({ after: 'neu' })
    expect(changes.find((c) => c.field === 'caption')?.parts).toBeUndefined()
  })
})
