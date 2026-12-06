import { describe, expect, it, vi } from 'vitest'
import type { Agent, LabelRequest } from '../src/agent.js'
import { FakeApi } from '../src/fake.js'
import { imageContexts, imagesBelow, knownTags } from '../src/labeling.js'
import { BATCH, Labeling, otherFields } from '../src/labeling.svelte.js'
import { folderIndex, makeEntry, titleOf } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'

const ID = '01m8rsew55x6a8vkshp3cy8ktg'
const TOPIC = '01m8rsew55x6a8vkshp3cy8kt1'
const topic = makeEntry(`folders/t/1/${TOPIC}.yaml`, `id: ${TOPIC}\ntype: folder\nof: content\nname: Kultur\n`)
const image = makeEntry(`objects/t/g/${ID}.yaml`, `id: ${ID}\ntype: object\nkind: image\ntitle: '1'\nalt: Auftritt in den 1980er Jahren\ncaption: Auftritt in den 1980er Jahren\ntags:\n  - _import\n`)
const content = makeEntry('contents/o/r/chor0000000000000000000or.yaml', `id: chor0000000000000000000or\ntype: content\ntitle: Gemischter Chor Schnackenburg\nparent: ${TOPIC}\nobjects:\n  - ${ID}\ntext:\n  body: |\n    #### Der Chor\n\n    Er singt seit Jahrzehnten.\n\n    ![Auftritt in den 1980er Jahren](object:${ID})\n\n    Proben sind donnerstags.\n`)
const other = makeEntry('entities/things/x.yaml', 'id: x\ntype: thing\nname: X\ntags:\n  - Musik\n  - _import\n')

describe('what the contents say about a picture', () => {
  it('gives the title, the topic, the heading above and the lines around the picture', () => {
    const [c] = imageContexts(ID, [content], [topic, content])
    expect(c.title).toBe('Gemischter Chor Schnackenburg')
    expect(c.topic).toBe('Kultur')
    expect(c.text).toContain('#### Der Chor')
    expect(c.text).toContain('Auftritt in den 1980er Jahren')
    expect(c.text).toContain('Proben sind donnerstags.')
    expect(c.text).not.toContain('object:')
  })
  it('lists a content that has the picture without showing it in its text, by title and topic', () => {
    const quiet = makeEntry('contents/s/e/leise.yaml', `id: leise\ntype: content\ntitle: Leise\nparent: ${TOPIC}\ntext:\n  body: Nichts.\n`)
    expect(imageContexts(ID, [quiet], [topic, quiet])).toEqual([{ title: 'Leise', topic: 'Kultur', summary: 'Nichts.', text: '' }])
  })
})

it('knows the tags that exist, the most used first, without the internal ones', () => {
  expect(knownTags([image, other, other])).toEqual(['Musik'])
})

it('finds the pictures below a folder and the folders under it, each once', () => {
  const g1 = makeEntry('folders/a/g1.yaml', 'id: g1\ntype: folder\nof: object\nname: Website\n')
  const g2 = makeEntry('folders/a/g2.yaml', 'id: g2\ntype: folder\nof: object\nname: Chor\nparent: g1\n')
  const i1 = makeEntry('objects/a/i1.yaml', 'id: i1\ntype: object\nkind: image\ntitle: A\nparent: g2\n')
  const i2 = makeEntry('objects/a/i2.yaml', 'id: i2\ntype: object\nkind: document\ntitle: B\nparent: g1\n')
  const all = [g1, g2, i1, i2]
  expect(imagesBelow(all, g1, folderIndex(all, 'object').members).map((e) => e.path)).toEqual(['objects/a/i1.yaml'])
})

