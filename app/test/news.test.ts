import { describe, expect, it, vi } from 'vitest'
import { entryPath } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { makeEntry, titleOf, typeOf } from '../src/logic.js'
import type { Agent } from '../src/agent.js'
import { Workspace } from '../src/workspace.svelte.js'
import { uid } from './ids.js'

const EVENT = uid('jhv')
const FOLDER = uid('neuigkeiten')
const PATH = entryPath('event', EVENT)
const seed = {
  [PATH]: `id: ${EVENT}\ntype: event\nname:\n  - value: JHV\ndates:\n  - start: 2099-01-29T18:00\n`,
  [entryPath('folder', FOLDER)]: `id: ${FOLDER}\ntype: folder\nof: content\nname: Neuigkeiten\n`,
}

async function started(agent?: Agent) {
  const ws = new Workspace(new FakeApi(seed), agent)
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
    expect(titleOf(made)).toBe('Termin verschoben: JHV')
    expect(made.data?.parent).toBe(FOLDER)
    // The news item is news, and the folder it lies in became the folder of news.
    expect(made.data).toMatchObject({ type: 'content', kind: 'news' })
    expect(made.text).toContain('type: content:news')
    expect(ws.entries.find((e) => e.path === entryPath('folder', FOLDER))?.text).toContain('type: folder:news')
    expect(made.data?.about).toEqual([{ value: EVENT }])
    expect(made.data?.published_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00[+-]\d{2}:\d{2}$/)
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
    ws.edit(ws.selected!.text.replace('value: JHV', 'value: JHV 2'))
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

  it('asks for a new event with a date to come', async () => {
    const ws = await started()
    const id = uid('fruehjahrsputz')
    const path = entryPath('event', id)
    ws.entries = [...ws.entries, makeEntry(path, `id: ${id}\ntype: event\nname:\n  - value: Frühjahrsputz\ndates:\n  - start: 2099-04-03T10:00\n`)]
    await ws.select(path)
    const done = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    expect(ws.newsOffer!.lines[0]).toMatch(/^Frühjahrsputz findet statt am .*3\. April 2099 um 10:00 Uhr\.$/)
    ws.newsOffer!.answer(true)
    await done
    expect(titleOf(news(ws)[0])).toBe('Neuer Termin: Frühjahrsputz')
  })

  it('does not ask for the date of a programme item, but when it moves', async () => {
    const id = uid('tanz')
    const path = entryPath('event', id)
    const text = (start: string) => `id: ${id}\ntype: event\nname:\n  - value: Tanz\nparent: ${EVENT}\ndates:\n  - start: ${start}\n`
    const ws = await started()
    ws.entries = [...ws.entries, makeEntry(path, text('2099-01-29T20:00'))]
    await ws.select(path)
    await ws.finish()
    expect(ws.newsOffer).toBeUndefined()
    expect(news(ws)).toHaveLength(0)

    const later = new Workspace(new FakeApi({ ...seed, [path]: text('2099-01-29T20:00') }))
    later.mirror = false
    later.bundleFrom = 0
    await later.start()
    later.stopLive()
    await later.select(path)
    later.edit(text('2099-01-29T21:00'))
    const done = later.finish()
    await vi.waitFor(() => expect(later.newsOffer).toBeTruthy())
    expect(later.newsOffer!.lines[0]).toMatch(/^Tanz beginnt/)
    later.newsOffer!.answer(false)
    await done
  })

  it('puts in what a small model adds, and keeps the sentence when it changes anything else', async () => {
    const polite = { phrase: async (texts: string[]) => texts.map((t) => t.replace('JHV', 'Die JHV')) } as unknown as Agent
    const ws = await started(polite)
    ws.edit(ws.selected!.text.replace('2099-01-29T18:00', '2099-01-30T18:00'))
    const done = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    expect(ws.newsOffer!.lines[0]).toMatch(/^JHV findet nicht am /)
    ws.newsOffer!.answer(true)
    await done
    expect((news(ws)[0].data?.text as { body: string }).body).toContain('Die JHV findet nicht am')

    const wild = { phrase: async () => ['Etwas ganz anderes.'] } as unknown as Agent
    const other = await started(wild)
    other.edit(other.selected!.text.replace('2099-01-29T18:00', '2099-01-30T18:00'))
    const again = other.finish()
    await vi.waitFor(() => expect(other.newsOffer).toBeTruthy())
    other.newsOffer!.answer(true)
    await again
    expect((news(other)[0].data?.text as { body: string }).body).toContain('JHV findet nicht am')
  })

  it('saves nothing when the question is left with Abbrechen', async () => {
    const ws = await started()
    ws.edit(ws.selected!.text.replace('2099-01-29T18:00', '2099-01-30T18:00'))
    const done = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    ws.newsOffer!.answer('abort')
    expect(await done).toBe(false)
    expect(news(ws)).toEqual([])
    expect(ws.selected!.text).toContain('2099-01-30T18:00')
    expect(ws.newsOffer).toBeUndefined()
  })

  it('asks for a cancelled date, and not for a change that is no news', async () => {
    const quiet = await started()
    quiet.edit(quiet.selected!.text.replace('value: JHV', 'value: JHV 2'))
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

describe('a news item made at once (button, chat)', () => {
  it('reports the changes of the draft, and selects the same one when it is made again', async () => {
    const ws = await started()
    ws.edit(ws.selected!.text.replace('2099-01-29T18:00', '2099-01-30T18:00'))
    const answered = ws.finish()
    await vi.waitFor(() => expect(ws.newsOffer).toBeTruthy())
    ws.newsOffer!.answer(false)
    await answered
    expect(ws.newsChangesOf(ws.selected!)).toHaveLength(1)

    const first = await ws.makeNews(PATH)
    expect(titleOf(news(ws)[0])).toBe('Termin verschoben: JHV')
    expect(ws.selectedPath).toBe(first.path)
    const again = await ws.makeNews(PATH)
    expect(again.path).toBe(first.path)
    expect(news(ws)).toHaveLength(1)
  })

  it('announces the dates to come of an event that is not changed, and moves one on the word of the person', async () => {
    const ws = await started()
    expect(ws.newsChangesOf(ws.selected!)).toEqual([{ kind: 'added', start: '2099-01-29T18:00', places: [] }])
    const moved = await ws.makeNews(PATH, '2099-01-29T17:00')
    expect(titleOf(news(ws)[0])).toBe('Termin verschoben: JHV')
    expect((news(ws)[0].data?.text as { body: string }).body).toContain('beginnt am')
    expect(moved.path).toBeTruthy()
    await ws.select(PATH)
    const plain = await ws.makeNews(PATH)
    expect(titleOf(news(ws).find((n) => n.path === plain.path)!)).toBe('Neuer Termin: JHV')
  })

  it('says why there is nothing to report', async () => {
    const ws = await started()
    ws.edit(ws.selected!.text.replace('2099-01-29T18:00', '2001-01-29T18:00'))
    expect((await ws.makeNews(PATH)).problem).toMatch(/kommenden Termin/)
    expect((await ws.makeNews(entryPath('folder', FOLDER))).problem).toMatch(/kein Ereignis/)
  })
})

describe('the folder of news', () => {
  it('is made when there is none', async () => {
    const ws = new Workspace(new FakeApi({ [PATH]: seed[PATH] }))
    ws.mirror = false
    ws.bundleFrom = 0
    await ws.start()
    ws.stopLive()
    await ws.select(PATH)
    const result = await ws.makeNews(PATH)
    expect(result.problem).toBeUndefined()
    const folder = ws.entries.find((e) => typeOf(e) === 'folder')
    expect(folder?.data).toMatchObject({ type: 'folder', subtype: 'news', of: 'content' })
    expect(news(ws)[0].data?.parent).toBe(idOfPath(folder!.path))
  })
})

const idOfPath = (path: string) => path.replace(/^.*\//, '').replace(/\.yaml$/, '')

