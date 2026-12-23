import { describe, expect, it, vi } from 'vitest'
import type { Agent, LabelRequest } from '../src/agent.js'
import { FakeApi } from '../src/fake.js'
import { candidatesOf, imageContexts, imagesBelow, knownTags, metresBetween, referencesOf, showable } from '../src/labeling.js'
import { BATCH, seriesTitles, Labeling, otherFields } from '../src/labeling.svelte.js'
import { folderIndex, makeEntry, titleOf } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'

const ID = '01m8rsew55x6a8vkshp3cy8ktg'
const TOPIC = '01m8rsew55x6a8vkshp3cy8kt1'
const topic = makeEntry(`folders/t/1/${TOPIC}.yaml`, `id: ${TOPIC}\ntype: folder\nof: content\nname: Kultur\n`)
const image = makeEntry(`objects/t/g/${ID}.yaml`, `id: ${ID}\ntype: object\nkind: image\ntitle: '1'\nalt: Auftritt in den 1980er Jahren\ncaption: Auftritt in den 1980er Jahren\ntags:\n  - Alt\n`)
const content = makeEntry('contents/o/r/chor0000000000000000000or.yaml', `id: chor0000000000000000000or\ntype: content\ntitle: Gemischter Chor Schnackenburg\nparent: ${TOPIC}\nobjects:\n  - ${ID}\ntext:\n  body: |\n    #### Der Chor\n\n    Er singt seit Jahrzehnten.\n\n    ![Auftritt in den 1980er Jahren](object:${ID})\n\n    Proben sind donnerstags.\n`)
const other = makeEntry('entities/things/x.yaml', 'id: x\ntype: thing\nname:\n  - value: X\ntags:\n  - Musik\n  - Alt\n')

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

it('knows the tags that exist, the most used first', () => {
  expect(knownTags([image, other, other])).toEqual(['Alt', 'Musik'])
})

it('finds the pictures below a folder and the folders under it, each once', () => {
  const g1 = makeEntry('folders/a/g1.yaml', 'id: g1\ntype: folder\nof: object\nname: Website\n')
  const g2 = makeEntry('folders/a/g2.yaml', 'id: g2\ntype: folder\nof: object\nname: Chor\nparent: g1\n')
  const i1 = makeEntry('objects/a/i1.yaml', 'id: i1\ntype: object\nkind: image\ntitle: A\nparent: g2\n')
  const i2 = makeEntry('objects/a/i2.yaml', 'id: i2\ntype: object\nkind: document\ntitle: B\nparent: g1\n')
  const scan = makeEntry('objects/a/i3.yaml', 'id: i3\ntype: object:document\ntitle: C\nparent: g1\nfiles:\n  - role: page\n    mime: image/png\n')
  const pdf = makeEntry('objects/a/i4.yaml', 'id: i4\ntype: object:document\ntitle: D\nparent: g1\nfiles:\n  - role: page\n    mime: application/pdf\n')
  const all = [g1, g2, i1, i2, scan, pdf]
  expect(imagesBelow(all, g1, folderIndex(all, 'object').members).map((e) => e.path).sort()).toEqual(['objects/a/i1.yaml', 'objects/a/i3.yaml'])
})

