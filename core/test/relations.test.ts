import { describe, expect, it } from 'vitest'
import { checkConsistency, checkRefs, refsOf } from '../src/consistency.js'
import { indexEntry } from '../src/index-build.js'
import { parsePeriod, periodProblem, periodStart, periodText, readPeriod } from '../src/period.js'
import { KINDS, adviseRelations, derivedRelations, kindsFor, relationLabel, relationProblems } from '../src/relations.js'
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
    expect(KINDS.teacher).toMatchObject({ label: 'Lehrer:in', on: ['person'], with: { label: 'Schule', ref: ['organization'] }, period: true })
    expect(kindsFor('organization').map(([key]) => key)).toEqual(expect.arrayContaining(['seat']))
    expect(kindsFor('event').map(([key]) => key)).not.toContain('teacher')
  })

  it('are read as words: the label of the kind, or the free text', () => {
    expect(relationLabel({ kind: 'teacher' })).toBe('Lehrer:in')
    expect(relationLabel({ kind: 'teacher' }, { gender: 'female' })).toBe('Lehrerin')
    expect(relationLabel({ kind: 'teacher' }, { gender: 'male' })).toBe('Lehrer')
    expect(relationLabel({ kind: 'member' }, { gender: 'female' })).toBe('Mitglied')
    expect(relationLabel({ role: 'Küster' })).toBe('Küster')
  })
})

