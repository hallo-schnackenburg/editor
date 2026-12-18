import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { entryPath } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { uid } from './ids.js'

const KEEP = uid('keep-place')
const GONE = uid('gone-place')
const EVENT = uid('merge-event')
const seed = {
  [entryPath('place', KEEP)]: `id: ${KEEP}\ntype: place\nkind: locality\nname: Niedersachsen\n`,
  [entryPath('place', GONE)]: `id: ${GONE}\ntype: place\nkind: locality\nname: Niedersachsen\naddress: Hannover\n`,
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
})
