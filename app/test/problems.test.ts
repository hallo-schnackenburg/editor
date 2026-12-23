// A reference that leads nowhere is a problem to resolve, not a reason to refuse anything.
import { describe, expect, it } from 'vitest'
import { entryPath } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { ID } from './ids.js'

const GHOST = '01kb4z8m3q7xv2n5r6t9c0gh05'
const NEWS = '01kb4z8m3q7xv2n5r6t9c0zz98'
const PATH_NEWS = entryPath('content', NEWS)

async function started(withGhost: boolean) {
  const api = new FakeApi()
  if (withGhost) {
    const text = `id: ${NEWS}\ntype: content:news\ntitle: Mit fehlendem Autor\nauthor:\n  - value: ${GHOST}\n  - value: ${ID.erika}\npublished_at: 2026-12-18T15:00:00+01:00\ntext:\n  body: |\n    Text.\n`
    ;(api as unknown as { main: Map<string, string> }).main.set(PATH_NEWS, text)
  }
  const ws = new Workspace(api)
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  return ws
}

describe('references that lead nowhere', () => {
  it('are none in the examples', async () => {
    expect((await started(false)).danglingRefs).toEqual([])
  })

  it('are listed by the id they name, with the entries that refer to it', async () => {
    const ws = await started(true)
    expect(ws.danglingRefs.map((p) => [p.id, p.referrers.map((e) => e.path)])).toEqual([[GHOST, [PATH_NEWS]]])
  })

  it('are taken out of the entries on request, and nothing else is changed', async () => {
    const ws = await started(true)
    expect(await ws.dropReference(GHOST)).toBe(true)
    expect(ws.danglingRefs).toEqual([])
    const news = ws.entries.find((e) => e.path === PATH_NEWS)!
    expect(news.text).not.toContain(GHOST)
    expect(news.text).toContain(ID.erika)
  })
})
