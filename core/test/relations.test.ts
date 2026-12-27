import { describe, expect, it } from 'vitest'
import { checkConsistency, checkRefs, refsOf } from '../src/consistency.js'
import { indexEntry } from '../src/index-build.js'
import { parsePeriod, periodProblem, periodStart, periodText, readPeriod } from '../src/period.js'
import { KINDS, adviseRelations, kindsFor, namesFor, relationLabel, relationName, relationNamesIn, seenRelations } from '../src/relations.js'
import { valueOf } from '../src/values.js'
import { validateEntry } from '../src/schema.js'
import { entryPath } from '../src/paths.js'
import { uid } from './fixtures.js'
import { replaceIdsAt } from '../src/yaml/patch.js'
import { readObject } from '../src/yaml/read.js'

const U = Object.fromEntries(['andreas-koch','schnackenburg-elbe','schnackenburg','kirche','chronik','stadtrat','kneipe','protokoll-1','protokoll','foto','koch','nirgends','gartenstrasse','gummern','unbekannt'].map((n) => [n, uid(n)])) as Record<string, string>
const person = (relations: unknown[]) => ({ id: U['andreas-koch'], type: 'person', name: [{ value: 'Andreas Koch' }], relations })
const messages = (data: unknown) => validateEntry(data).map((i) => `${i.path}: ${i.message}`)
const problems = (data: ReturnType<typeof person>) => checkConsistency(data).map((i) => `${i.path}: ${i.message}`)

describe('the kinds of relations', () => {
  it('say where they stand and what they take', () => {
    expect(Object.keys(KINDS)).toEqual(['function', 'member', 'relationship', 'participation', 'origin', 'possession', 'reference', 'other'])
    expect(kindsFor('person').map(([key]) => key)).toEqual(['function', 'member', 'relationship', 'participation', 'other'])
    expect(kindsFor('organization').map(([key]) => key)).toEqual(['function', 'member', 'participation', 'origin', 'other'])
    expect(kindsFor('place').map(([key]) => key)).toEqual(['origin', 'possession', 'reference', 'other'])
    expect(kindsFor('event').map(([key]) => key)).toEqual(['other'])
    expect(namesFor('reference')).toEqual(['Zeigt', 'Erinnert an', 'Benannt nach', 'Gewidmet'])
  })

  it('are read by their name, in the form of who has it; without one by the kind', () => {
    expect(relationLabel({ kind: 'function', name: 'teacher' })).toBe('Lehrer:in')
    expect(relationLabel({ kind: 'function', name: 'teacher' }, { gender: 'female' })).toBe('Lehrerin')
    expect(relationLabel({ kind: 'function', name: 'teacher' }, { gender: 'male' })).toBe('Lehrer')
    expect(relationLabel({ kind: 'function', name: 'teacher' }, { gender: 'diverse' })).toBe('Lehrer:in')
    expect(relationLabel({ kind: 'member' }, { gender: 'female' })).toBe('Mitglied')
    expect(relationLabel({ kind: 'member', name: 'honorary' })).toBe('Ehrenmitglied')
    expect(relationLabel({ kind: 'function', name: 'Samtgemeindebürgermeister' })).toBe('Samtgemeindebürgermeister')
    expect(relationLabel({ kind: 'function', name: 'constructor' })).toBe('constructor')
  })

  it('store a known name as its key, however it is written', () => {
    for (const text of ['Vorsitzende', 'Vorsitzender', 'vorsitzende:r', ' Vorsitzender ', 'chair']) expect(relationName('function', text), text).toBe('chair')
    for (const text of ['Mutter', 'Vater von', 'Elternteil']) expect(relationName('relationship', text), text).toBe('parent')
    expect(relationName('function', ' Küster ')).toBe('Küster')
    expect(relationName('other', 'Mutter')).toBe('Mutter')
    expect(relationNamesIn({ relations: [{ kind: 'function', name: 'Küster' }, { kind: 'function', name: 'chair' }, { kind: 'member' }] })).toEqual(['function:Küster'])
  })
})

