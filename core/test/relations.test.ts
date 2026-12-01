import { describe, expect, it } from 'vitest'
import { checkConsistency, checkRefs, refsOf } from '../src/consistency.js'
import { indexEntry } from '../src/index-build.js'
import { parsePeriod, periodProblem, periodStart, periodText } from '../src/period.js'
import { KINDS, kindsFor, relationLabel, relationProblems } from '../src/relations.js'
import { validateEntry } from '../src/schema.js'
import { replaceIdsAt } from '../src/yaml/patch.js'
import { readObject } from '../src/yaml/read.js'

const person = (relations: unknown[]) => ({ id: 'andreas-koch', type: 'person', name: 'Andreas Koch', relations })
const messages = (data: unknown) => validateEntry(data).map((i) => `${i.path}: ${i.message}`)
const problems = (data: ReturnType<typeof person>) => checkConsistency(data).map((i) => `${i.path}: ${i.message}`)

describe('the kinds of relations', () => {
  it('say where they stand and what they take', () => {
    expect(KINDS.mayor).toMatchObject({ label: 'Bürgermeister:in', on: ['person'], with: { label: 'Ort', ref: ['place'] }, period: true })
    expect(KINDS.pub.with).toBeUndefined()
    expect(kindsFor('organization').map(([key]) => key)).toEqual(expect.arrayContaining(['seat']))
    expect(kindsFor('event').map(([key]) => key)).not.toContain('mayor')
  })

  it('are read as words: the label of the kind, or the free text', () => {
    expect(relationLabel({ kind: 'mayor' })).toBe('Bürgermeister:in')
    expect(relationLabel({ kind: 'mayor' }, { gender: 'female' })).toBe('Bürgermeisterin')
    expect(relationLabel({ kind: 'mayor' }, { gender: 'male' })).toBe('Bürgermeister')
    expect(relationLabel({ kind: 'member' }, { gender: 'female' })).toBe('Mitglied')
    expect(relationLabel({ role: 'Küster' })).toBe('Küster')
  })
})

describe('relations', () => {
  it('are valid with a kind or a role, a counterpart, a period and sources', () => {
    expect(messages(person([{ kind: 'mayor', with: 'schnackenburg', period: '2005/2012', sources: ['chronik'], note: 'gewählt 2005' }]))).toEqual([])
    expect(messages(person([{ role: 'Küster', with: 'kirche', period: '/1989' }]))).toEqual([])
    expect(messages({ id: 'kneipe', type: 'place', name: 'Kneipe', relations: [{ kind: 'pub', period: '/1989' }] })).toEqual([])
    for (const period of ['1963', '1963-07', '196X', '1963?', '1963~', '2022/', '/1970', '1960/1969', '1923?/1930~']) expect(messages(person([{ kind: 'member', with: 'stadtrat', period }])), period).toEqual([])
  })

  it('know the kinds of the catalog, and nothing else', () => {
    expect(messages(person([{ kind: 'king', with: 'schnackenburg' }])).join()).toMatch(/must be one of/)
    expect(messages(person([{ kind: 'mayor', with: 'schnackenburg', since: '2005' }]))).toEqual(['/relations/0/since: unknown field "since"'])
  })

  it('refuse a period that is not one', () => {
    for (const period of ['/', '2005-2012', 'seit 2022', '20050', '2005//2012']) expect(messages(person([{ role: 'x', period }])).length, period).toBeGreaterThan(0)
  })

  it('need a kind or a role, one of them', () => {
    expect(problems(person([{ with: 'schnackenburg' }]))).toEqual(['/relations/0/kind: a relation needs a kind or a role'])
    expect(problems(person([{ kind: 'mayor', role: 'Bürgermeister', with: 'schnackenburg' }]))).toEqual(['/relations/0/role: a relation has a kind or a role, not both'])
  })

  it('need what the kind needs: where it stands, the counterpart, the text', () => {
    expect(problems(person([{ kind: 'seat', with: 'schnackenburg' }]))).toEqual(['/relations/0/kind: Sitz does not stand at a Person'])
    expect(problems(person([{ kind: 'mayor' }]))).toEqual(['/relations/0/with: Bürgermeister:in needs a counterpart (Ort)'])
    expect(relationProblems('place', { kind: 'pub', with: 'x' })).toEqual([{ part: 'with', message: 'Kneipe takes no counterpart' }])
  })

  it('refer to the counterpart and to the sources', () => {
    const data = person([{ kind: 'mayor', with: 'schnackenburg', sources: ['chronik', 'protokoll'] }, { role: 'Küster' }, { kind: 'member', with: 'stadtrat' }])
    expect(refsOf(data)).toEqual(['schnackenburg', 'chronik', 'protokoll', 'stadtrat'])
  })

  it('must lead to entries of the right type, the kind decides which', () => {
    const all: Record<string, { type: string }> = { schnackenburg: { type: 'place' }, stadtrat: { type: 'organization' }, chronik: { type: 'content' }, foto: { type: 'object' }, koch: { type: 'person' } }
    const lookup = (id: string) => all[id]
    expect(checkRefs(person([{ kind: 'mayor', with: 'schnackenburg', sources: ['chronik', 'foto'] }]), lookup)).toEqual([])
    expect(checkRefs(person([{ role: 'x', with: 'nirgends' }, { role: 'x', with: 'chronik' }, { role: 'x', with: 'koch', sources: ['schnackenburg'] }]), lookup).map((i) => i.path)).toEqual(['/relations/0/with', '/relations/1/with', '/relations/2/sources/0'])
    expect(checkRefs(person([{ kind: 'mayor', with: 'stadtrat' }]), lookup)).toEqual([{ path: '/relations/0/with', message: '"stadtrat" is a organization; allowed here: place' }])
  })

  it('are checked for a period that ends before it begins and for a relation with itself', () => {
    expect(problems(person([{ role: 'x', period: '2012/2005' }]))).toEqual(['/relations/0/period: the period ends before it begins'])
    expect(problems(person([{ kind: 'partner', with: 'andreas-koch' }]))).toEqual(['/relations/0/with: an entry cannot have a relation with itself'])
    expect(problems(person([{ role: 'x', period: '2005/2012' }, { role: 'x', period: '2022/' }, { role: 'x', period: '/1970' }]))).toEqual([])
  })

  it('give the index the counterparts', () => {
    const text = 'id: andreas-koch\ntype: person\nname: Andreas Koch\nrelations:\n  - kind: mayor\n    with: schnackenburg\n  - kind: member\n    with: stadtrat\n  - role: Küster\n'
    const line = indexEntry({ path: 'entities/people/andreas-koch.yaml', text }, 'x')
    expect(line?.refs).toEqual(['schnackenburg', 'stadtrat'])
    expect(line?.relates).toEqual(['schnackenburg', 'stadtrat'])
  })

  it('follow a renamed entry in the text, and change nothing else', () => {
    const text = '# Koch\nid: andreas-koch\ntype: person\nname: Andreas Koch\nrelations:\n  - kind: mayor\n    with: schnackenburg  # Ort\n    sources: [chronik, protokoll]\n  - kind: member\n    with: stadtrat\n'
    const ids = new Map([['schnackenburg', 'schnackenburg-elbe'], ['protokoll', 'protokoll-1']])
    let result = text
    for (const [i, part] of [[0, 'with'], [0, 'sources'], [1, 'with']] as const) result = replaceIdsAt(result, ['relations', i, part], ids)
    expect(result).toBe(text.replace('with: schnackenburg ', 'with: schnackenburg-elbe ').replace('protokoll]', 'protokoll-1]'))
    expect(readObject(result)?.relations).toEqual([{ kind: 'mayor', with: 'schnackenburg-elbe', sources: ['chronik', 'protokoll-1'] }, { kind: 'member', with: 'stadtrat' }])
  })
})

