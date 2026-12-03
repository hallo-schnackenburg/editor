import { describe, expect, it } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { idOf, moveOf, siblingTarget } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'
import { mk, uid } from './ids.js'

const schnackenburg = mk('place', 'Schnackenburg', 'name: Schnackenburg\nkind: locality\npostal_code: "29493"\n')
const S = idOf(schnackenburg)
const gummern = mk('place', 'Gummern', 'name: Gummern\nkind: locality\n', [S])
const strasse = mk('place', 'Niedernstrasse', 'name: Niedernstraße\nkind: street\n', [S])
const markt = mk('place', 'Am Markt', 'name: Am Markt\nkind: square\n', [S])
const house = mk('place', 'Niedernstrasse 3', 'name: Niedernstraße 3\nkind: building\naddress: Niedernstraße 3, 29493 Schnackenburg\n', [idOf(strasse)])
const rathaus = mk('place', 'Rathaus', 'name: Rathaus\nkind: building\naddress: Hinter dem Markt 1\n', [idOf(strasse)])
const turm = mk('place', 'Aussichtsturm', 'name: Aussichtsturm\nkind: other\n', [S])
const natur = mk('topic', 'Natur', 'title: Natur\n')
const radfahren = mk('topic', 'Radfahren', 'title: Radfahren\n', [idOf(natur)])
const kultur = mk('topic', 'Kultur', 'title: Kultur\n')
const fahrt = mk('content', 'Fahrt', 'title: Fahrt\n', [idOf(radfahren)])
const web = mk('object', 'Web', 'kind: group\ntitle: Web\n')
const chor = mk('object', 'Chor', 'kind: group\ntitle: Chor\n', [idOf(web)])
const wald = mk('object', 'Wald', 'kind: group\ntitle: Wald\n', [idOf(web)])
const bild = mk('object', 'Bild', 'kind: image\ntitle: Bild\n', [idOf(chor)])
const beides = mk('object', 'Beides', 'kind: image\ntitle: Beides\n', [idOf(chor), idOf(wald)])
const all = [schnackenburg, gummern, strasse, markt, house, rathaus, turm, natur, radfahren, kultur, fahrt, web, chor, wald, bild, beides]
const verein = mk('organization', 'Verein', `name: Verein\nplaces: [${idOf(house)}]\n`)

describe('moveOf: places', () => {
  it('moves a building from one street to the next: only its parents change', () => {
    expect(moveOf(house, { parent: markt }, all)).toEqual({ parents: [idOf(markt)] })
  })
  it('does nothing where it already is', () => {
    expect(moveOf(house, { parent: strasse }, all)).toBeUndefined()
  })
  it('does not put a street in a street, or a place in itself or below', () => {
    expect(moveOf(strasse, { parent: markt }, all)).toBeUndefined()
    expect(moveOf(strasse, { parent: strasse }, all)).toBeUndefined()
    expect(moveOf(schnackenburg, { parent: strasse }, all)).toBeUndefined()
  })
  it('puts a street in a locality only, and a square or another place also in a street', () => {
    expect(moveOf(strasse, { parent: gummern }, all)).toEqual({ parents: [idOf(gummern)] })
    expect(moveOf(turm, { parent: strasse }, all)).toEqual({ parents: [idOf(strasse)] })
    expect(moveOf(markt, { parent: strasse }, all)).toEqual({ parents: [idOf(strasse)] })
  })
  it('puts any place directly under "Orte" (in none), if it does not lie there', () => {
    expect(moveOf(gummern, { places: true }, all)).toEqual({ parents: [] })
    expect(moveOf(schnackenburg, { places: true }, all)).toBeUndefined()
  })
  it('takes the place a sibling lies in as the target, or "Orte" for one that lies in none', () => {
    expect(siblingTarget(rathaus, all)?.parent).toBe(strasse)
    expect(moveOf(markt, siblingTarget(rathaus, all)!, all)).toEqual({ parents: [idOf(strasse)] })
    expect(siblingTarget(schnackenburg, all)).toEqual({ places: true })
    expect(siblingTarget(undefined, all)).toBeUndefined()
  })
  it('takes no group as a target', () => {
    expect(moveOf(house, { group: natur }, all)).toBeUndefined()
    expect(moveOf(house, { objects: true }, all)).toBeUndefined()
  })
})

describe('moveOf: topics and contents', () => {
  it('puts a topic into another, or on the top ("Inhalte"); a topic has one parent', () => {
    expect(moveOf(kultur, { group: natur }, all)).toEqual({ parents: [idOf(natur)] })
    expect(moveOf(radfahren, { contents: true }, all)).toEqual({ parents: [] })
    expect(moveOf(radfahren, { group: kultur }, all)).toEqual({ parents: [idOf(kultur)] })
  })
  it('does not put a topic into itself or into what lies in it', () => {
    expect(moveOf(natur, { group: natur }, all)).toBeUndefined()
    expect(moveOf(natur, { group: radfahren }, all)).toBeUndefined()
  })
  it('puts a content into the topic it is dropped on, instead of the one it was dragged out of', () => {
    expect(moveOf(fahrt, { group: kultur }, all, idOf(radfahren))).toEqual({ parents: [idOf(kultur)] })
    expect(moveOf(fahrt, { group: kultur }, all)).toEqual({ parents: [idOf(radfahren), idOf(kultur)] })
    expect(moveOf(fahrt, { group: radfahren }, all, idOf(radfahren))).toBeUndefined()
  })
  it('does not make a content a root', () => {
    expect(moveOf(fahrt, { contents: true }, all)).toBeUndefined()
  })
})

