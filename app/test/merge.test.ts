import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { entryPath } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { makeStub, idOf } from '../src/logic.js'
import { uid } from './ids.js'

const KEEP = uid('keep-place')
const GONE = uid('gone-place')
const EVENT = uid('merge-event')
const KIDS = [uid('kid-a'), uid('kid-b')]
const seed = {
  [entryPath('place', KEEP)]: `id: ${KEEP}\ntype: place\nkind: locality\nname: Niedersachsen\n`,
  [entryPath('place', GONE)]: `id: ${GONE}\ntype: place\nkind: locality\nname: Niedersachsen\naddress: Hannover\n`,
  [entryPath('place', KIDS[0])]: `id: ${KIDS[0]}\ntype: place\nkind: district\nname: Lüchow-Dannenberg\nparent: ${KEEP}\n`,
  [entryPath('place', KIDS[1])]: `id: ${KIDS[1]}\ntype: place\nkind: district\nname: Lüchow-Dannenberg\nparent: ${GONE}\nplaces: []\n`,
  [entryPath('event', EVENT)]: `id: ${EVENT}\ntype: event\nname: Fest\nplaces:\n  - ${GONE}\ndates:\n  - start: 2099-01-29T18:00\n`,
}

async function started() {
  const ws = new Workspace(new FakeApi(seed))
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  return ws
}

describe('merging two entries that are the same thing', () => {
  it('finds the other entry of the same type and name', async () => {
    const ws = await started()
    const keep = ws.entries.find((e) => e.path === entryPath('place', KEEP))!
    expect(ws.duplicatesOf(keep).map((e) => e.path)).toEqual([entryPath('place', GONE)])
  })

  it('lists the groups, the entry most others refer to first', async () => {
    const ws = await started()
    const groups = ws.duplicateGroups
    expect(groups).toHaveLength(1)
    expect(groups[0].map((e) => e.path)).toEqual([entryPath('place', GONE), entryPath('place', KEEP)])
    await ws.mergeInto(groups[0][0].path, [groups[0][1].path])
    expect(ws.duplicateGroups).toEqual([])
  })

  it('leads the references to the entry that stays, takes over what only the other has, and deletes the other', async () => {
    const ws = await started()
    expect(await ws.mergeInto(entryPath('place', KEEP), [entryPath('place', GONE)])).toBe(true)
    expect(ws.entries.some((e) => e.path === entryPath('place', GONE))).toBe(false)
    const event = parse(ws.entries.find((e) => e.path === entryPath('event', EVENT))!.text)
    expect(event.places).toEqual([KEEP])
    const keep = parse(ws.entries.find((e) => e.path === entryPath('place', KEEP))!.text)
    expect(keep.address).toBe('Hannover')
    expect(ws.duplicatesOf(ws.entries.find((e) => e.path === entryPath('place', KEEP))!)).toEqual([])
  })

  it('merges what was below the two as well, when it exists twice now', async () => {
    const ws = await started()
    expect(ws.duplicateGroups.map((g) => g.length)).toEqual([2])
    expect(await ws.mergeInto(entryPath('place', KEEP), [entryPath('place', GONE)])).toBe(true)
    const kids = ws.entries.filter((e) => e.path === entryPath('place', KIDS[0]) || e.path === entryPath('place', KIDS[1]))
    expect(kids).toHaveLength(1)
    expect(parse(kids[0].text).parent).toBe(KEEP)
    expect(ws.duplicateGroups).toEqual([])
  })

  it('finds a place without a place above and one below with the same address, and keeps the one that lies somewhere', async () => {
    const a = uid('haus-a')
    const b = uid('haus-b')
    const api = new FakeApi({
      [entryPath('place', KEEP)]: `id: ${KEEP}\ntype: place\nkind: locality\nname: Kapern\n`,
      [entryPath('place', a)]: `id: ${a}\ntype: place\nkind: building\nname: Dorfgemeinschaftshaus\naddress: Dorfstraße 24, 29493 Schnackenburg\n`,
      [entryPath('place', b)]: `id: ${b}\ntype: place\nkind: building\nname: Dorfgemeinschaftshaus\naddress: Dorfstraße 24, 29493 Schnackenburg\nparent: ${KEEP}\n`,
    })
    const ws = new Workspace(api)
    ws.mirror = false
    ws.bundleFrom = 0
    await ws.start()
    ws.stopLive()
    expect(ws.duplicateGroups.map((g) => g.map((e) => idOf(e)))).toEqual([[b, a]])
  })
})