describe('a period', () => {
  it('is written for people', () => {
    expect(periodText('2005/2012')).toBe('2005–2012')
    expect(periodText('2022/')).toBe('seit 2022')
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
    expect(parsePeriod('/')).toBeUndefined()
  })

  it('ends before it begins', () => {
    expect(periodProblem('2012/2005')).toMatch(/before/)
    expect(periodProblem('2005/2012')).toBeUndefined()
    expect(periodProblem('2005/')).toBeUndefined()
  })
})

describe('the kind of place a relation takes', () => {
  const lookup = (id: string) => ({ gartenstrasse: { type: 'place', kind: 'street' }, gummern: { type: 'place', kind: 'locality' }, unbekannt: { type: 'place' } } as Record<string, { type: string; kind?: string }>)[id]
  const mayor = (id: string) => ({ type: 'person', id: 'x', name: 'X', relations: [{ kind: 'mayor', with: id }] })
  it('lets a locality, and a place without a kind, be the counterpart of a mayor, but not a street', async () => {
    const { checkRefs } = await import('../src/consistency.js')
    expect(checkRefs(mayor('gummern'), lookup)).toEqual([])
    expect(checkRefs(mayor('unbekannt'), lookup)).toEqual([])
    expect(checkRefs(mayor('gartenstrasse'), lookup).map((i) => i.path)).toEqual(['/relations/0/with'])
  })
})

describe('reading a period as people write it', () => {
  it('turns what is typed into EDTF', async () => {
    const { readPeriod } = await import('../src/period.js')
    const cases: Record<string, string | undefined> = {
      '2022 bis heute': '2022/', 'seit 2022': '2022/', 'ab 2022': '2022/', 'bis 1970': '/1970', '2005–2012': '2005/2012', '2005-2012': '2005/2012', '2005 - 2012': '2005/2012',
      '2005 bis 2012': '2005/2012', '2022-heute': '2022/', '1970er': '197X', '20. Jahrhundert': '19XX', 'Juli 1963': '1963-07', '14.7.1963': '1963-07-14', 'um 1923': '1923~', '1923?': '1923?',
      '2005/2012': '2005/2012', '1963-07': '1963-07', '2022': '2022', seit: undefined, 'heute': undefined, 'seit gestern': undefined, '': undefined,
    }
    for (const [text, edtf] of Object.entries(cases)) expect([text, readPeriod(text)]).toEqual([text, edtf])
  })

  it('reads what it shows', async () => {
    const { readPeriod, periodText } = await import('../src/period.js')
    for (const edtf of ['2005/2012', '2022/', '/1970', '197X', '19XX', '1963-07', '1963-07-14', '1923~', '1923?', '1923%', '2022']) expect([edtf, readPeriod(periodText(edtf))]).toEqual([edtf, edtf])
  })
})
