import { describe, expect, it } from 'vitest'
import { absorb, mergeObject, checkConsistency, dropRefs, isCurrent, nameKindsFor, nameLabel, nameOf, readObject, renamed, replaceRefs, sourceKey, validateEntry } from '../src/index.js'
import { uid } from './fixtures.js'

const A = uid('anna')
const B = uid('anna-zwei')
const BOOK = uid('kirchenbuch')
const C = uid('carl')
const person = (name: unknown, rest: object = {}) => ({ id: A, type: 'person', name, ...rest })
const problems = (data: unknown) => [...validateEntry(data), ...checkConsistency(data)].map((i) => `${i.path}: ${i.message}`)

describe('what an entry is called', () => {
  const cases: [string, unknown, string | undefined][] = [
    ['one name', [{ value: 'Anna' }], 'Anna'],
    ['the one in use, not the former one above it', [{ value: 'Anna Meier', period: '/1912' }, { value: 'Anna Schulz', period: '1912/..' }], 'Anna Schulz'],
    ['not a name of a kind', [{ value: 'Änne', kind: 'nickname' }, { value: 'Anna' }], 'Anna'],
    ['the topmost of two that contradict each other', [{ value: 'Schulz', sources: ['a'] }, { value: 'Schultz', sources: ['b'] }], 'Schulz'],
    ['the topmost when none is in use', [{ value: 'Kran', period: '1900/1950' }, { value: 'Alter Kran', period: '/' }], 'Kran'],
    ['only names of a kind', [{ value: 'Änne', kind: 'nickname' }], 'Änne'],
    ['a plain text, as folders have it', 'Fotos', 'Fotos'],
    ['no name', undefined, undefined],
    ['a row without a value', [{ kind: 'nickname' }], undefined],
  ]
  for (const [title, name, result] of cases) it(title, () => expect(nameOf({ type: 'person', name })).toBe(result))

  it('holds as long as its period goes on', () => {
    expect(['1912/..', undefined, ''].map((p) => isCurrent(p))).toEqual([true, true, true])
    expect(['1912/1920', '1912/', '/1920', '/', '1912'].map((p) => isCurrent(p))).toEqual([false, false, false, false, false])
  })

  it('is corrected in its place, the other names stay', () => {
    const names = [{ value: 'Änne', kind: 'nickname' }, { value: 'Ana', sources: ['x'] }]
    expect(renamed(person(names), 'Anna')).toEqual([{ value: 'Änne', kind: 'nickname' }, { value: 'Anna', sources: ['x'] }])
    expect(renamed({ type: 'person' }, 'Anna')).toEqual([{ value: 'Anna' }])
    expect(renamed({ type: 'folder', name: 'Alt' }, 'Neu')).toBe('Neu')
  })
})

describe('names', () => {
  it('are valid with a kind, a period and sources', () => {
    expect(problems(person([{ value: 'Anna Schulz', period: '1912/..', sources: ['urkunde'] }, { value: 'Anna Meier', kind: 'birth_name' }, { value: 'Die Lange', kind: 'other', label: 'Rufname', note: 'im Dorf' }], { sources: { urkunde: { text: 'Heiratsurkunde' } } }))).toEqual([])
  })

  it('are a list, not a text and not empty', () => {
    expect(problems(person('Anna'))).toEqual(['/name: must be array'])
    expect(problems(person([])).length).toBe(1)
    expect(problems({ id: A, type: 'person' })).toEqual(['/: missing field "name"'])
  })

  it('have the kinds of their type, or one of their own with a label', () => {
    expect(nameKindsFor('person').map(([key]) => key)).toEqual(['birth_name', 'nickname', 'stage_name'])
    expect(nameLabel({ value: 'x', kind: 'other', label: 'Beiname' })).toBe('Beiname')
    for (const type of ['organization', 'place', 'event', 'thing']) expect(nameKindsFor(type).slice(0, 2), type).toEqual([['short_name', 'Kurzname'], ['long_name', 'Langname']])
    expect(nameOf({ type: 'place', name: [{ value: 'Land Niedersachsen', kind: 'long_name' }, { value: 'Niedersachsen' }] })).toBe('Niedersachsen')
    expect(problems({ id: A, type: 'place', name: [{ value: 'A' }, { value: 'B', kind: 'birth_name' }] })).toEqual(['/name/1/kind: Geburtsname is not a kind of name of this type'])
    expect(problems(person([{ value: 'A' }, { value: 'B', kind: 'other' }]))).toEqual(['/name/1/label: another kind of name needs a label'])
    expect(problems(person([{ value: 'A' }, { value: 'B', kind: 'nickname', label: 'x' }]))).toEqual(['/name/1/label: a label only goes with the kind other'])
  })

  it('are two at the same time only when both say where that is from', () => {
    const two = (a: object, b: object) => problems(person([{ value: 'Schulz', ...a }, { value: 'Schultz', ...b }], { sources: { a: { text: 'A' }, b: { text: 'B' } } })).map((p) => p.split(':')[0])
    expect(two({}, {})).toEqual(['/name/0', '/name/1'])
    expect(two({ sources: ['a'] }, {})).toEqual(['/name/1'])
    expect(two({ sources: ['a'] }, { sources: ['b'] })).toEqual([])
    expect(two({}, { period: '/1912' })).toEqual([])
    expect(two({}, { kind: 'nickname' })).toEqual([])
  })
})