describe('the run', () => {
  async function make(label: Agent['label']) {
    const ws = new Workspace(new FakeApi())
    await ws.start()
    ws.stopLive()
    ws.entries = [...ws.entries, image, topic, content]
    const labeling = new Labeling(ws, { respond: async () => [], label }, async () => undefined)
    return { ws, labeling }
  }

  it('collects what differs, gives the helper the contents and the tags that exist, and enters what is taken', async () => {
    const seen: LabelRequest[] = []
    const { ws, labeling } = await make(async (request) => {
      seen.push(request)
      return { title: 'Gemischter Chor, Auftritt in den 1980er Jahren', tags: ['Chor'] }
    })
    await labeling.run([image.path])
    expect(seen[0].title).toBe('1')
    expect(seen[0].object).toEqual({ kind: 'image' })
    expect(seen[0].contexts[0].title).toBe('Gemischter Chor Schnackenburg')
    expect(labeling.items).toHaveLength(1)
    expect(labeling.done).toBe(1)
    labeling.items[0].pick.tags = false
    await labeling.apply()
    const saved = ws.entries.find((e) => e.path === image.path)!
    expect(titleOf(saved)).toBe('Gemischter Chor, Auftritt in den 1980er Jahren')
    expect(saved.data?.tags).toEqual(['_import', '_huebsch'])
    expect(labeling.open).toBe(false)
  })

  it('tells the helper how many pictures there are and the titles proposed before, so that a series is of one cast', async () => {
    const seen: LabelRequest[] = []
    const { labeling, ws } = await make(async (request) => {
      seen.push(request)
      return { title: `Winter an der Elbe, Bild ${seen.length}` }
    })
    const paths = [0, 1, 2].map((i) => `objects/a/s${i}.yaml`)
    for (const [i, path] of paths.entries()) ws.entries = [...ws.entries, { ...image, path, text: image.text.replace(/id: \S+/, `id: s${i}`) }]
    await labeling.run(paths)
    expect(seen[0].series).toEqual({ total: 3, titles: [] })
    expect(seen[1].series).toEqual({ total: 3, titles: ['Winter an der Elbe, Bild 1'] })
    expect(seen[2].series?.titles).toEqual(['Winter an der Elbe, Bild 1', 'Winter an der Elbe, Bild 2'])
  })

  it('does not call a single picture a series', async () => {
    const seen: LabelRequest[] = []
    const { labeling } = await make(async (request) => (seen.push(request), { title: 'Neu' }))
    await labeling.run([image.path])
    expect(seen[0].series).toBeUndefined()
  })

  it('looks at a few pictures, waits, and goes on when asked', async () => {
    const seen: string[] = []
    const { labeling, ws } = await make(async (request) => {
      seen.push(request.title)
      return { title: `Neu ${seen.length}` }
    })
    const paths = Array.from({ length: BATCH + 2 }, (_, i) => `objects/a/p${i}.yaml`)
    for (const [i, path] of paths.entries()) ws.entries = [...ws.entries, { ...image, path, text: image.text.replace(/id: \S+/, `id: p${i}`) }]
    await labeling.run(paths)
    expect(labeling.done).toBe(BATCH)
    expect(labeling.queue).toHaveLength(2)
    expect(labeling.running).toBe(false)
    await labeling.more()
    expect(labeling.done).toBe(BATCH + 2)
    expect(labeling.queue).toHaveLength(0)
    expect(labeling.items).toHaveLength(BATCH + 2)
  })

  it('looks at the next pictures when only one proposal is left', async () => {
    const { labeling, ws } = await make(async (request) => ({ title: `Neu ${request.title}` }))
    const paths = Array.from({ length: BATCH * 2 }, (_, i) => `objects/a/q${i}.yaml`)
    for (const [i, path] of paths.entries()) ws.entries = [...ws.entries, { ...image, path, text: image.text.replace(/id: \S+/, `id: q${i}`) }]
    await labeling.run(paths)
    expect(labeling.queue).toHaveLength(BATCH)
    for (const item of labeling.items.slice(0, BATCH - 2)) labeling.discard(item)
    expect(labeling.items).toHaveLength(2)
    expect(labeling.queue).toHaveLength(BATCH)
    labeling.discard(labeling.items[0])
    await vi.waitFor(() => expect(labeling.queue).toHaveLength(0))
    await vi.waitFor(() => expect(labeling.items).toHaveLength(BATCH + 1))
  })

  it('leaves out what was corrected before, and takes it in on request', async () => {
    const seen: string[] = []
    const { labeling, ws } = await make(async (request) => {
      seen.push(request.title)
      return { title: 'Neu' }
    })
    const done = { ...image, path: 'objects/a/done.yaml', text: image.text.replace(/id: \S+/, 'id: done').replace('tags:\n', 'tags:\n  - _huebsch\n'), data: { ...image.data, id: 'done', tags: ['_import', '_huebsch'] } }
    ws.entries = [...ws.entries, done]
    await labeling.run([image.path, done.path])
    expect(labeling.skipped).toEqual([done.path])
    expect(labeling.total).toBe(1)
    expect(seen).toHaveLength(1)
    labeling.includeSkipped()
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    expect(labeling.skipped).toEqual([])
    expect(labeling.total).toBe(2)
  })

  describe('after a reload', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }

    it('takes back the proposals, but not those whose entry has changed meanwhile', async () => {
      vi.stubGlobal('localStorage', storage)
      try {
        const { labeling, ws } = await make(async () => ({ title: 'Neu' }))
        ws.user = { login: 'sven' } as never
        const other = { ...image, path: 'objects/a/other.yaml', sha: 'b', text: image.text.replace(/id: \S+/, 'id: other') }
        ws.entries = [...ws.entries.map((e) => (e.path === image.path ? { ...e, sha: 'a' } : e)), other]
        await labeling.run([image.path, other.path])
        labeling.hints.push('Stadtfest')
        labeling.items[0].answer.title = 'Von Hand'
        labeling.save()
        expect(store.size).toBe(1)
        ws.entries = ws.entries.map((e) => (e.path === other.path ? { ...e, sha: 'changed' } : e))
        const again = new Labeling(ws, undefined)
        again.restore()
        expect(again.open).toBe(true)
        expect(again.items.map((i) => i.path)).toEqual([image.path])
        expect(again.items[0].answer.title).toBe('Von Hand')
        expect(again.hints).toEqual(['Stadtfest'])
        expect(again.failed).toHaveLength(1)
        labeling.close()
        labeling.save()
        expect(store.size).toBe(0)
      } finally {
        vi.unstubAllGlobals()
      }
    })
  })

  it('tells the helper the other fields, with the original file names', () => {
    const e = makeEntry('objects/a/x.yaml', 'id: x\ntype: object\nkind: image\ntitle: T\nparent: g\nsource: Priess\nfiles:\n  - role: main\n    original_name: priess-1985.jpeg\n    path: files/a/original.jpg\n    sha256: abc\n    mime: image/jpeg\n    bytes: 5\n')
    expect(otherFields(e)).toEqual({ kind: 'image', source: 'Priess', files: [{ role: 'main', original_name: 'priess-1985.jpeg', mime: 'image/jpeg' }] })
  })

  it('makes the selected proposal again with what the person says, and all of them when it holds for all', async () => {
    const hints: (string | undefined)[] = []
    const { labeling } = await make(async (request) => {
      hints.push(request.hint)
      return { title: request.hint ? 'Mit Hinweis' : 'Ohne Hinweis' }
    })
    await labeling.run([image.path])
    expect(await labeling.refine('Das war das Stadtfest.', false)).toBe('Es ist kein Vorschlag ausgewählt.')
    labeling.focus = image.path
    expect(labeling.focused?.path).toBe(image.path)
    expect(await labeling.refine('Das war das Stadtfest.', false)).toBeUndefined()
    expect(hints).toEqual([undefined, 'Das war das Stadtfest.'])
    expect(labeling.items[0].answer.title).toBe('Mit Hinweis')
    expect(await labeling.refine('Alles 2023.', true)).toBeUndefined()
    expect(hints[2]).toBe('Alles 2023.\nDas war das Stadtfest.')
    expect(labeling.hints).toEqual(['Alles 2023.'])
  })

  it('lists no picture that has nothing to propose, and says which could not be looked at', async () => {
    const { labeling } = await make(async () => ({}))
    await labeling.run([image.path])
    expect(labeling.items).toHaveLength(0)
    const failing = await make(async () => {
      throw new Error('kaputt')
    })
    await failing.labeling.run([image.path])
    expect(failing.labeling.failed).toEqual([{ title: '1', path: image.path, message: 'kaputt' }])
    // It can be tried again: the picture goes back into the queue.
    expect(failing.labeling.failed.length).toBe(1)
    failing.labeling.retry()
    await vi.waitFor(() => expect(failing.labeling.running).toBe(false))
    expect(failing.labeling.failed.map((f) => f.path)).toEqual([image.path])
  })

  it('shows the work in the header while it runs, and ends it', async () => {
    let seenWhile = 0
    const { ws, labeling } = await make(async () => {
      seenWhile = ws.busy.list.filter((a) => a.label === 'Hübscht Bilder').length
      return {}
    })
    await labeling.run([image.path])
    expect(seenWhile).toBe(1)
    expect(ws.busy.list.some((a) => a.label === 'Hübscht Bilder')).toBe(false)
  })
})