describe('relations', () => {
  it('are valid with a kind or a role, a counterpart, a period and sources', () => {
    expect(messages(person([{ kind: 'office', name: 'Bürgermeister', with: U['schnackenburg'], period: '2005/2012', sources: ['chronik'], note: 'gewählt 2005' }]))).toEqual([])
    expect(messages(person([{ role: 'Küster', with: U['kirche'], period: '/1989' }]))).toEqual([])
    expect(messages({ id: U['kneipe'], type: 'place', name: [{ value: 'Kneipe' }], relations: [{ kind: 'operated_by', with: U['stadtrat'], period: '/1989' }] })).toEqual([])
    for (const period of ['1963', '1963-07', '196X', '1963?', '1963~', '2022/..', '1923/', '/1970', '/', '1960/1969', '1923?/1930~']) expect(messages(person([{ kind: 'member', with: U['stadtrat'], period }])), period).toEqual([])
  })

  it('know the kinds of the catalog, and nothing else', () => {
    expect(messages(person([{ kind: 'king', with: U['schnackenburg'] }])).join()).toMatch(/must be one of/)
    expect(messages(person([{ kind: 'office', name: 'Bürgermeister', with: U['schnackenburg'], since: '2005' }]))).toEqual(['/relations/0/since: unknown field "since"'])
  })

  it('refuse a period that is not one', () => {
    for (const period of ['2005-2012', 'seit 2022', '20050', '2005//2012']) expect(messages(person([{ role: 'x', period }])).length, period).toBeGreaterThan(0)
  })

  it('need a kind or a role, one of them', () => {
    expect(problems(person([{ with: U['schnackenburg'] }]))).toEqual(['/relations/0/kind: a relation needs a kind or a role'])
    expect(problems(person([{ kind: 'office', name: 'Bürgermeister', role: 'Bürgermeister', with: U['schnackenburg'] }]))).toEqual(['/relations/0/role: a relation has a kind or a role, not both'])
  })

  it('need what the kind needs: where it stands, the counterpart, the text', () => {
    expect(problems(person([{ kind: 'seat', with: U['schnackenburg'] }]))).toEqual(['/relations/0/kind: Sitz does not stand at a Person'])
    expect(problems(person([{ kind: 'office', name: 'Bürgermeister' }]))).toEqual(['/relations/0/with: Amt needs a counterpart (Organisation)'])
  })

  it('refer to the counterpart and to the sources', () => {
    const data = { ...person([{ kind: 'office', name: 'Bürgermeister', with: U['schnackenburg'], sources: ['chronik'] }, { role: 'Küster' }, { kind: 'member', with: U['stadtrat'] }]), sources: { chronik: { entry: U['chronik'] }, protokoll: { entry: U['protokoll'], note: 'S. 3' }, enkelin: { text: 'Gespräch' } } }
    expect(refsOf(data)).toEqual([U['schnackenburg'], U['stadtrat'], U['chronik'], U['protokoll']])
  })

  it('must lead to entries of the right type, the kind decides which', () => {
    const all: Record<string, { type: string }> = { [U.schnackenburg]: { type: 'place' }, [U.stadtrat]: { type: 'organization' }, [U.chronik]: { type: 'content' }, [U.foto]: { type: 'object' }, [U.koch]: { type: 'person' } }
    const lookup = (id: string) => all[id]
    expect(checkRefs({ ...person([{ kind: 'office', name: 'Bürgermeister', with: U['stadtrat'] }]), sources: { a: { entry: U['chronik'] }, b: { entry: U['foto'] } } }, lookup)).toEqual([])
    expect(checkRefs({ ...person([{ role: 'x', with: U['nirgends'] }, { role: 'x', with: U['chronik'] }]), sources: { ort: { entry: U['schnackenburg'] } } }, lookup).map((i) => i.path)).toEqual(['/relations/0/with', '/relations/1/with', '/sources/ort/entry'])
    expect(checkRefs(person([{ kind: 'resident', with: U['stadtrat'] }]), lookup)).toEqual([{ path: '/relations/0/with', message: `"${U.stadtrat}" is a organization; allowed here: place` }])
  })

  it('are checked for a period that ends before it begins and for a relation with itself', () => {
    expect(problems(person([{ role: 'x', period: '2012/2005' }]))).toEqual(['/relations/0/period: the period ends before it begins'])
    expect(problems(person([{ kind: 'partner', with: U['andreas-koch'] }]))).toEqual(['/relations/0/with: an entry cannot have a relation with itself'])
    expect(problems(person([{ role: 'x', period: '2005/2012' }, { role: 'x', period: '2022/' }, { role: 'x', period: '/1970' }]))).toEqual([])
  })

  it('give the index the counterparts', () => {
    const text = `id: ${U['andreas-koch']}\ntype: person\nname:\n  - value: Andreas Koch\nrelations:\n  - kind: office\n    name: Bürgermeister\n    with: ${U['schnackenburg']}\n  - kind: member\n    with: ${U['stadtrat']}\n  - role: Küster\n`
    const line = indexEntry({ path: entryPath('person', U['andreas-koch']), text }, 'x')
    expect(line?.refs).toEqual([U['schnackenburg'], U['stadtrat']])
    expect(line?.relates).toEqual([U['schnackenburg'], U['stadtrat']])
  })

  it('follow a renamed entry in the text, and change nothing else', () => {
    const text = `# Koch\nid: ${U['andreas-koch']}\ntype: person\nname:\n  - value: Andreas Koch\nrelations:\n  - kind: office\n    name: Bürgermeister\n    with: ${U['schnackenburg']}  # Ort\n    sources: [${U['chronik']}, ${U['protokoll']}]\n  - kind: member\n    with: ${U['stadtrat']}\n`
    const ids = new Map([[U.schnackenburg, U['schnackenburg-elbe']], [U.protokoll, U['protokoll-1']]])
    let result = text
    for (const [i, part] of [[0, 'with'], [0, 'sources'], [1, 'with']] as const) result = replaceIdsAt(result, ['relations', i, part], ids)
    expect(result).toBe(text.replace(`with: ${U.schnackenburg} `, `with: ${U['schnackenburg-elbe']} `).replace(`${U.protokoll}]`, `${U['protokoll-1']}]`))
    expect(readObject(result)?.relations).toEqual([{ kind: 'office', name: 'Bürgermeister', with: U['schnackenburg-elbe'], sources: [U['chronik'], U['protokoll-1']] }, { kind: 'member', with: U['stadtrat'] }])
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

describe('the kind of place a relation takes', () => {
  const lookup = (id: string) => ({ [U.gartenstrasse]: { type: 'place', kind: 'street' }, [U.gummern]: { type: 'place', kind: 'locality' }, [U.unbekannt]: { type: 'place' } } as Record<string, { type: string; kind?: string }>)[id]
  const district = (id: string) => ({ type: 'place', id: uid('x'), name: [{ value: 'X' }], relations: [{ kind: 'part_of', with: id }] })
  it('lets a locality, and a place without a kind, be what a district is a part of, but not a street', async () => {
    const { checkRefs } = await import('../src/consistency.js')
    expect(checkRefs(district(U['gummern']), lookup)).toEqual([])
    expect(checkRefs(district(U['unbekannt']), lookup)).toEqual([])
    expect(checkRefs(district(U['gartenstrasse']), lookup).map((i) => i.path)).toEqual(['/relations/0/with'])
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

describe('relation pairs', () => {
  it('names the other side in both kinds of the catalog', () => {
    expect(KINDS.operator.inverse).toBe('operated_by')
    expect(KINDS.operated_by.inverse).toBe('operator')
  })

  it('reads a relation at its counterpart as the inverse kind', () => {
    const stored = [{ kind: 'operated_by', with: 'B', period: '2010/..' }]
    expect(derivedRelations('B', [], [{ id: 'A', relations: stored }])).toEqual([{ kind: 'operator', with: 'A', period: '2010/..' }])
    expect(derivedRelations('A', stored, [{ id: 'A', relations: stored }])).toEqual([])
    expect(derivedRelations('C', [], [{ id: 'A', relations: stored }])).toEqual([])
  })

  it('shows a relation stored at both sides once', () => {
    const own = [{ kind: 'operator', with: 'A' }]
    expect(derivedRelations('B', own, [{ id: 'A', relations: [{ kind: 'operated_by', with: 'B' }] }])).toEqual([])
  })

  it('leaves kinds without inverse alone', () => {
    expect(derivedRelations('B', [], [{ id: 'A', relations: [{ kind: 'office', name: 'Bürgermeister', with: 'B' }] }])).toEqual([])
  })

  it('warns once when both sides are stored', () => {
    const theirs = { data: { relations: [{ kind: 'operated_by', with: 'b' }] } }
    expect(adviseRelations({ id: 'b', relations: [{ kind: 'operator', with: 'a' }] }, () => theirs)).toHaveLength(1)
    expect(adviseRelations({ id: 'a', relations: [{ kind: 'operated_by', with: 'b' }] }, () => ({ data: { relations: [{ kind: 'operator', with: 'a' }] } }))).toEqual([])
    expect(adviseRelations({ id: 'b', relations: [{ kind: 'operator', with: 'a' }] }, () => ({ data: { relations: [] } }))).toEqual([])
  })
})

describe('an office', () => {
  it('is read as its title, and needs the title and a counterpart', () => {
    expect(relationLabel({ kind: 'office', name: 'Samtgemeindebürgermeister' })).toBe('Samtgemeindebürgermeister')
    expect(relationLabel({ kind: 'office' })).toBe('Amt')
    expect(relationProblems('person', { kind: 'office', with: 'x', name: 'Amtsleiter' })).toEqual([])
    expect(relationProblems('person', { kind: 'office', with: 'x', name: 'Amtsleiter', note: 'kommissarisch' })).toEqual([])
    expect(relationProblems('person', { kind: 'office', with: 'x' })).toEqual([{ part: 'name', message: 'Amt needs Bezeichnung' }])
    expect(relationProblems('person', { kind: 'office', name: 'Amtsleiter' })).toEqual([{ part: 'with', message: 'Amt needs a counterpart (Organisation)' }])
    expect(relationProblems('place', { kind: 'office', with: 'x', name: 'A' })).toHaveLength(1)
    expect(relationProblems('person', { kind: 'member', with: 'x', name: 'A' })).toEqual([{ part: 'name', message: 'Mitglied takes no name' }])
  })
})


describe('an office', () => {
  it('is at an organization, not at a place', () => {
    const lookup = (id: string) => ({ [U.stadtrat]: { type: 'organization' }, [U.gummern]: { type: 'place', kind: 'locality' } } as Record<string, { type: string; kind?: string }>)[id]
    const mayor = (id: string) => person([{ kind: 'office', name: 'Bürgermeister', with: id }])
    expect(checkRefs(mayor(U.stadtrat), lookup)).toEqual([])
    expect(checkRefs(mayor(U.gummern), lookup).map((i) => i.path)).toEqual(['/relations/0/with'])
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