describe('a person with an account', () => {
  it('is the one that stays, also when more refers to the other one', async () => {
    const account = uid('mit-konto')
    const other = uid('ohne-konto')
    const text = uid('text')
    const ws = new Workspace(new FakeApi({
      [entryPath('person', account)]: `id: ${account}\ntype: person\nname: Anna\nhandle: anna\nprofile: true\n`,
      [entryPath('person', other)]: `id: ${other}\ntype: person\nname: Anna\n`,
      [entryPath('content', text)]: `id: ${text}\ntype: content:news\ntitle: Neues\nauthors: [${other}]\n`,
    }))
    ws.mirror = false
    ws.bundleFrom = 0
    await ws.start()
    ws.stopLive()
    expect(ws.duplicateGroups.map((g) => g.map((e) => idOf(e)))).toEqual([[account, other]])
    expect(makeStub({ path: 'x', sha: 's', id: account, type: 'person', title: 'Anna', handle: 'anna' }).data?.handle).toBe('anna')
  })
})

describe('merging, then looking at the main version and coming back', () => {
  async function merged(settle: boolean) {
    const ws = await started()
    expect(await ws.mergeInto(entryPath('place', KEEP), [entryPath('place', GONE)])).toBe(true)
    if (settle) await ws.sync()
    const branch = ws.branch
    return { ws, branch }
  }

  it('shows the merged state when the save is done', async () => {
    const { ws, branch } = await merged(true)
    expect(branch).toBeDefined()
    await ws.switchTo(undefined)
    expect(ws.duplicateGroups).toHaveLength(1)
    await ws.switchTo(branch)
    expect(ws.entries.some((e) => e.path === entryPath('place', GONE))).toBe(false)
    expect(ws.duplicateGroups).toEqual([])
  })

  it('shows the merged state at once, without waiting for the save', async () => {
    const { ws, branch } = await merged(false)
    await ws.switchTo(undefined)
    await ws.switchTo(branch ?? ws.branch)
    expect(ws.entries.some((e) => e.path === entryPath('place', GONE))).toBe(false)
    expect(ws.duplicateGroups).toEqual([])
  })
})

describe('merging on a Fassung that already exists', () => {
  it('is still merged after looking at the main version and coming back', async () => {
    const ws = await started()
    await ws.select(entryPath('place', KEEP))
    ws.edit(ws.selected!.text + 'address: Hannover\n')
    expect(await ws.finish()).toBe(true)
    const branch = ws.branch!
    expect(branch).toBeDefined()
    expect(await ws.mergeInto(entryPath('place', KEEP), [entryPath('place', GONE)])).toBe(true)
    await ws.switchTo(undefined)
    expect(ws.duplicateGroups).toHaveLength(1)
    await ws.switchTo(branch)
    expect(ws.entries.some((e) => e.path === entryPath('place', GONE))).toBe(false)
    expect(ws.duplicateGroups).toEqual([])
    await new Promise((r) => setTimeout(r, 50))
    expect(ws.duplicateGroups).toEqual([])
  })
})

describe('an index that still shows the old state after a save', () => {
  it('does not bring back an entry that was just merged away', async () => {
    const api = new FakeApi(seed)
    const ws = new Workspace(api)
    ws.mirror = false
    ws.bundleFrom = 0
    await ws.start()
    ws.stopLive()
    expect(await ws.mergeInto(entryPath('place', KEEP), [entryPath('place', GONE)])).toBe(true)
    await ws.sync()
    const branch = ws.branch!
    // The server answers with what the branch had before the save for a while.
    const real = api.index.bind(api)
    const old = await real(undefined)
    api.index = async (b?: string) => (b === branch ? { ...old, entries: old.entries } : real(b))
    await ws.switchTo(undefined)
    await ws.switchTo(branch)
    expect(ws.entries.some((e) => e.path === entryPath('place', GONE))).toBe(false)
    expect(ws.duplicateGroups).toEqual([])
  })
})