describe('what a picture could show', () => {
  const town = makeEntry('entities/a/town.yaml', 'id: town\ntype: place:locality\nname:\n  - value: Schnackenburg\n')
  const street = makeEntry('entities/a/street.yaml', 'id: street\ntype: place:street\nname:\n  - value: Elbstraße\n')
  const church = makeEntry('entities/a/church.yaml', 'id: church\ntype: place:building\nname:\n  - value: Kirche\n  - value: St. Nicolai\nparent:\n  - value: town\nlocation:\n  lat: 53.03732\n  lon: 11.56547\nai_context: Backstein mit Turm.\n')
  const ferry = makeEntry('entities/a/ferry.yaml', 'id: ferry\ntype: thing\nname:\n  - value: Fähre Ilka\nplace:\n  - value: town\n')
  const all = [town, street, church, ferry]
  const picture = (id: string, shown: string[]) => makeEntry(`objects/a/${id}.yaml`, `id: ${id}\ntype: object:image\ntitle: ${id}\ndepicted:\n${shown.map((a) => `  - value: ${a}\n`).join('')}`)

  it('is the buildings and the things, not the streets and towns', () => {
    expect(showable(all).map((e) => e.data?.id)).toEqual(['church', 'ferry'])
  })
  it('is told with its names, where it is, how to recognize it and how far away the camera was', () => {
    const [a, b] = candidatesOf([church, ferry], all, { lat: 53.03732, lon: 11.56696 })
    expect(a).toMatchObject({ id: 'church', name: 'Kirche', names: ['St. Nicolai'], kind: 'Gebäude', place: 'Schnackenburg', context: 'Backstein mit Turm.' })
    expect(a.metres).toBeGreaterThan(95)
    expect(a.metres).toBeLessThan(105)
    expect(b).toMatchObject({ name: 'Fähre Ilka', kind: 'Ding', place: 'Schnackenburg', metres: undefined })
    expect(metresBetween({ lat: 53, lon: 11 }, { lat: 53, lon: 11 })).toBe(0)
  })
  it('is compared with pictures of it: one for each before a second, those that show only it first, none that is not good', () => {
    const both = picture('both', ['church', 'ferry'])
    const alone = picture('alone', ['church'])
    const waiting = picture('waiting', ['ferry'])
    const person = picture('person', ['somebody'])
    const pictures = [both, alone, waiting, person]
    const of = (max?: number) => referencesOf([church, ferry], pictures, (e) => e !== waiting, max).map((r) => `${r.id}:${r.picture.data?.id}`)
    expect(of()).toEqual(['church:alone', 'ferry:both', 'church:both'])
    expect(of(2)).toEqual(['church:alone', 'ferry:both'])
  })
})

