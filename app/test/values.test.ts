import { describe, expect, it } from 'vitest'
import { fieldChanges } from '../src/diff.js'
import { hasValues, issueText, issuesOf, makeEntry, planRemoval, setValue, usedTexts, withText, type Entry } from '../src/logic.js'

const id = (name: string) => `01m9${name.padEnd(22, 'x').replace(/[ilou]/g, 'z')}`
const HARBOUR = id('hafen')
const MARKET = id('markt')
const TOWN = id('stadt')
const entry = (type: string, own: string, name: string, extra = ''): Entry => makeEntry(`entities/${own.slice(-2, -1)}/${own.slice(-1)}/${own}.yaml`, `id: ${own}\ntype: ${type}\nname:\n  - value: ${name}\n${extra}`, 'sha')
const harbour = entry('place', HARBOUR, 'Hafen', 'kind: grounds\n')
const market = entry('place', MARKET, 'Markt', 'kind: square\n')
const town = entry('place', TOWN, 'Schnackenburg', 'kind: locality\n')
const crane = entry('thing', id('kran'), 'Kran', `place:\n  - value: ${HARBOUR}\n    period: 1950/1990\n  - value: ${MARKET}\n`)
const after = (e: Entry, field: string, value: unknown) => withText(e, setValue(e, field, 'values', value)).data?.[field]

describe('a field with values', () => {
  it('is known by the model', () => {
    expect(hasValues(crane, 'place')).toBe(true)
    expect(hasValues(crane, 'description')).toBe(false)
    expect(hasValues(entry('folder', id('album'), 'A'), 'parent')).toBe(false)
  })

  it('takes a plain value as what holds now: what says the same stays with all it says, and so does what held earlier', () => {
    expect(after(crane, 'place', [HARBOUR])).toEqual([{ value: HARBOUR }, { value: HARBOUR, period: '1950/1990' }])
    const noted = entry('thing', id('kran'), 'Kran', `place:\n  - value: ${MARKET}\n    note: am Kai\n`)
    expect(after(noted, 'place', [MARKET, HARBOUR])).toEqual([{ value: MARKET, note: 'am Kai' }, { value: HARBOUR }])
    expect(after(crane, 'place', [])).toEqual([{ value: HARBOUR, period: '1950/1990' }])
  })

  it('takes whole values as they are, without the rows and parts that are empty, and goes when nothing is left', () => {
    expect(after(crane, 'place', [{ value: HARBOUR, period: '/', note: ' ' }, { value: '' }, { value: MARKET, sources: [] }])).toEqual([{ value: HARBOUR, period: '/' }, { value: MARKET }])
    expect(after(crane, 'place', [{ value: '' }])).toBeUndefined()
  })

  it('keeps a use of an own kind with its label, and offers it again', () => {
    const house = entry('place', id('haus'), 'Zollhaus', 'kind: building\n')
    const customs = withText(house, setValue(house, 'use', 'values', [{ value: 'other', label: 'Zollstation' }, { value: 'museum' }, { value: 'other', label: '' }]))
    expect(customs.data?.use).toEqual([{ value: 'other', label: 'Zollstation' }, { value: 'museum' }])
    expect(usedTexts([customs, entry('place', id('blick'), 'Elbblick', 'kind: other\nlabel: Aussichtspunkt\n')], 'use_labels')).toEqual(['Zollstation'])
    expect(usedTexts([customs, entry('place', id('blick'), 'Elbblick', 'kind: other\nlabel: Aussichtspunkt\n')], 'kind_labels')).toEqual(['Aussichtspunkt'])
  })

  it('loses the values that lead to an entry that is deleted, and the function that names it', () => {
    const news = makeEntry('contents/x.yaml', `id: ${id('news')}\ntype: content\ntitle: N\nabout:\n  - value: ${id('anna')}\n    as: { kind: member, with: ${HARBOUR} }\n  - value: ${HARBOUR}\n`, 'sha')
    const changed = planRemoval(harbour, [harbour, market, crane, news])
    expect(changed.map((c) => c.after.data?.place ?? c.after.data?.about)).toEqual([[{ value: MARKET }], [{ value: id('anna') }]])
    const only = entry('thing', id('boot'), 'Boot', `place:\n  - value: ${HARBOUR}\n`)
    expect(planRemoval(harbour, [harbour, only])[0].after.data).not.toHaveProperty('place')
  })

  it('says in German what is wrong with it', () => {
    const twice = entry('place', id('haus'), 'Haus', `kind: building\nparent:\n  - value: ${TOWN}\n  - value: ${MARKET}\n`)
    const words = issuesOf(twice, [twice, town, market]).map((i) => issueText(i.message))
    expect(new Set(words)).toEqual(new Set(['Zwei Angaben zur selben Zeit: der Zeitraum fehlt, oder beide brauchen eine Quelle']))
    const same = entry('thing', id('kran'), 'Kran', `place:\n  - value: ${MARKET}\n  - value: ${MARKET}\n`)
    expect(issuesOf(same, [same, market]).map((i) => issueText(i.message))).toEqual(['Zweimal dieselbe Angabe'])
    const nameless = entry('place', id('blick'), 'Elbblick', 'kind: other\n')
    expect(issuesOf(nameless, [nameless]).map((i) => issueText(i.message))).toEqual(['Die Bezeichnung fehlt'])
  })

  it('is read as people say it in the list of changes', () => {
    const titles: Record<string, string> = { [HARBOUR]: 'Hafen', [MARKET]: 'Markt' }
    const now = setValue(crane, 'place', 'values', [{ value: HARBOUR, period: '1950/1990' }])
    expect(fieldChanges(crane.text, now, (i) => titles[i])).toEqual([{ field: 'place', label: expect.any(String), list: [{ kind: 'same', text: 'Hafen · 1950–1990' }, { kind: 'del', text: 'Markt' }] }])
    const person = entry('person', id('anna'), 'Anna')
    expect(fieldChanges(person.text, setValue(person, 'born', 'values', '1963-07'))).toMatchObject([{ field: 'born', after: 'Juli 1963' }])
    expect(fieldChanges(harbour.text, setValue(harbour, 'kind', 'string', 'building'))).toMatchObject([{ before: 'Gelände', after: 'Gebäude' }])
  })
})