describe('relations', () => {
  it('are valid with a kind, a name, a counterpart, a period and sources', () => {
    expect(messages(person([{ kind: 'function', name: 'mayor', with: U['schnackenburg'], period: '2005/2012', sources: ['chronik'], note: 'gewählt 2005' }]))).toEqual([])
    expect(messages(person([{ kind: 'other', name: 'Küster', with: U['kirche'], period: '/1989' }]))).toEqual([])
    for (const period of ['1963', '1963-07', '196X', '1963?', '1963~', '2022/..', '1923/', '/1970', '/', '1960/1969', '1923?/1930~']) expect(messages(person([{ kind: 'member', with: U['stadtrat'], period }])), period).toEqual([])
  })

  it('know the kinds of the catalog, and nothing else', () => {
    expect(messages(person([{ kind: 'king', with: U['schnackenburg'] }])).join()).toMatch(/must be one of/)
    expect(messages(person([{ kind: 'member', with: U['schnackenburg'], since: '2005' }]))).toEqual(['/relations/0/since: unknown field "since"'])
    expect(messages(person([{ role: 'Küster', kind: 'other', name: 'x', with: U['schnackenburg'] }]))).toHaveLength(1)
  })

  it('refuse a period that is not one', () => {
    for (const period of ['2005-2012', 'seit 2022', '20050', '2005//2012']) expect(messages(person([{ kind: 'member', with: U['stadtrat'], period }])).length, period).toBeGreaterThan(0)
  })

  it('need a kind that stands there, a counterpart, and a name where the kind needs one', () => {
    expect(problems(person([{ with: U['schnackenburg'] }]))).toEqual(['/relations/0/kind: a relation needs a kind'])
    expect(problems(person([{ kind: 'reference', name: 'shows', with: U['schnackenburg'] }]))).toEqual(['/relations/0/kind: Bezug does not stand at a Person'])
    expect(problems(person([{ kind: 'function', name: 'mayor' }]))).toEqual(['/relations/0/with: Funktion needs a counterpart (Organisation)'])
    expect(problems(person([{ kind: 'function', with: U['stadtrat'] }]))).toEqual(['/relations/0/name: Funktion needs a name'])
    expect(problems(person([{ kind: 'member', with: U['stadtrat'] }, { kind: 'other', name: 'Freund', with: U['koch'] }]))).toEqual([])
  })

  it('refer to the counterpart and to the sources', () => {
    const data = { ...person([{ kind: 'function', name: 'mayor', with: U['schnackenburg'], sources: ['chronik'] }, { kind: 'member', with: U['stadtrat'] }]), sources: { chronik: { entry: U['chronik'] }, protokoll: { entry: U['protokoll'], note: 'S. 3' }, enkelin: { text: 'Gespräch' } } }
    expect(refsOf(data)).toEqual([U['schnackenburg'], U['stadtrat'], U['chronik'], U['protokoll']])
  })

  it('must lead to entries of the right type, the kind decides which', () => {
    const all: Record<string, { type: string }> = { [U.schnackenburg]: { type: 'place' }, [U.stadtrat]: { type: 'organization' }, [U.chronik]: { type: 'content' }, [U.foto]: { type: 'object' }, [U.koch]: { type: 'person' } }
    const lookup = (id: string) => all[id]
    expect(checkRefs({ ...person([{ kind: 'function', name: 'mayor', with: U['stadtrat'] }]), sources: { a: { entry: U['chronik'] }, b: { entry: U['foto'] } } }, lookup)).toEqual([])
    expect(checkRefs({ ...person([{ kind: 'other', name: 'x', with: U['nirgends'] }, { kind: 'other', name: 'x', with: U['chronik'] }]), sources: { ort: { entry: U['schnackenburg'] } } }, lookup).map((i) => i.path)).toEqual(['/relations/0/with', '/relations/1/with', '/sources/ort/entry'])
    expect(checkRefs(person([{ kind: 'function', name: 'mayor', with: U['schnackenburg'] }]), lookup)).toEqual([{ path: '/relations/0/with', message: `"${U.schnackenburg}" is a place; allowed here: organization` }])
  })

  it('are checked for a period that ends before it begins and for a relation with itself', () => {
    const member = (period: string) => ({ kind: 'member', with: U['stadtrat'], period })
    expect(problems(person([member('2012/2005')]))).toEqual(['/relations/0/period: the period ends before it begins'])
    expect(problems(person([{ kind: 'relationship', name: 'spouse', with: U['andreas-koch'] }]))).toEqual(['/relations/0/with: an entry cannot have a relation with itself'])
    expect(problems(person([member('2005/2012'), member('2022/'), member('/1970')]))).toEqual([])
  })

  it('give the index the counterparts, where a person lives, and the names of their own', () => {
    const text = `id: ${U['andreas-koch']}\ntype: person\nname:\n  - value: Andreas Koch\nresidence:\n  - value: ${U['gummern']}\n  - value: other\n    label: Am Deich 1, Lanz\n    period: /1970\nrelations:\n  - kind: function\n    name: Küster\n    with: ${U['schnackenburg']}\n  - kind: member\n    with: ${U['stadtrat']}\n`
    const line = indexEntry({ path: entryPath('person', U['andreas-koch']), text }, 'x')
    expect(new Set(line?.refs)).toEqual(new Set([U['schnackenburg'], U['stadtrat'], U['gummern']]))
    expect(line?.relates).toEqual([U['schnackenburg'], U['stadtrat'], U['gummern']])
    expect(line?.relation_names).toEqual(['function:Küster'])
  })

  it('follow a renamed entry in the text, and change nothing else', () => {
    const text = `# Koch\nid: ${U['andreas-koch']}\ntype: person\nname:\n  - value: Andreas Koch\nrelations:\n  - kind: function\n    name: mayor\n    with: ${U['schnackenburg']}  # Ort\n    sources: [${U['chronik']}, ${U['protokoll']}]\n  - kind: member\n    with: ${U['stadtrat']}\n`
    const ids = new Map([[U.schnackenburg, U['schnackenburg-elbe']], [U.protokoll, U['protokoll-1']]])
    let result = text
    for (const [i, part] of [[0, 'with'], [0, 'sources'], [1, 'with']] as const) result = replaceIdsAt(result, ['relations', i, part], ids)
    expect(result).toBe(text.replace(`with: ${U.schnackenburg} `, `with: ${U['schnackenburg-elbe']} `).replace(`${U.protokoll}]`, `${U['protokoll-1']}]`))
    expect(readObject(result)?.relations).toEqual([{ kind: 'function', name: 'mayor', with: U['schnackenburg-elbe'], sources: [U['chronik'], U['protokoll-1']] }, { kind: 'member', with: U['stadtrat'] }])
  })
})