describe('taking single proposals', () => {
  it('enters only the picked proposal, with what was corrected, and keeps the others', async () => {
    const a = makeEntry('objects/0/1/01m8rsew55x6a8vkshp3cy8k01.yaml', 'id: 01m8rsew55x6a8vkshp3cy8k01\ntype: object\nkind: image\ntitle: A\n')
    const b = makeEntry('objects/0/2/01m8rsew55x6a8vkshp3cy8k02.yaml', 'id: 01m8rsew55x6a8vkshp3cy8k02\ntype: object\nkind: image\ntitle: B\n')
    const ws = new Workspace(new FakeApi({ 'entities/organizations/verein.yaml': 'id: verein\ntype: organization\nname: Verein\n', [a.path]: a.text, [b.path]: b.text }))
    await ws.start()
    ws.stopLive()
    const l = ws.labeling
    const proposal = (path: string) => ({ path, current: { title: 'x', caption: '', alt: '', tags: [] }, answer: { title: 'Neu' }, pick: { title: true, caption: true, alt: true, tags: true }, tagsText: '' })
    l.items = [proposal(a.path), proposal(b.path)]
    l.items[0].answer.title = 'Korrigiert'
    expect(await l.apply([l.items[0]])).toBe(true)
    expect(ws.entries.find((e) => e.path === a.path)?.data?.title).toBe('Korrigiert')
    expect(ws.entries.find((e) => e.path === b.path)?.data?.title).toBe('B')
    expect(l.items.map((i) => i.path)).toEqual([b.path])
  })
})

