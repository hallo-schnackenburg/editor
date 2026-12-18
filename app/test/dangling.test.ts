// What must not be left behind when entries go: the references to them, wherever they are (also in a group of fields such as `origin.by`), and
// also where the main version got them without this editor hearing of it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { entryPath } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { ID, PATH } from './ids.js'

async function started(api: FakeApi) {
  const ws = new Workspace(api)
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  return ws
}

const OBJECT = entryPath('object', '01kb4z8m3q7xv2n5r6t9c0d1ae')

describe('deleting an entry', () => {
  it('takes it out of a group of fields as well (origin.by), not only out of the top-level lists', async () => {
    const ws = await started(new FakeApi())
    await ws.select(PATH.erika)
    expect(await ws.remove()).toBe(true)
    const object = ws.entries.find((e) => e.path === OBJECT)!
    expect(object.text).not.toContain(ID.erika)
    expect(ws.error).toBeUndefined()
  })

  it('finds an entry that the main version got meanwhile, when no message about it reached the editor', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    // somebody's submission was accepted: a new content refers to Erika. This editor was not told.
    const news = '01kb4z8m3q7xv2n5r6t9c0zz99'
    const path = entryPath('content', news)
    const text = `id: ${news}\ntype: content:news\ntitle: Neu\nauthors:\n  - ${ID.erika}\npublished_at: 2026-12-18T15:00:00+01:00\ntext:\n  body: |\n    Text.\n`
    ;(api as unknown as { main: Map<string, string> }).main.set(path, text)
    expect(ws.entries.some((e) => e.path === path)).toBe(false)
    await ws.select(PATH.erika)
    expect(await ws.remove()).toBe(true)
    const content = ws.entries.find((e) => e.path === path)!
    expect(content).toBeDefined()
    expect(content.text).not.toContain(ID.erika)
  })
})

describe('"sofort annehmen"', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('waits for the automatic check and accepts when it is through', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.create('place', 'Alte Fähre')
    expect(await ws.finish()).toBe(true)
    api.holdChecks = 2
    const done = ws.acceptNow()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await done).toBe(true)
    expect(api.holdChecks).toBe(0)
  })
})