describe('where somebody lives', () => {
  const lives = (residence: unknown[]) => ({ ...person([]), relations: undefined, residence })
  const clean = (data: object) => JSON.parse(JSON.stringify(data))
  const lookup = (id: string) => (id === U.gummern ? { type: 'place' } : undefined)
  it('is a place or the text of an address', () => {
    expect(messages(clean(lives([{ value: U['gummern'], period: '1990/..' }, { value: 'other', label: 'Am Deich 1, Lanz', period: '/1990' }])))).toEqual([])
    expect(messages(clean(lives([{ value: 'Am Deich 1' }])))).toHaveLength(1)
    expect(checkConsistency(clean(lives([{ value: 'other' }]))).map((i) => i.path)).toEqual(['/residence/0/label'])
    expect(checkConsistency(clean(lives([{ value: U['gummern'], label: 'x' }]))).map((i) => i.path)).toEqual(['/residence/0/label'])
    expect(checkRefs(clean(lives([{ value: U['gummern'] }, { value: 'other', label: 'x' }])), lookup)).toEqual([])
    expect(checkRefs(clean(lives([{ value: U['nirgends'] }])), lookup)).toHaveLength(1)
    expect(valueOf({ type: 'person', residence: [{ value: 'other', label: 'Am Deich 1' }] }, 'residence')).toBe('Am Deich 1')
  })
})

