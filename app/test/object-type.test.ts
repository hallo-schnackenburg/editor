import { buildIndex, readObject, validateEntryYaml } from '@editor/core'
import { describe, expect, it } from 'vitest'
import { fieldChanges } from '../src/diff.js'
import { FakeApi } from '../src/fake.js'
import { Labeling } from '../src/labeling.svelte.js'
import { makeEntry, makeStub, objectTypes, objectTypeOf, unnamedPictures, withObjectType } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'

const ID = '01m9zzzzzzzzzzzzzzzzzzzzzz'
const PATH = `objects/z/z/${ID}.yaml`
const file = (more = '') => `files:\n  - role: main\n    path: files/aa/aa/${'a'.repeat(64)}/original.jpg\n    sha256: ${'a'.repeat(64)}\n    mime: image/jpeg\n    bytes: 5\n${more}`
const picture = (more = '', type = 'object:image:photo') => `id: ${ID}\ntype: ${type}\ntitle: Karte\nalt: Eine Karte\n${more}${file('    transcript:\n      text: Gruß\n')}`
const seen = 'recognizable:\n  faces: true\n  buildings: false\n'

describe('the type of an object', () => {
  it('is said in words, with the subtype behind the kind', () => {
    expect(objectTypes(['document'])).toMatchObject({ document: 'Dokument', 'document:letter': 'Dokument · Brief', 'document:postcard': 'Dokument · Postkarte' })
    expect(Object.keys(objectTypes())).toContain('image:photo')
  })
  it('changes with the files and without the fields the other kind does not have, and leaves a valid entry', () => {
    const text = withObjectType(makeEntry(PATH, picture(seen)), 'document:postcard')
    const data = readObject(text)!
    expect(data).toMatchObject({ kind: 'document', subtype: 'postcard', alt: 'Eine Karte', files: [{ role: 'page', num: 1, transcript: { text: 'Gruß' } }] })
    expect(data.recognizable).toBeUndefined()
    expect(validateEntryYaml(text)).toEqual([])
    const back = readObject(withObjectType(makeEntry(PATH, text), 'image:photo'))!
    expect(back).toMatchObject({ kind: 'image', subtype: 'photo', files: [{ role: 'main' }] })
    expect((back.files as object[])[0]).not.toHaveProperty('num')
  })
  it('keeps no subtype of the other kind, and touches nothing else within one kind', () => {
    expect(objectTypeOf(makeEntry(PATH, withObjectType(makeEntry(PATH, picture()), 'document')))).toBe('document')
    expect(withObjectType(makeEntry(PATH, picture(seen)), 'image:drawing')).toBe(picture(seen, 'object:image:drawing'))
  })
})

it('is told in words in the comparison', () => {
  const before = picture()
  const told = (text: string) => fieldChanges(before, text).map((c) => [c.label, c.before, c.after])
  expect(told(withObjectType(makeEntry(PATH, before), 'document:postcard'))).toContainEqual(['Typ', 'Bild · Foto', 'Dokument · Postkarte'])
  expect(told(picture(seen))).toEqual([['Zu erkennen', undefined, 'Gesichter']])
  expect(told(picture('recognizable:\n  faces: false\n  buildings: false\n'))).toEqual([['Zu erkennen', undefined, 'Nichts']])
})

describe('what is to be recognized', () => {
  const HOUSE = '01m9zzzzzzzzzzzzzzzzzzzzz1'
  const entry = (faces: boolean, buildings: boolean, more = '') => ({ path: PATH, text: picture(`recognizable:\n  faces: ${faces}\n  buildings: ${buildings}\n${more}`) })
  const house = { path: `entities/z/1/${HOUSE}.yaml`, text: `id: ${HOUSE}\ntype: place:building\nname:\n  - value: Kirche\n` }
  const rows = (file: { path: string; text: string }, read: boolean) => {
    const files = [file, house]
    const entries = read ? files.map((f) => makeEntry(f.path, f.text)) : buildIndex(files, 'c', (t) => String(t.length)).entries.map(makeStub)
    return unnamedPictures(entries).map((r) => [r.what, r.entries.length])
  }
  it.each([true, false])('is listed until it is named (read: %s)', (read) => {
    expect(rows(entry(true, true), read)).toEqual([['faces', 1], ['buildings', 1]])
    expect(rows(entry(false, false), read)).toEqual([])
    expect(rows(entry(true, true, `about:\n  - ${HOUSE}\n`), read)).toEqual([['faces', 1]])
    expect(rows(entry(true, true, `depicted:\n  - value: unknown\n    at: {x: 0.1, y: 0.1, w: 0.1, h: 0.1}\n`), read)).toEqual([['buildings', 1]])
    expect(rows({ path: PATH, text: picture() }, read)).toEqual([])
  })
})

describe('Hübschen', () => {
  async function run(text: string, answer: object) {
    const ws = new Workspace(new FakeApi())
    ws.mirror = false
    await ws.start()
    ws.stopLive()
    ws.entries = [...ws.entries, makeEntry(PATH, text)]
    const asked: any[] = []
    const labeling = new Labeling(ws, { label: async (request) => (asked.push(request), structuredClone(answer)), respond: async () => [] }, async () => undefined)
    labeling.auto = false
    await labeling.run([PATH])
    const data = () => ws.entries.find((e) => e.path === PATH)!.data!
    return { ws, labeling, asked, data, item: labeling.items[0]! }
  }
  it('makes a document of a picture, with its other texts, and a picture again when it is dropped', async () => {
    const { labeling, asked, data, item } = await run(picture(), { type: 'document:postcard', title: 'Postkarte' })
    expect(asked[0]).toMatchObject({ type: 'image:photo' })
    expect(asked[0].types).toHaveProperty('document:postcard')
    expect(data()).toMatchObject({ kind: 'document', subtype: 'postcard', title: 'Postkarte', files: [{ role: 'page', num: 1 }] })
    labeling.discard(item)
    await settle()
    expect(data()).toMatchObject({ kind: 'image', subtype: 'photo', title: 'Karte', files: [{ role: 'main' }] })
  })
  it('enters whether there are faces and buildings, which a person can correct', async () => {
    const { labeling, data, item } = await run(picture(), { recognizable: { faces: true, buildings: false } })
    expect(data().recognizable).toEqual({ faces: true, buildings: false })
    item.answer.recognizable = { faces: false, buildings: false }
    labeling.touch(item)
    expect(data().recognizable).toEqual({ faces: false, buildings: false })
    labeling.discard(item)
    await settle()
    expect(data().recognizable).toBeUndefined()
  })
  it('does not ask again what is known, and offers no document where people are named', async () => {
    const { asked, data } = await run(picture(`${seen}depicted:\n  - value: other\n    label: Otto\n`), { title: 'Neu', recognizable: { faces: false, buildings: true } })
    expect(Object.keys(asked[0].types).every((t) => t.startsWith('image'))).toBe(true)
    expect(data().recognizable).toEqual({ faces: true, buildings: false })
  })
})
const settle = () => new Promise((r) => setTimeout(r, 20))