describe('the run', () => {
  async function make(label: Agent['label']) {
    const ws = new Workspace(new FakeApi())
    await ws.start()
    ws.stopLive()
    ws.entries = [...ws.entries, image, topic, content]
    const labeling = new Labeling(ws, { respond: async () => [], label }, async () => undefined)
    labeling.auto = false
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
    expect(saved.data?.tags).toEqual(['Alt'])
    expect(saved.data?.checked).toEqual({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), by: 'anna' })
    expect(labeling.open).toBe(false)
  })

  it('gives the helper the buildings and things, and enters what the picture shows beside what the entry refers to', async () => {
    const ferry = makeEntry('entities/a/ferry.yaml', 'id: ferry\ntype: thing\nname:\n  - value: Fähre Ilka\n')
    const shot = makeEntry('objects/a/shot.yaml', 'id: shot\ntype: object:image\ntitle: Am Ufer\ndepicted:\n  - value: someone\n    at: {x: 0.1, y: 0.1, w: 0.1, h: 0.1}\n')
    const seen: LabelRequest[] = []
    const { ws, labeling } = await make(async (request) => {
      seen.push(request)
      return { depicted: ['ferry'] }
    })
    ws.entries = [...ws.entries, ferry, shot]
    const shown = () => (ws.entries.find((e) => e.path === shot.path)!.data?.depicted as { value: string }[]).map((v) => v.value)
    await labeling.run([shot.path])
    expect(seen[0].candidates).toContainEqual(expect.objectContaining({ id: 'ferry', name: 'Fähre Ilka' }))
    expect(shown()).toEqual(['someone', 'ferry'])
    const item = labeling.items[0]
    item.pick.depicted = false
    labeling.touch(item)
    expect(shown()).toEqual(['someone'])
    item.pick.depicted = true
    labeling.touch(item)
    labeling.discard(item)
    await vi.waitFor(() => expect(shown()).toEqual(['someone']))
  })

  describe('entering at once', () => {
    const entry = (ws: Workspace) => ws.entries.find((e) => e.path === image.path)!

    it('puts a proposal into the entry as soon as it is made, and marks the entry as corrected', async () => {
      const { ws, labeling } = await make(async () => ({ title: 'Chor auf der Bühne', caption: 'Der Chor singt.', tags: ['Chor'] }))
      await labeling.run([image.path])
      expect(titleOf(entry(ws))).toBe('Chor auf der Bühne')
      expect(entry(ws).data?.caption).toBe('Der Chor singt.')
      expect(entry(ws).data?.tags).toEqual(['Alt', 'Chor'])
      expect(entry(ws).data?.checked).toMatchObject({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
      expect(labeling.items).toHaveLength(1)
      expect(labeling.open).toBe(true)
    })

    it('takes what was edited in the review into the entry, and takes a field back that is not picked any more', async () => {
      const { ws, labeling } = await make(async () => ({ title: 'Chor auf der Bühne', caption: 'Der Chor singt.' }))
      await labeling.run([image.path])
      const item = labeling.items[0]
      item.answer.title = 'Chor im Saal'
      labeling.touch(item)
      expect(titleOf(entry(ws))).toBe('Chor im Saal')
      item.pick.caption = false
      labeling.touch(item)
      expect(entry(ws).data?.caption).toBe('Auftritt in den 1980er Jahren')
    })

    it('gives the entry back as it was when the proposal is taken back', async () => {
      const { ws, labeling } = await make(async () => ({ title: 'Chor auf der Bühne', caption: 'Der Chor singt.', tags: ['Chor'] }))
      await labeling.run([image.path])
      labeling.discard(labeling.items[0])
      await vi.waitFor(() => expect(titleOf(entry(ws))).toBe('1'))
      expect(entry(ws).data?.caption).toBe('Auftritt in den 1980er Jahren')
      expect(entry(ws).data?.tags).toEqual(['Alt'])
      expect(entry(ws).data?.checked).toBeUndefined()
      expect(labeling.items).toHaveLength(0)
    })

    it('leaves what was entered when the proposal is marked as checked', async () => {
      const { ws, labeling } = await make(async () => ({ title: 'Chor auf der Bühne' }))
      await labeling.run([image.path])
      await labeling.apply([labeling.items[0]])
      expect(titleOf(entry(ws))).toBe('Chor auf der Bühne')
      expect(labeling.items).toHaveLength(0)
    })

    it('begins the next picture as soon as one is ready, without waiting for the others of its batch', async () => {
      const ids = Array.from({ length: BATCH + 2 }, (_, i) => `01m8rsew55x6a8vkshp3cy8k${String(i).padStart(2, '0')}`)
      const pictures = ids.map((id) => makeEntry(`objects/t/g/${id}.yaml`, `id: ${id}\ntype: object\nkind: image\ntitle: '${id}'\n`))
      const started: string[] = []
      const gates = new Map<string, () => void>()
      const { ws, labeling } = await make(async (request) => {
        started.push(request.title)
        if (request.title !== ids[0]) await new Promise<void>((resolve) => gates.set(request.title, resolve))
        return { title: `Bild ${request.title.slice(-2)}` }
      })
      ws.entries = [...ws.entries, ...pictures]
      labeling.auto = true
      const run = labeling.run(pictures.map((p) => p.path))
      await vi.waitFor(() => expect(started).toHaveLength(BATCH + 1))
      // The first is ready while the others still wait: the eleventh has begun, the twelfth has not.
      expect(started).toContain(ids[BATCH])
      expect(started).not.toContain(ids[BATCH + 1])
      for (const open of gates.values()) open()
      await vi.waitFor(() => expect(started).toHaveLength(BATCH + 2))
      for (const open of gates.values()) open()
      await run
      await vi.waitFor(() => expect(labeling.running).toBe(false))
      // The list keeps the sequence of the queue.
      expect(labeling.items.map((i) => i.path)).toEqual(pictures.map((p) => p.path))
    })

    it('looks again at pictures that were all corrected before, when they are what was asked for', async () => {
      const { labeling } = await make(async () => ({ title: 'Neu' }))
      await labeling.run([image.path])
      labeling.close()
      await labeling.run([image.path])
      expect(labeling.skipped).toEqual([])
      expect(labeling.total).toBe(1)
      expect(labeling.items).toHaveLength(1)
    })

    it('looks at more pictures at once than before', () => {
      expect(BATCH).toBe(20)
    })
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
    // Pictures of one batch are looked at at once: they do not see each other's titles.
    expect(seen.slice(0, 3).map((r) => r.series)).toEqual([{ total: 3, titles: [] }, { total: 3, titles: [] }, { total: 3, titles: [] }])
    // Their titles are all different here, so the next ones would see them.
    expect(labeling.items.map((i) => i.answer.title)).toEqual(['Winter an der Elbe, Bild 1', 'Winter an der Elbe, Bild 2', 'Winter an der Elbe, Bild 3'])
  })

  it('unifies the titles of a batch that name one motif in different words, and keeps them when that fails', async () => {
    const titles = ['Auftritt des Chors', 'Chor beim Auftritt']
    let n = 0
    const asked: { id: string; title: string }[][] = []
    const make2 = async (unify: Agent['unify']) => {
      const ws = new Workspace(new FakeApi())
      await ws.start()
      ws.stopLive()
      ws.entries = [...ws.entries, image, topic, content]
      n = 0
      const labeling = new Labeling(ws, { respond: async () => [], label: async () => ({ title: titles[n++ % 2] }), unify }, async () => undefined)
      labeling.auto = false
      const paths = [0, 1].map((i) => `objects/a/u${i}.yaml`)
      for (const [i, path] of paths.entries()) ws.entries = [...ws.entries, { ...image, path, text: image.text.replace(/id: \S+/, `id: u${i}`) }]
      await labeling.run(paths)
      return labeling
    }
    const unified = await make2(async (request) => (asked.push(request.batch), [{ id: request.batch[0].id, title: 'Chor beim Auftritt' }]))
    expect(asked[0].map((b) => b.title)).toEqual(['Auftritt des Chors', 'Chor beim Auftritt'])
    expect(unified.items.map((i) => i.answer.title)).toEqual(['Chor beim Auftritt', 'Chor beim Auftritt'])
    const failed = await make2(async () => {
      throw new Error('weg')
    })
    expect(failed.items.map((i) => i.answer.title)).toEqual(['Auftritt des Chors', 'Chor beim Auftritt'])
  })

  it('looks again, one after the other, at pictures that were given a title that is taken', async () => {
    const seen: LabelRequest[] = []
    const { labeling, ws } = await make(async (request) => {
      seen.push(request)
      return { title: request.series?.titles.includes('Gleich') ? `Anders ${seen.length}` : 'Gleich' }
    })
    const paths = [0, 1, 2].map((i) => `objects/a/d${i}.yaml`)
    for (const [i, path] of paths.entries()) ws.entries = [...ws.entries, { ...image, path, text: image.text.replace(/id: \S+/, `id: d${i}`) }]
    await labeling.run(paths)
    const titles = labeling.items.map((i) => i.answer.title)
    expect(titles[0]).toBe('Gleich')
    expect(new Set(titles).size).toBe(3)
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

  it('plays: goes through the whole queue in the background, and stops when paused', async () => {
    const { labeling } = await make(async () => ({ title: 'T' }))
    const paths = Array.from({ length: BATCH * 4 }, (_, i) => `objects/a/r${i}.yaml`)
    for (const path of paths) labeling.ws.entries = [...labeling.ws.entries, makeEntry(path, `id: r${path.length}${path.slice(-7, -5)}\ntype: object\nkind: image\ntitle: x\n`)]
    labeling.auto = true
    await labeling.run(paths)
    await vi.waitFor(() => expect(labeling.queue).toHaveLength(0))
    expect(labeling.items).toHaveLength(paths.length)
  })

  it('pauses: nothing more is looked at until it plays again', async () => {
    const { labeling } = await make(async () => ({ title: 'T' }))
    const paths = Array.from({ length: BATCH * 3 }, (_, i) => `objects/a/p${i}.yaml`)
    for (const path of paths) labeling.ws.entries = [...labeling.ws.entries, makeEntry(path, `id: p${path.length}${path.slice(-7, -5)}\ntype: object\nkind: image\ntitle: x\n`)]
    labeling.auto = false
    await labeling.run(paths)
    await vi.waitFor(() => expect(labeling.running).toBe(false))
    const before = labeling.items.length
    expect(labeling.queue.length).toBeGreaterThan(0)
    labeling.discard(labeling.items[0])
    await new Promise((r) => setTimeout(r, 50))
    expect(labeling.items.length).toBe(before - 1)
    labeling.toggle()
    await vi.waitFor(() => expect(labeling.queue).toHaveLength(0))
  })

  it('leaves out what was corrected before, and takes it in on request', async () => {
    const seen: string[] = []
    const { labeling, ws } = await make(async (request) => {
      seen.push(request.title)
      return { title: `Neu ${seen.length}` }
    })
    const done = { ...image, path: 'objects/a/done.yaml', text: image.text.replace(/id: \S+/, 'id: done') + 'checked:\n  at: 2026-12-01\n  by: sven\n', data: { ...image.data, id: 'done', checked: { at: '2026-12-01', by: 'sven' } } }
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
    // What the workspace keeps of unsaved texts is not the concern here.
    const kept = () => [...store.keys()].filter((k) => k !== 'editor:unsaved').length
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }

    it('takes back the proposals, also when their entry has changed meanwhile (they are entered already)', async () => {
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
        expect(kept()).toBe(1)
        ws.entries = ws.entries.map((e) => (e.path === other.path ? { ...e, sha: 'changed' } : e))
        const again = new Labeling(ws, undefined)
        again.restore()
        expect(again.open).toBe(true)
        expect(again.items.map((i) => i.path)).toEqual([image.path, other.path])
        expect(again.items[0].answer.title).toBe('Von Hand')
        expect(again.hints).toEqual(['Stadtfest'])
        labeling.close()
        labeling.save()
        expect(kept()).toBe(0)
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

  it('makes the proposals of several marked entries again, not only the selected one', async () => {
    const hints: Record<string, string | undefined> = {}
    const { labeling, ws } = await make(async (request) => {
      hints[request.title] = request.hint
      return { title: request.hint ? 'Neu' : 'Alt' }
    })
    const paths = [0, 1, 2].map((i) => `objects/a/m${i}.yaml`)
    for (const [i, path] of paths.entries()) ws.entries = [...ws.entries, { ...image, path, text: image.text.replace(/id: \S+/, `id: m${i}`).replace(/title: .*/, `title: T${i}`), data: { ...image.data, id: `m${i}`, title: `T${i}` } }]
    await labeling.run(paths)
    labeling.focus = paths[0]
    ws.marked = [paths[0], paths[1]]
    expect(await labeling.refine('Das sind zwei Kinder.', false)).toBeUndefined()
    expect(labeling.items.map((i) => i.answer.title)).toEqual(['Neu', 'Neu', 'Alt'])
  })

  it('keeps a fact for the group in the KI-Kontext of the folder, and the next run for its pictures knows it', async () => {
    const GROUP = '01m8rsew55x6a8vkshp3cy8kg1'
    const group = makeEntry(`folders/g/1/${GROUP}.yaml`, `id: ${GROUP}\ntype: folder\nof: object\nname: Fest\n`)
    const child = makeEntry(`objects/t/g/${ID}.yaml`, `id: ${ID}\ntype: object\nkind: image\ntitle: '1'\nparent: ${GROUP}\n`)
    const hints: (string | undefined)[] = []
    const { ws, labeling } = await make(async (request) => {
      hints.push(request.hint)
      return { title: 'Titel' }
    })
    ws.entries = [...ws.entries.filter((e) => e.path !== image.path), group, child]
    await labeling.run([child.path])
    labeling.focus = child.path
    expect(await labeling.refine('Die Kinder sind der Chor.', true, true)).toBeUndefined()
    expect(ws.entries.find((e) => e.path === group.path)?.data?.ai_context).toBe('Die Kinder sind der Chor.')
    labeling.close()
    await labeling.run([child.path])
    expect(hints.at(-1)).toContain('Die Kinder sind der Chor.')
  })

  it('tells the naming the KI-Kontext of the folders and of what the picture refers to, not their notes', async () => {
    const OUTER = '01m8rsew55x6a8vkshp3cy8kg2'
    const GROUP = '01m8rsew55x6a8vkshp3cy8kg1'
    const PLACE = '01m8rsew55x6a8vkshp3cy8kg3'
    const outer = makeEntry(`folders/g/2/${OUTER}.yaml`, `id: ${OUTER}\ntype: folder\nof: object\nname: Feste\nai_context: Alle Feste sind in Schnackenburg.\nnote: Nur für Menschen.\n`)
    const group = makeEntry(`folders/g/1/${GROUP}.yaml`, `id: ${GROUP}\ntype: folder\nof: object\nname: Fest\nparent: ${OUTER}\nai_context: Das Fest ist das Lichterfest.\n`)
    const place = makeEntry(`entities/g/3/${PLACE}.yaml`, `id: ${PLACE}\ntype: place\nname:\n  - value: Zollhaus\nai_context: Heißt Zollhaus, nicht Zollhof.\n`)
    const child = makeEntry(`objects/t/g/${ID}.yaml`, `id: ${ID}\ntype: object\nkind: image\ntitle: '1'\nparent: ${GROUP}\nabout: [${PLACE}]\n`)
    const hints: (string | undefined)[] = []
    const { ws, labeling } = await make(async (request) => {
      hints.push(request.hint)
      return { title: 'Titel' }
    })
    ws.entries = [...ws.entries.filter((e) => e.path !== image.path), outer, group, place, child]
    await labeling.run([child.path])
    const hint = hints.at(-1) ?? ''
    expect(hint.indexOf('Alle Feste sind in Schnackenburg.')).toBeLessThan(hint.indexOf('Das Fest ist das Lichterfest.'))
    expect(hint).toContain('Heißt Zollhaus, nicht Zollhof.')
    expect(hint).not.toContain('Nur für Menschen.')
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
    const ws = new Workspace(new FakeApi({ 'entities/organizations/verein.yaml': 'id: verein\ntype: organization\nname:\n  - value: Verein\n', [a.path]: a.text, [b.path]: b.text }))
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
    expect(entry.data!.tags).toEqual(['Chor'])
    expect(entry.data!.checked).toBeDefined()
    expect((entry.data!.text as Record<string, string>).body).toContain('Proben sind donnerstags.')
  })
})

describe('seriesTitles', () => {
  it('gives the wording of every motif once, oldest first, and the latest titles as they are', () => {
    const titles = ['Chor beim Auftritt', 'Stand mit Lichtern', 'Chor beim Auftritt, ganze Gruppe', 'Auftritt des Chors', 'Chor beim Auftritt, vier Kinder']
    expect(seriesTitles(titles)).toEqual(['Chor beim Auftritt', 'Stand mit Lichtern', 'Auftritt des Chors', 'Chor beim Auftritt, ganze Gruppe', 'Chor beim Auftritt, vier Kinder'])
  })
})
