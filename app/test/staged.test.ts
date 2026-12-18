import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api.js'
import { FakeApi } from '../src/fake.js'
import { idOf } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'

async function started(api = new FakeApi()) {
  const ws = new Workspace(api)
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  ws.upload = async () => ({ status: 'uploaded' }) // the stand-in of the store is slow on purpose
  return ws
}
const scan = (name: string, text: string) => new File([text], name, { type: 'image/tiff' })
const settled = (ws: Workspace, count: number) => vi.waitFor(() => expect(ws.staged.filter((s) => s.registered || s.error)).toHaveLength(count), { timeout: 4000 })


describe('staged files', () => {
  it('are hashed, uploaded and put on the list one after the other, and told in one message', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.stage([scan('Brief 2.tif', 'zwei'), scan('Brief 10.tif', 'zehn'), scan('Brief 1.tif', 'eins')])
    // natural order by name, as numbered scans come
    expect(ws.staged.map((s) => s.name)).toEqual(['Brief 1.tif', 'Brief 2.tif', 'Brief 10.tif'])
    await settled(ws, 3)
    expect(ws.staged.every((s) => s.registered && s.sha256 && s.fraction === 1 && !s.object)).toBe(true)
    // the list is on the server (the Worker puts it on its branch)
    expect((await api.staged()).map((i) => i.name)).toEqual(['Brief 1.tif', 'Brief 2.tif', 'Brief 10.tif'])
    expect(ws.chat.at(-1)!.text).toBe('3 Dateien abgelegt: 3 hochgeladen')
    expect(ws.dropped).toBe(1)
  })

  it('are put on the list in one commit for the whole drop', async () => {
    const api = new FakeApi()
    const adds: number[] = []
    const change = api.changeStaged.bind(api)
    api.changeStaged = async (c) => {
      if (c.add) adds.push(c.add.length)
      return change(c)
    }
    const ws = await started(api)
    let n = 0
    ws.upload = async () => {
      await new Promise((r) => setTimeout(r, 30 * ++n)) // they are not ready at the same time
      return { status: 'uploaded' }
    }
    ws.stage([scan('a.tif', '1'), scan('b.tif', '2'), scan('c.tif', '3'), scan('d.tif', '4')])
    await settled(ws, 4)
    expect(adds).toEqual([4])
    expect(ws.chat.at(-1)!.text).toBe('4 Dateien abgelegt: 4 hochgeladen')
  })

  it('are not put in twice: the same file is told as there already', async () => {
    const ws = await started()
    ws.stage([scan('a.tif', 'gleich')])
    await settled(ws, 1)
    ws.stage([scan('kopie.tif', 'gleich'), scan('b.tif', 'anders')])
    await settled(ws, 2)
    expect(ws.staged.map((s) => s.name)).toEqual(['a.tif', 'b.tif'])
    expect(ws.chat.at(-1)!.text).toBe('2 Dateien abgelegt: 1 hochgeladen, 1 schon vorhanden')
  })

  it('come back after the page is loaded again, with their objects', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.stage([scan('a.tif', 'eins')])
    await settled(ws, 1)
    ws.assignStaged([ws.staged[0].id], '01OBJECT')
    await vi.waitFor(async () => expect((await api.staged())[0].object).toBe('01OBJECT'), { timeout: 4000 })
    const again = await started(api)
    await vi.waitFor(() => expect(again.staged).toHaveLength(1))
    expect(again.staged[0]).toMatchObject({ name: 'a.tif', object: '01OBJECT' })
    // its object is not known here (it was never saved): the file is free again, but not picked: the chat is not about it
    expect(again.free.map((s) => s.name)).toEqual(['a.tif'])
    expect(again.stagedTarget).toEqual([])
  })

  it('are taken off the list when they are taken out', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.stage([scan('a.tif', 'eins'), scan('b.tif', 'zwei')])
    await settled(ws, 2)
    ws.unstage([ws.staged[0].id])
    expect(ws.staged.map((s) => s.name)).toEqual(['b.tif'])
    await vi.waitFor(async () => expect((await api.staged()).map((i) => i.name)).toEqual(['b.tif']), { timeout: 4000 })
  })

  it('tell what went wrong with one file, and go on with the others', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.stage([scan('a.tif', 'eins'), new File(['x'], 'ohne-endung')])
    await settled(ws, 2)
    expect(ws.staged.find((s) => s.name === 'ohne-endung')!.error).toMatch(/Dateiendung/)
    expect(ws.staged.find((s) => s.name === 'a.tif')!.registered).toBe(true)
    expect(ws.chat.at(-1)!.text).toBe('2 Dateien abgelegt: 1 hochgeladen, 1 fehlgeschlagen')
  })

  it('do not count as done when the list could not be saved', async () => {
    const api = new FakeApi()
    api.changeStaged = async () => {
      throw new ApiError('Der Server ist nicht erreichbar.', 502)
    }
    const ws = await started(api)
    ws.stage([scan('a.tif', 'eins')])
    await settled(ws, 1)
    expect(ws.staged[0].registered).toBeFalsy()
    expect(ws.staged[0].error).toMatch(/nicht erreichbar/)
  })

  it('go into the files of an object, which then has them', async () => {
    const ws = await started()
    ws.stage([scan('a.tif', 'eins')])
    await settled(ws, 1)
    ws.create('object', 'Brief', undefined, { kind: 'image' })
    const path = ws.selectedPath!
    const done = ws.attachStaged(path, [ws.staged[0].id])
    expect(done.problems).toEqual([])
    expect((ws.entries.find((e) => e.path === path)!.data!.files as unknown[]).length).toBe(1)
    expect(ws.staged[0].object).toBeDefined()
  })

  it('leave the pane when an object has them, and the list when that is saved', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.stage([scan('a.tif', 'eins'), scan('b.tif', 'zwei')])
    await settled(ws, 2)
    ws.create('object', 'Brief', undefined, { kind: 'image' })
    ws.attachStaged(ws.selectedPath!, [ws.staged[0].id])
    expect(ws.listed.map((s) => s.name)).toEqual(['b.tif'])
    await vi.waitFor(async () => expect((await api.staged()).find((i) => i.name === 'a.tif')?.object).toBeDefined(), { timeout: 4000 })
    expect(await ws.finish()).toBe(true)
    await vi.waitFor(async () => expect((await api.staged()).map((i) => i.name)).toEqual(['b.tif']), { timeout: 4000 })
    expect(ws.staged.map((s) => s.name)).toEqual(['b.tif'])
  })

  it('are free again when their object is gone', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.stage([scan('a.tif', 'eins')])
    await settled(ws, 1)
    ws.assignStaged([ws.staged[0].id], '01GONE')
    expect(ws.listed).toHaveLength(1)
    // the chat sees it, and it can be taken out
    expect(ws.stagedTarget.map((s) => s.name)).toEqual(['a.tif'])
    await vi.waitFor(async () => expect((await api.staged())[0].object).toBe('01GONE'), { timeout: 4000 })
    ws.unstage([ws.staged[0].id])
    expect(ws.staged).toEqual([])
    await vi.waitFor(async () => expect(await api.staged()).toEqual([]), { timeout: 4000 })
  })

  it('are what a message is about: the picked ones, or the ones without an object', async () => {
    const ws = await started()
    ws.stage([scan('a.tif', 'eins'), scan('b.tif', 'zwei'), scan('c.tif', 'drei')])
    await settled(ws, 3)
    ws.create('object', 'Brief', undefined, { kind: 'image' })
    ws.assignStaged([ws.staged[0].id], idOf(ws.entries.find((e) => e.path === ws.selectedPath)!))
    expect(ws.stagedTarget.map((s) => s.name)).toEqual(['b.tif', 'c.tif'])
    ws.pick(ws.staged[2].id)
    expect(ws.stagedTarget.map((s) => s.name)).toEqual(['c.tif'])
    ws.pick(ws.staged[0].id, { range: true })
    expect(ws.picked).toHaveLength(3)
    ws.pick(ws.staged[1].id, { toggle: true })
    expect(ws.picked).toHaveLength(2)
  })

  it('a failed upload is tried again by hand and then counts as uploaded', async () => {
    const ws = await started()
    let fail = true
    ws.upload = async () => {
      if (fail) throw new Error('Der Speicher ist nicht erreichbar.')
      return { status: 'uploaded' }
    }
    ws.stage([scan('a.tif', 'eins'), scan('b.tif', 'zwei')])
    await vi.waitFor(() => expect(ws.chat.at(-1)!.text).toMatch(/2 fehlgeschlagen/))
    fail = false
    ws.retryStaged(ws.staged[0].id)
    await vi.waitFor(() => expect(ws.chat.at(-1)!.text).toBe('2 Dateien abgelegt: 1 hochgeladen, 1 fehlgeschlagen'))
    expect(ws.staged[0].error).toBeUndefined()
    expect(ws.staged[0].registered).toBe(true)
  })
})
