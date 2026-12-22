import { describe, expect, it } from 'vitest'
import { entryPath, readObject } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { idOf, makeStub, samePersonNames } from '../src/logic.js'
import { uid } from './ids.js'

const ACCOUNT = uid('konto-anna')
const PERSONS = [uid('anna-eins'), uid('anna-zwei')].sort() as [string, string]
const NOBODY = uid('konto-quatsch')
const path = entryPath('account', ACCOUNT)
const account = (id: string, name: string, more = '') => ({ [entryPath('account', id)]: `id: ${id}\ntype: account\nname: ${name}\nhandle: ${name.toLowerCase().replace(/ /g, '-')}\n${more}` })
const person = (id: string, name: string) => ({ [entryPath('person', id)]: `id: ${id}\ntype: person\nname:\n  - value: ${name}\n` })

async function started(seed: Record<string, string>) {
  const ws = new Workspace(new FakeApi(seed))
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  return ws
}
const pairs = (ws: Workspace) => ws.accountMatches.map((m) => [idOf(m.account), idOf(m.person)])
const stored = (ws: Workspace) => readObject(ws.entries.find((e) => e.path === path)!.text)!

describe('names of people', () => {
  it.each([
    ['Sven Fuchs', 'sven fuchs', true],
    ['Fuchs, Sven', 'Sven Fuchs', true],
    ['Anna Müller', 'Anna Mueller', true],
    ['Anna Müller', 'Anna Maria Müller', true],
    ['Jan Meyer', 'Jan Meier', true],
    ['Anna Müller', 'Anna Schmidt', false],
    ['Hans Schmidt', 'Jens Schmidt', false],
    ['Anna', 'Anna Müller', false],
    ['Quatsch', 'Quatsch', false],
  ])('%s, %s: %s', (a, b, same) => {
    expect(samePersonNames(a, b)).toBe(same)
    expect(samePersonNames(b, a)).toBe(same)
  })
})

describe('an account and the persons of the team', () => {
  const seed = { ...account(ACCOUNT, 'Anna Müller'), ...account(NOBODY, 'Käpt n Blaubär'), ...person(PERSONS[0], 'Anna Maria Müller'), ...person(PERSONS[1], 'Anna Müller') }

  it('is asked about with the person of the same name first; one like nobody is no problem; an account is never a duplicate', async () => {
    const ws = await started(seed)
    expect(pairs(ws)).toEqual([[ACCOUNT, PERSONS[1]]])
    expect(ws.duplicateGroups).toEqual([])
  })

  it('is connected: the account names the person, the person stays as it is, nothing is deleted', async () => {
    const ws = await started(seed)
    const before = ws.entries.length
    expect(await ws.connectAccount(path, PERSONS[1])).toBe(true)
    expect(stored(ws)).toMatchObject({ name: 'Anna Müller', person: PERSONS[1] })
    expect(ws.entries).toHaveLength(before)
    expect(ws.changes.map((c) => c.entry.path)).toEqual([path])
    expect(pairs(ws)).toEqual([])
  })

  it('is somebody else: the next one is asked, then nobody, also when only the index is known', async () => {
    const ws = await started(seed)
    await ws.distinguishAccount(path, PERSONS[1])
    expect(pairs(ws)).toEqual([[ACCOUNT, PERSONS[0]]])
    await ws.distinguishAccount(path, PERSONS[0])
    expect(pairs(ws)).toEqual([])
    expect(stored(ws).other_persons).toEqual([PERSONS[1], PERSONS[0]])
    expect(stored(ws).person).toBeUndefined()
    const again = await started({ ...seed, [path]: ws.entries.find((e) => e.path === path)!.text })
    expect(pairs(again)).toEqual([])
  })

  it('stays connected when the person is merged into another one', async () => {
    const ws = await started({ ...account(ACCOUNT, 'Anna Müller', `person: ${PERSONS[0]}\n`), ...person(PERSONS[0], 'Anna Müller'), ...person(PERSONS[1], 'Anna Müller') })
    expect(await ws.mergeInto(entryPath('person', PERSONS[1]), [entryPath('person', PERSONS[0])])).toBe(true)
    expect(stored(ws).person).toBe(PERSONS[1])
  })

  it('knows the person from the index', () => {
    expect(makeStub({ path, sha: 's', id: ACCOUNT, type: 'account', title: 'Anna', handle: 'anna', person: PERSONS[0] }).data).toMatchObject({ handle: 'anna', person: PERSONS[0] })
  })
})
