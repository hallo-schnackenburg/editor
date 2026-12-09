import { describe, expect, it, vi } from 'vitest'
import { entryPath } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { titleOf, typeOf } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'
import { uid } from './ids.js'

const EVENT = uid('jhv')
const FOLDER = uid('neuigkeiten')
const PATH = entryPath('event', EVENT)
const seed = {
  [PATH]: `id: ${EVENT}\ntype: event\nname: JHV\ndates:\n  - start: 2099-01-29T18:00\n`,
  [entryPath('folder', FOLDER)]: `id: ${FOLDER}\ntype: folder\nof: content\nname: Neuigkeiten\n`,
}

async function started() {
  const ws = new Workspace(new FakeApi(seed))
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  await ws.select(PATH)
  return ws
}
const news = (ws: Workspace) => ws.entries.filter((e) => typeOf(e) === 'content')

describe('news for a change to an event', () => {
  it('asks when a date moves, and makes the news item in the folder when the answer is yes', async () => {
    const ws = await started()
    ws.edit(ws.selected!.text.replace('2099-01-29T18:00', '2099-01-30T18:00'))
    const done = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    expect(ws.newsOffer!.lines[0]).toMatch(/^JHV findet nicht am .*29\. Januar 2099, 18:00 Uhr statt, sondern am .*30\. Januar 2099, 18:00 Uhr\.$/)
    ws.newsOffer!.answer(true)
    expect(await done).toBe(true)
    const [made] = news(ws)
    expect(titleOf(made)).toBe('JHV wurde verschoben')
    expect(made.data?.parent).toBe(FOLDER)
    expect(made.data?.about).toEqual([EVENT])
    expect(typeof made.data?.published).toBe('string')
    expect((made.data?.text as { body: string }).body).toContain('~~')
    expect(ws.selectedPath).toBe(made.path)
    expect(ws.newsOffer).toBeUndefined()
  })

  it('makes nothing when the answer is no, and does not ask again for the same change', async () => {
    const ws = await started()
    ws.edit(ws.selected!.text.replace('2099-01-29T18:00', '2099-01-30T18:00'))
    const done = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    ws.newsOffer!.answer(false)
    expect(await done).toBe(true)
    expect(news(ws)).toEqual([])
    await ws.select(PATH)
    ws.edit(ws.selected!.text.replace('name: JHV', 'name: JHV 2'))
    expect(await ws.finish()).toBe(true)
    expect(ws.newsOffer).toBeUndefined()
  })

  it('does not make the same news twice, but asks again when it was deleted', async () => {
    const ws = await started()
    ws.edit(ws.selected!.text.replace('2099-01-29T18:00', '2099-01-30T18:00'))
    const first = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    ws.newsOffer!.answer(true)
    await first
    expect(news(ws)).toHaveLength(1)

    await ws.select(PATH)
    ws.edit(ws.selected!.text.replace('start: 2099-01-30T18:00', 'start: 2099-01-30T18:00\n    note: Saal'))
    expect(await ws.finish()).toBe(true)
    expect(ws.newsOffer).toBeUndefined()
    expect(news(ws)).toHaveLength(1)

    ws.entries = ws.entries.filter((e) => typeOf(e) !== 'content')
    await ws.select(PATH)
    ws.edit(ws.selected!.text.replace('note: Saal', 'note: Halle'))
    const again = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    ws.newsOffer!.answer(false)
    await again
    expect(news(ws)).toEqual([])
  })

  it('asks for a cancelled date, and not for a change that is no news', async () => {
    const quiet = await started()
    quiet.edit(quiet.selected!.text.replace('name: JHV', 'name: JHV 2'))
    expect(await quiet.finish()).toBe(true)
    expect(quiet.newsOffer).toBeUndefined()

    const ws = await started()
    ws.edit(ws.selected!.text.replace('  - start: 2099-01-29T18:00', '  - start: 2099-01-29T18:00\n    cancelled: true'))
    const done = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    expect(ws.newsOffer!.lines[0]).toContain('entfällt')
    ws.newsOffer!.answer(false)
    await done
  })
})