describe('sources', () => {
  it('are an entry or a text, and are there when they are named', () => {
    const given = (sources: unknown, keys = ['a']) => problems(person([{ value: 'Anna', sources: keys }], { sources }))
    expect(given({ a: { entry: BOOK, note: 'S. 12' } })).toEqual([])
    expect(given({ a: { entry: BOOK, text: 'x' } }).length).toBeGreaterThan(0)
    expect(given({ a: { note: 'S. 12' } }).length).toBeGreaterThan(0)
    expect(given({ a: { text: 'x' } }, ['a', 'b'])).toEqual(['/name/0/sources/1: the source "b" is not in the list of sources'])
    expect(given({ 'A b': { text: 'x' }, a: { text: 'x' } }).length).toBeGreaterThan(0)
  })

  it('get a short readable key of their own', () => {
    expect(sourceKey('kirchenbuch-der-gemeinde-schnackenburg', [])).toBe('kirchenbuch-gemeinde')
    expect(sourceKey('kirchenbuch', ['kirchenbuch', 'kirchenbuch-2'])).toBe('kirchenbuch-3')
    expect(sourceKey('', [])).toBe('quelle')
  })

  const text = `id: ${A}\ntype: person\nname:\n  - value: Anna\n    sources: [buch, enkelin]\nrelations:\n  - kind: other\n    name: x\n    with: ${C}\n    sources: [buch]\nsources:\n  buch:\n    entry: ${BOOK}\n  enkelin:\n    text: Gespräch\n`

  it('go with the entry they are, and nothing names them any more', () => {
    const data = readObject(dropRefs(text, new Set([BOOK])))!
    expect(data).toMatchObject({ name: [{ value: 'Anna', sources: ['enkelin'] }], relations: [{ kind: 'other', name: 'x', with: C }], sources: { enkelin: { text: 'Gespräch' } } })
    expect(JSON.stringify(data)).not.toContain('buch')
  })

  it('follow an entry that becomes another one', () => {
    expect(readObject(replaceRefs(text, BOOK, B))!.sources).toEqual({ buch: { entry: B }, enkelin: { text: 'Gespräch' } })
  })

  describe('of two versions', () => {
    const at = (name: string, sources: string) => `id: ${A}\ntype: person\nname:\n${name}${sources ? `sources:\n${sources}` : ''}`
    const base = at('  - value: Anna\n    sources: [a]\n', '  a: { text: A }\n')
    it('are put together by key', () => {
      const merged = mergeObject(base, at('  - value: Anna\n    sources: [a]\n', '  a: { text: A }\n  b: { text: B }\n'), at('  - value: Anna\n    sources: [a]\n', '  a: { text: A2 }\n  c: { text: C }\n'))
      expect(merged.conflicts).toEqual([])
      expect(readObject(merged.text)!.sources).toEqual({ a: { text: 'A2' }, b: { text: 'B' }, c: { text: 'C' } })
    })
    it('are a question when both have another one under one key', () => {
      const [mine, theirs] = [at('  - value: Anna\n    sources: [a]\n', '  a: { text: A }\n  b: { text: B1 }\n'), at('  - value: Anna\n    sources: [a]\n', '  a: { text: A }\n  b: { text: B2 }\n')]
      expect(mergeObject(base, mine, theirs).conflicts.map((c) => c.field)).toEqual(['sources'])
      expect(readObject(mergeObject(base, mine, theirs, { theirsFields: new Set(['sources']) }).text)!.sources).toMatchObject({ b: { text: 'B2' } })
    })
    it('stay when one side took one out that the other refers to', () => {
      const merged = mergeObject(base, at('  - value: Anna\n', ''), at('  - value: Anna\n    sources: [a]\n', '  a: { text: A }\n').replace('type: person', 'type: person\nrelations: [{ kind: other, name: x, with: b, sources: [a] }]'))
      expect(readObject(merged.text)!.sources).toEqual({ a: { text: 'A' } })
    })
  })

  it('come along when two entries become one, each under a key of its own', () => {
    const gone = `id: ${B}\ntype: person\nname:\n  - value: Anna M.\n  - value: Änne\n    kind: nickname\n    sources: [buch, brief]\nsources:\n  buch:\n    text: Tagebuch\n  brief:\n    text: Gespräch\n`
    const data = readObject(absorb(text, gone))!
    expect(data.sources).toEqual({ buch: { entry: BOOK }, enkelin: { text: 'Gespräch' }, 'buch-2': { text: 'Tagebuch' } })
    expect(data.name).toEqual([{ value: 'Anna', sources: ['buch', 'enkelin'] }, { value: 'Änne', kind: 'nickname', sources: ['buch-2', 'enkelin'] }])
    expect(problems(data)).toEqual([])
  })
})
