import { describe, expect, it } from 'vitest'
import { checkRefs, entryPath, indexEntry, isStoredPath, readObject, settleAccount, validateRepo } from '../src/index.js'
import { sqliteRows } from '../src/sqlite-rows.js'

const ID = '01m9xqdttng9a1jjwyc2tqchqk'
const PERSON = '01m9xqdttng9a1jjwyc2tqchqa'
const OTHER = '01m9xqdttng9a1jjwyc2tqchqb'
const account = (fields: string) => `id: ${ID}\ntype: account\n${fields}`
const file = (fields: string) => ({ path: entryPath('account', ID), text: account(fields) })
const person = (id: string) => ({ path: entryPath('person', id), text: `id: ${id}\ntype: person\nname:\n  - value: Anna Müller\n` })

describe('an account', () => {
  it('lies in a folder of its own, and names the person it belongs to', () => {
    expect(entryPath('account', ID)).toBe(`accounts/q/k/${ID}.yaml`)
    expect(isStoredPath(entryPath('account', ID))).toBe(true)
    expect(validateRepo([file(`name: Anna\nhandle: anna\nperson: ${PERSON}\n`), person(PERSON)])).toEqual([])
    expect(indexEntry(file(`name: Anna\nhandle: anna\nperson: ${PERSON}\n`), 's')).toMatchObject({ type: 'account', handle: 'anna', person: PERSON })
  })
  it('is connected with a person only, and a person has no handle', () => {
    const place = () => ({ type: 'place', path: 'x' })
    expect(checkRefs(readObject(account(`name: Anna\nperson: ${PERSON}\n`)), place)).toHaveLength(1)
    const found = validateRepo([{ ...person(PERSON), text: `${person(PERSON).text}handle: anna\n` }])
    expect(found.flatMap((p) => p.issues).some((i) => !i.warning)).toBe(true)
  })
  it('may have uploaded a picture', () => {
    expect(checkRefs({ id: PERSON, type: 'object', kind: 'image', uploaded_by: ID }, () => ({ type: 'account', path: 'x' }))).toEqual([])
  })
  it('does not publish whom it does not belong to', () => {
    const rows = sqliteRows([file(`name: Anna\nhandle: anna\nperson: ${PERSON}\nother_persons: [${OTHER}]\n`), person(PERSON), person(OTHER)])
    expect(rows.refs.map((r) => r.to_id)).toEqual([PERSON])
    expect(JSON.stringify(rows)).not.toContain('other_persons')
  })
})

describe('settleAccount', () => {
  const before = account('name: Sven Fuchs\nhandle: sven-fuchs\n')
  it('keeps name and handle of the stored version, whatever is sent', () => {
    expect(readObject(settleAccount(account('name: Jemand\nhandle: other\n'), { before }))).toMatchObject({ name: 'Sven Fuchs', handle: 'sven-fuchs' })
    expect(readObject(settleAccount(account('name: Sven Fuchs\n'), { before }))?.handle).toBe('sven-fuchs')
  })
  it('leaves the connection, other types and a text that is none alone', () => {
    const connected = `${before}person: ${PERSON}\n`
    expect(settleAccount(connected, { before })).toBe(connected)
    const place = `id: ${ID}\ntype: place\nname:\n  - value: Marktplatz\n`
    expect(settleAccount(place, { before })).toBe(place)
    expect(settleAccount(': : :', { before })).toBe(': : :')
  })
})
