import { describe, expect, it } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { makeEntry, moveOf, objectMove } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'

const group = (id: string, parents: string[] = []) => makeEntry(`objects/${id.slice(-2)}/${id}.yaml`, `id: ${id}\ntype: object\nkind: group\ntitle: ${id.slice(-2)}\n${parents.length ? `parents:\n${parents.map((p) => `  - ${p}`).join('\n')}\n` : ''}`)
const image = (id: string, parents: string[]) => makeEntry(`objects/${id.slice(-2)}/${id}.yaml`, `id: ${id}\ntype: object\nkind: image\ntitle: ${id.slice(-2)}\nparents:\n${parents.map((p) => `  - ${p}`).join('\n')}\n`)

const I: Record<string, string> = {'web': '01m8rsew55x6a8vkshp3cy8k01', 'chor': '01m8rsew55x6a8vkshp3cy8k02', 'natur': '01m8rsew55x6a8vkshp3cy8k03', 'bild': '01m8rsew55x6a8vkshp3cy8k04', 'both': '01m8rsew55x6a8vkshp3cy8k05'}
const web = group(I.web)
const chor = group(I.chor, [I.web])
const natur = group(I.natur, [I.web])
const bild = image(I.bild, [I.chor])
const both = image(I.both, [I.chor, I.natur])
const all = [web, chor, natur, bild, both]

describe('objectMove', () => {
  it('puts an object into the group it is dropped on, instead of the one it was dragged out of', () => {
    expect(objectMove(bild, { group: natur }, all, I.chor)).toEqual({ parents: [I.natur] })
  })
  it('keeps the other groups an object is in', () => {
    expect(objectMove(both, { group: web }, all, I.chor)).toEqual({ parents: [I.natur, I.web] })
  })
  it('adds the group when the object was loose (dragged from none)', () => {
    expect(objectMove(bild, { group: natur }, all)).toEqual({ parents: [I.chor, I.natur] })
  })
  it('does nothing in the group it is in already', () => {
    expect(objectMove(bild, { group: chor }, all, I.chor)).toBeUndefined()
  })
  it('does not put a group into itself or into what lies below it', () => {
    expect(objectMove(web, { group: web }, all)).toBeUndefined()
    expect(objectMove(web, { group: chor }, all)).toBeUndefined()
    expect(objectMove(chor, { group: natur }, all, I.web)).toEqual({ parents: [I.natur] })
  })
  it('makes a group a root when it is dropped on "Objekte", and refuses it for an object', () => {
    expect(objectMove(chor, { objects: true }, all, I.web)).toEqual({ parents: [] })
    expect(objectMove(web, { objects: true }, all)).toBeUndefined()
    expect(objectMove(bild, { objects: true }, all, I.chor)).toBeUndefined()
  })
  it('takes no other target, and no other entry', () => {
    expect(objectMove(bild, { topic: 'x' }, all)).toBeUndefined()
    expect(objectMove(bild, { group: bild }, all)).toBeUndefined()
    expect(moveOf(makeEntry('contents/a/b.yaml', 'id: b\ntype: content\ntitle: B\n'), { group: natur }, all)).toBeUndefined()
  })
})

const SEED: Record<string, string> = { 'entities/organizations/verein.yaml': 'id: verein\ntype: organization\nname: Verein\n', ...Object.fromEntries(all.map((e) => [e.path, e.text])) }
const started = async () => {
  const ws = new Workspace(new FakeApi(SEED))
  await ws.start()
  ws.stopLive()
  return ws
}

describe('moving an object in the workspace', () => {
  it('saves the new groups at once', async () => {
    const ws = await started()
    expect(await ws.moveObject(bild.path, [I.natur])).toBeUndefined()
    expect(ws.entries.find((e) => e.path === bild.path)?.data?.parents).toEqual([I.natur])
    expect(ws.dirty).toEqual([])
  })
  it('lets a group become a root', async () => {
    const ws = await started()
    expect(await ws.moveObject(chor.path, [])).toBeUndefined()
    expect(ws.entries.find((e) => e.path === chor.path)?.data?.parents).toBeUndefined()
  })
})
