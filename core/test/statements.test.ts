// What is known of an entry and has no field of its own: `other`, a list of a label with a value.
import { describe, expect, it } from 'vitest'
import { absorb, cleanStatement, entryPath, indexEntry, mergeObject, readObject, sqliteRows, statementsIn, validateEntryYaml, valuesOf } from '../src/index.js'
import { uid } from './fixtures.js'
import { checkValues, sourceKeysOf } from '../src/values.js'

const A = uid('anna')
const person = (other: string, extra = '') => `id: ${A}\ntype: person\nname:\n  - value: Anna\n${other}${extra}`
const CHURCH = 'other:\n  - label: Konfession\n    value: evangelisch\n    sources: [buch]\n'
const BOOK = 'sources:\n  buch: { text: Kirchenbuch }\n'

describe('statements without a field of their own', () => {
  it('have a label and a value, and what every value has', () => {
    expect(validateEntryYaml(person(CHURCH, BOOK))).toEqual([])
    const wrong = (other: string) => JSON.stringify(validateEntryYaml(person(other)))
    expect(wrong('other:\n  - value: evangelisch\n')).toContain('missing field \\"label\\"')
    expect(wrong('other:\n  - label: Konfession\n')).toContain('missing field \\"value\\"')
    expect(wrong('other:\n  - label: Konfession\n    value: x\n    kind: y\n')).toContain('unknown field')
  })

  it('may say the same thing at several times, but not twice the same', () => {
    const inhabitants = (second: string) => readObject(person(`other:\n  - label: Einwohnerzahl\n    value: "612"\n    period: 1950\n  - label: Einwohnerzahl\n    value: "612"\n    period: ${second}\n`))
    expect(checkValues(inhabitants('1960'))).toEqual([])
    expect(checkValues(inhabitants('1950'))).toEqual([{ path: '/other/1', message: 'the same value twice' }])
  })

  it('name sources of the entry', () => {
    expect(sourceKeysOf(readObject(person(CHURCH, BOOK))!)).toEqual(['buch'])
    expect(checkValues(readObject(person(CHURCH))).map((i) => i.path)).toEqual(['/other/0/sources/0'])
  })

  it('lose their empty parts, but one that is half there stays', () => {
    expect(cleanStatement({ label: ' Konfession ', value: ' ', note: '' })).toEqual({ label: 'Konfession' })
    expect(cleanStatement({ label: ' ', value: '', period: '1950' })).toBeUndefined()
  })

  it('are in the index by their labels and in the database with all they say', () => {
    const file = { path: entryPath('person', A), text: person(CHURCH, BOOK) }
    expect(indexEntry(file, 'x')?.other_labels).toEqual(['Konfession'])
    expect(sqliteRows([file]).statements.find((s) => s.field === 'other')).toMatchObject({ entry: A, value: 'evangelisch', label: 'Konfession', current: 1, sources: JSON.stringify([{ text: 'Kirchenbuch' }]) })
  })

  it('come from both sides of a merge, and are a question when both say something else about the same', () => {
    const one = (label: string, value: string) => `  - label: ${label}\n    value: ${value}\n`
    const at = (...list: string[]) => person(list.length > 0 ? `other:\n${list.join('')}` : '')
    const merged = mergeObject(at(), at(one('Konfession', 'evangelisch')), at(one('Beruf', 'Fischerin')), { sets: true })
    expect(merged.conflicts).toEqual([])
    expect(statementsIn(readObject(merged.text)).map((s) => s.label).sort()).toEqual(['Beruf', 'Konfession'])
    expect(mergeObject(at(), at(one('Konfession', 'evangelisch')), at(one('Konfession', 'katholisch')), { sets: true }).conflicts).toHaveLength(1)
  })

  it('follow an entry that becomes another one, each once', () => {
    const kept = person('other:\n  - label: Konfession\n    value: evangelisch\n')
    const text = absorb(kept, person('other:\n  - label: Konfession\n    value: evangelisch\n    note: laut Buch\n  - label: Beruf\n    value: Fischerin\n').replace(A, uid('anne')))
    expect(statementsIn(readObject(text)).map((s) => s.label)).toEqual(['Konfession', 'Beruf'])
  })
})

describe('the occupation of a person', () => {
  const at = (list: string) => person(`occupation:\n${list}`)

  it('is a text, several at once and earlier ones with their period, but not twice the same', () => {
    const both = at('  - value: Fischerin\n  - value: Gastwirtin\n  - value: Magd\n    period: /1910\n')
    expect(validateEntryYaml(both)).toEqual([])
    expect(checkValues(readObject(both))).toEqual([])
    expect(valuesOf(readObject(both), 'occupation')).toEqual(['Fischerin', 'Gastwirtin'])
    expect(checkValues(readObject(at('  - value: Fischerin\n  - value: Fischerin\n')))).toHaveLength(1)
    expect(validateEntryYaml(at('  - value: Fischerin\n    label: x\n'))).not.toEqual([])
  })

  it('is in the index and in the database', () => {
    const file = { path: entryPath('person', A), text: at('  - value: Fischerin\n    period: 1900/1910\n') }
    expect(indexEntry(file, 'x')?.occupations).toEqual(['Fischerin'])
    expect(sqliteRows([file]).statements.find((s) => s.field === 'occupation')).toMatchObject({ value: 'Fischerin', period: '1900/1910', current: 0 })
  })
})