describe('a period', () => {
  it('is written for people', () => {
    expect(periodText('2005/2012')).toBe('2005–2012')
    expect(periodText('2022/..')).toBe('seit 2022')
    expect(periodText('1923/')).toBe('1923–?')
    expect(periodText('/1970')).toBe('bis 1970')
    expect(periodText('1971')).toBe('1971')
    expect(periodText('197X')).toBe('1970er')
    expect(periodText('19XX')).toBe('20. Jahrhundert')
    expect(periodText('1963-07')).toBe('Juli 1963')
    expect(periodText('1963-07-14')).toBe('14.07.1963')
    expect(periodText('1923?')).toBe('1923?')
    expect(periodText('1923~/1930?')).toBe('um 1923–1930?')
    expect(periodText('1923/1923')).toBe('1923')
    expect(periodText('gestern')).toBe('gestern')
    expect(periodText(undefined)).toBe('')
  })

  it('has a beginning to sort by, the end when there is no beginning, and none when it is no period', () => {
    expect(periodStart('2005/2012')).toBeLessThan(periodStart('2012/2022'))
    expect(periodStart('/1970')).toBe(19700000)
    expect(periodStart('197X')).toBe(19700000)
    expect(periodStart('1963-07-14')).toBe(19630714)
    expect(periodStart(undefined)).toBe(Number.POSITIVE_INFINITY)
    expect(periodStart('/')).toBe(Number.POSITIVE_INFINITY)
  })

  it('is "/" when only is known that it is over', () => {
    expect(periodText('/')).toBe('früher')
    expect(readPeriod('früher')).toBe('/')
  })

  it('takes the days of one month or of two with the year once', () => {
    for (const text of ['17.–19.7.2026', '17.-19.7.2026', '17. - 19.07.2026', '17.7.–19.7.2026', '17.7.2026-19.7.2026', '17. bis 19.7.2026']) expect(readPeriod(text), text).toBe('2026-07-17/2026-07-19')
    expect(readPeriod('31.7.–2.8.2026')).toBe('2026-07-31/2026-08-02')
    expect(readPeriod('31.–32.7.2026')).toBeUndefined()
  })

  it('ends before it begins', () => {
    expect(periodProblem('2012/2005')).toMatch(/before/)
    expect(periodProblem('2005/2012')).toBeUndefined()
    expect(periodProblem('2005/')).toBeUndefined()
    expect(periodProblem('2005/..')).toBeUndefined()
  })

  it('has only days that exist', () => {
    for (const day of ['1963-04-31', '1963-02-29', '1900-02-29', '1963-04-31/1964', '1963/1964-06-31']) expect([day, periodProblem(day)]).toEqual([day, 'not a date'])
    for (const day of ['1964-02-29', '196X-02-29', '1963-XX-31', '1963-12-31']) expect([day, periodProblem(day)]).toEqual([day, undefined])
    for (const day of ['1963-13', '1963-00', '1963-99-99', '1963-07-32', '2022/...', '../1970', '..']) expect([day, parsePeriod(day)]).toEqual([day, undefined])
  })
})

describe('reading a period as people write it', () => {
  it('turns what is typed into EDTF', async () => {
    const { readPeriod } = await import('../src/period.js')
    const cases: Record<string, string | undefined> = {
      '2022 bis heute': '2022/..', 'seit 2022': '2022/..', 'ab 2022': '2022/..', '1923–?': '1923/', '1923 bis unbekannt': '1923/', '?–1970': '/1970', '2005–': '2005/..', '2026-...': '2026/..', '2026-…': '2026/..', '2026-': '2026/..', '2026 - ': '2026/..', '2026...': '2026/..', 'Juli 1963 -': '1963-07/..', '-...': undefined, '?–?': undefined, 'bis heute': undefined, 'bis 1970': '/1970', '2005–2012': '2005/2012', '2005-2012': '2005/2012', '2005 - 2012': '2005/2012',
      '2005 bis 2012': '2005/2012', '2022-heute': '2022/..', '1970er': '197X', '20. Jahrhundert': '19XX', 'Juli 1963': '1963-07', '14.7.1963': '1963-07-14', 'um 1923': '1923~', '1923?': '1923?',
      '2005/2012': '2005/2012', '1963-07': '1963-07', '2022': '2022', seit: undefined, 'heute': undefined, 'seit gestern': undefined, '': undefined,
    }
    for (const [text, edtf] of Object.entries(cases)) expect([text, readPeriod(text)]).toEqual([text, edtf])
  })

  it('reads what it shows', async () => {
    const { readPeriod, periodText } = await import('../src/period.js')
    for (const edtf of ['2005/2012', '2022/..', '1923/', '1923?/', '1923~/..', '/1970', '197X', '19XX', '1963-07', '1963-07-14', '1923~', '1923?', '1923%', '2022']) expect([edtf, readPeriod(periodText(edtf))]).toEqual([edtf, edtf])
  })
})

