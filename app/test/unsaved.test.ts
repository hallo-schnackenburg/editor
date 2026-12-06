// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { PATH } from './ids.js'

const KEY = 'contents-editor:unsaved'

async function started(api: FakeApi) {
  const ws = new Workspace(api)
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  return ws
}

describe('texts that are typed and not saved', () => {
  beforeEach(() => localStorage.clear())

  it('are kept in the browser and come back (and are saved) after the page is loaded again', async () => {
    const api = new FakeApi()
    const first = await started(api)
    await first.select(PATH.erika)
    first.edit(first.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    first.rememberUnsaved()
    expect(JSON.parse(localStorage.getItem(KEY)!).writes.map((w: { path: string }) => w.path)).toEqual([PATH.erika])

    const second = await started(api)
    await second.ensure([PATH.erika])
    expect(second.entries.find((e) => e.path === PATH.erika)!.text).toContain('Erika M.')
    await second.sync()
    expect(second.dirty).toEqual([])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('are not kept once they are saved', async () => {
    const ws = await started(new FakeApi())
    await ws.select(PATH.erika)
    ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    ws.rememberUnsaved()
    expect(localStorage.getItem(KEY)).not.toBeNull()
    await ws.sync()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('are not put over an entry that somebody else changed meanwhile', async () => {
    const api = new FakeApi()
    const first = await started(api)
    await first.select(PATH.erika)
    first.edit(first.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    first.rememberUnsaved()
    const kept = JSON.parse(localStorage.getItem(KEY)!)
    kept.writes[0].from = 'something else\n'
    localStorage.setItem(KEY, JSON.stringify(kept))

    const second = await started(api)
    await second.ensure([PATH.erika])
    expect(second.entries.find((e) => e.path === PATH.erika)!.text).not.toContain('Erika M.')
    expect(second.journal.entries.some((e) => e.text.includes('nicht wiederhergestellt'))).toBe(true)
  })

  it('of somebody else are left alone', async () => {
    const api = new FakeApi()
    const first = await started(api)
    await first.select(PATH.erika)
    first.edit(first.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    first.rememberUnsaved()
    const kept = JSON.parse(localStorage.getItem(KEY)!)
    localStorage.setItem(KEY, JSON.stringify({ ...kept, login: 'other' }))
    const second = await started(api)
    await second.ensure([PATH.erika])
    expect(second.entries.find((e) => e.path === PATH.erika)!.text).not.toContain('Erika M.')
  })
})