describe('moveOf: objects', () => {
  it('puts an object into the group it is dropped on, instead of the one it was dragged out of', () => {
    expect(moveOf(bild, { group: wald }, all, idOf(chor))).toEqual({ parents: [idOf(wald)] })
  })
  it('keeps the other groups an object is in', () => {
    expect(moveOf(beides, { group: web }, all, idOf(chor))).toEqual({ parents: [idOf(wald), idOf(web)] })
  })
  it('adds the group when the object was loose (dragged from none)', () => {
    expect(moveOf(bild, { group: wald }, all)).toEqual({ parents: [idOf(chor), idOf(wald)] })
  })
  it('does not put a group into itself or into what lies below it', () => {
    expect(moveOf(web, { group: web }, all)).toBeUndefined()
    expect(moveOf(web, { group: chor }, all)).toBeUndefined()
    expect(moveOf(chor, { group: wald }, all, idOf(web))).toEqual({ parents: [idOf(wald)] })
  })
  it('makes a group a root when it is dropped on "Objekte", and refuses it for an object', () => {
    expect(moveOf(chor, { objects: true }, all, idOf(web))).toEqual({ parents: [] })
    expect(moveOf(web, { objects: true }, all)).toBeUndefined()
    expect(moveOf(bild, { objects: true }, all, idOf(chor))).toBeUndefined()
  })
  it('puts nothing into an object that is no group', () => {
    expect(moveOf(bild, { group: beides }, all)).toBeUndefined()
  })
})

async function started() {
  const ws = new Workspace(new FakeApi(Object.fromEntries([...all, verein].map((e) => [e.path, e.text]))))
  await ws.start()
  ws.stopLive()
  return ws
}

describe('Workspace.move', () => {
  it('moves the house, names it after the new street, makes its address again; id, file and references stay', async () => {
    const ws = await started()
    expect(await ws.move(house.path, { parents: [idOf(markt)] })).toBeUndefined()
    const moved = ws.entries.find((e) => e.path === house.path)
    expect(moved?.data).toMatchObject({ id: idOf(house), name: 'Am Markt 3', parents: [idOf(markt)], address: 'Am Markt 3, 29493 Schnackenburg' })
    expect(ws.dirty).toEqual([])
  })

  it('keeps the name and a hand-written address of a house that is not named after its street', async () => {
    const ws = await started()
    expect(await ws.move(rathaus.path, { parents: [idOf(markt)] })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === rathaus.path)?.data).toMatchObject({ name: 'Rathaus', parents: [idOf(markt)], address: 'Hinter dem Markt 1' })
  })

  it('moves a street: what lies in it follows by its parents, nothing else is touched', async () => {
    const ws = await started()
    expect(await ws.move(strasse.path, { parents: [idOf(gummern)] })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === strasse.path)?.data?.parents).toEqual([idOf(gummern)])
    expect(ws.entries.find((e) => e.path === house.path)?.data?.parents).toEqual([idOf(strasse)])
  })

  it('puts a place directly under "Orte": its parents are gone', async () => {
    const ws = await started()
    expect(await ws.move(gummern.path, { parents: [] })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === gummern.path)?.data?.parents).toBeUndefined()
  })

  it('saves the new groups of an object at once, and lets a group become a root', async () => {
    const ws = await started()
    expect(await ws.move(bild.path, { parents: [idOf(wald)] })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === bild.path)?.data?.parents).toEqual([idOf(wald)])
    expect(await ws.move(chor.path, { parents: [] })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === chor.path)?.data?.parents).toBeUndefined()
    expect(ws.dirty).toEqual([])
  })

  it('moves a topic and a content by their parents', async () => {
    const ws = await started()
    expect(await ws.move(fahrt.path, { parents: [idOf(kultur)] })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === fahrt.path)?.data?.parents).toEqual([idOf(kultur)])
    expect(await ws.move(radfahren.path, { parents: [] })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === radfahren.path)?.data?.parents).toBeUndefined()
  })
})

describe('renaming a street', () => {
  it('takes the new name into the addresses of what lies in the street, and only of those', async () => {
    const street = mk('place', 'Elb', 'name: Niedernstrasse\nkind: street\n', [S])
    const three = mk('place', 'Elb3', 'name: "3"\nkind: building\naddress: Niedernstrasse 3, 29493 Schnackenburg\n', [idOf(street)])
    const town = mk('place', 'Elb5', 'name: Rathaus\nkind: building\naddress: Niedernstr. 5\n', [idOf(street)])
    const shop = mk('place', 'Laden', 'name: Laden\nkind: building\naddress: Niedernstrasse 1\n', [idOf(markt)])
    const seed = Object.fromEntries([schnackenburg, markt, street, three, town, shop].map((e) => [e.path, e.text]))
    const ws = new Workspace(new FakeApi(seed))
    await ws.start()
    ws.stopLive()
    await ws.select(street.path)
    ws.edit(ws.selected!.text.replace('Niedernstrasse', 'Niedernstraße'))
    expect(await ws.finish(undefined, { wait: false })).toBe(true)
    const data = (path: string) => ws.entries.find((e) => e.path === path)?.data
    expect(data(three.path)?.address).toBe('Niedernstraße 3, 29493 Schnackenburg')
    expect(data(town.path)?.address).toBe('Niedernstraße 5')
    expect(data(shop.path)?.address).toBe('Niedernstrasse 1')
    expect(uid('x')).toHaveLength(26)
  })
})