describe('a relation at its counterpart', () => {
  const at = (here: object, other: object) => seenRelations({ id: 'here', data: here as Record<string, unknown> }, { id: 'other', data: other as Record<string, unknown> })
  const has = (relation: object, more: object = {}) => ({ ...more, relations: [{ with: 'here', ...relation }] })

  it('reads from the other side, in the form of the entry it is shown at', () => {
    const mother = has({ kind: 'relationship', name: 'parent', period: '1950/..', note: 'x' }, { gender: 'female' })
    expect(at({ gender: 'male' }, mother)).toEqual([{ from: 'other', label: 'Sohn von', period: '1950/..', note: 'x' }])
    expect(at({ gender: 'female' }, mother)[0]!.label).toBe('Tochter von')
    expect(at({}, mother)[0]!.label).toBe('Kind von')
    expect(at({ gender: 'female' }, has({ kind: 'relationship', name: 'spouse' }, { gender: 'male' }))[0]!.label).toBe('Ehefrau von')
    expect(at({ gender: 'female' }, has({ kind: 'relationship', name: 'sibling' }))[0]!.label).toBe('Schwester von')
    expect(at({ gender: 'male' }, has({ kind: 'relationship', name: 'godchild' }))[0]!.label).toBe('Pate von')
    expect(at({ gender: 'female' }, has({ kind: 'origin', name: 'founded' }))).toEqual([{ from: 'other', label: 'Gründerin von' }])
    expect(at({ gender: 'female' }, has({ kind: 'possession', name: 'owned', period: '1950/..' }))).toEqual([{ from: 'other', label: 'Besitzt', period: '1950/..' }])
    expect(at({}, has({ kind: 'reference', name: 'shows' }))).toEqual([{ from: 'other', label: 'Zu sehen auf' }])
  })

  it('is what the other one is, for a function and for a text', () => {
    expect(at({}, has({ kind: 'function', name: 'mayor' }, { gender: 'female' }))).toEqual([{ from: 'other', label: 'Bürgermeisterin', colon: true }])
    expect(at({}, has({ kind: 'member' }))).toEqual([{ from: 'other', label: 'Mitglied', colon: true }])
    expect(at({ gender: 'male' }, has({ kind: 'relationship', name: 'Pflegemutter' }))).toEqual([{ from: 'other', label: 'Pflegemutter', colon: true }])
  })

  it('shows who lives in a place, and whose seat it is', () => {
    const lives = { gender: 'female', residence: [{ value: 'here', period: '/1990' }, { value: 'other', label: 'Lanz' }] }
    expect(at({ kind: 'locality' }, lives)).toEqual([{ from: 'other', label: 'Einwohnerin', colon: true, period: '/1990' }])
    expect(at({ kind: 'building' }, lives)[0]!.label).toBe('Bewohnerin')
    expect(at({ kind: 'building' }, { seat: [{ value: 'here' }] })).toEqual([{ from: 'other', label: 'Sitz von' }])
  })

  it('shows once what is written at both sides, and what is of others not at all', () => {
    const own = { relations: [{ kind: 'relationship', name: 'child', with: 'other' }] }
    expect(at(own, has({ kind: 'relationship', name: 'parent' }))).toEqual([])
    expect(at(own, has({ kind: 'relationship', name: 'godparent' }))).toHaveLength(1)
    expect(at({}, { relations: [{ kind: 'member', with: 'third' }] })).toEqual([])
  })

  it('warns once when both sides are stored', () => {
    const child = { id: 'b', relations: [{ kind: 'relationship', name: 'child', with: 'a' }] }
    const parent = { id: 'a', relations: [{ kind: 'relationship', name: 'parent', with: 'b' }] }
    expect(adviseRelations(child, () => ({ data: parent }))).toHaveLength(1)
    expect(adviseRelations(parent, () => ({ data: child }))).toEqual([])
    expect(adviseRelations(child, () => ({ data: { relations: [] } }))).toEqual([])
  })
})

describe('the dates of a life', () => {
  const life = (fields: object) => ({ id: U.koch, type: 'person', name: [{ value: 'Koch' }], ...fields })

  it('may be inexact, with the places', () => {
    expect(messages(life({ born: [{ value: '1888~' }], born_in: [{ value: U.gummern }], died: [{ value: '196X' }], died_in: [{ value: U.schnackenburg }], description: 'Lehrer' }))).toEqual([])
    expect(messages(life({ born: [{ value: 'um 1888' }] }))).toHaveLength(1)
    expect(messages(life({ born: [{ value: '1963-99-99' }] }))).toHaveLength(1)
    expect(messages(life({ born: [{ value: '1888/..' }] }))).toHaveLength(1)
  })

  it('are checked: days that exist, the death after the birth', () => {
    const found = (fields: object) => checkConsistency(life(fields)).map((i) => `${i.path}: ${i.message}`)
    expect(found({ born: [{ value: '1888-02-30' }] })).toEqual(['/born/0/value: not a date'])
    expect(found({ born: [{ value: '1888' }], died: [{ value: '1887-12' }] })).toEqual(['/died: the death is before the birth'])
    expect(found({ born: [{ value: '188X' }], died: [{ value: '1885' }] })).toEqual([])
    expect(found({ name: [{ value: 'Meier', period: '1910/1900' }] })).toEqual(['/name/0/period: the period ends before it begins'])
  })
})