describe('the run on a content', () => {
  it('asks with the text and the pictures it shows, and writes the teaser and the summary into their roles', async () => {
    const seen: LabelRequest[] = []
    const ws = new Workspace(new FakeApi())
    await ws.start()
    ws.stopLive()
    ws.entries = [...ws.entries, image, topic, content]
    const labeling = new Labeling(ws, { respond: async () => [], label: async (r) => (seen.push(r), { teaser: 'Der Chor in Schnackenburg.', summary: 'Er singt seit Jahrzehnten.', tags: ['Chor'] }) }, async () => undefined)
    await labeling.run([content.path])
    expect(seen[0].content?.body).toContain('Er singt seit Jahrzehnten.')
    expect(seen[0].content?.topic).toBe('Kultur')
    expect(seen[0].content?.objects).toEqual([{ title: '1', description: undefined }])
    expect(labeling.items[0].type).toBe('content')
    expect(await labeling.apply()).toBe(true)
    const entry = ws.entries.find((e) => e.path === content.path)!
    expect((entry.data!.text as Record<string, string>).teaser.trim()).toBe('Der Chor in Schnackenburg.')
    expect((entry.data!.text as Record<string, string>).summary.trim()).toBe('Er singt seit Jahrzehnten.')
    expect(entry.data!.tags).toEqual(['Chor', '_huebsch'])
    expect((entry.data!.text as Record<string, string>).body).toContain('Proben sind donnerstags.')
  })
})
