import { describe, expect, it } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { idOf, moveOf, parentIdOf, siblingTarget } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'
import { mk, uid } from './ids.js'

const schnackenburg = mk('place', 'Schnackenburg', 'name:\n  - value: Schnackenburg\nkind: locality\npostal_code: "29493"\n')
const S = idOf(schnackenburg)
const gummern = mk('place', 'Gummern', 'name:\n  - value: Gummern\nkind: locality\n', S)
const strasse = mk('place', 'Niedernstrasse', 'name:\n  - value: Niedernstraße\nkind: street\n', S)
const markt = mk('place', 'Am Markt', 'name:\n  - value: Am Markt\nkind: square\n', S)
const house = mk('place', 'Niedernstrasse 3', 'name:\n  - value: Niedernstraße 3\nkind: building\naddress: Niedernstraße 3, 29493 Schnackenburg\n', idOf(strasse))
const rathaus = mk('place', 'Rathaus', 'name:\n  - value: Rathaus\nkind: building\naddress: Hinter dem Markt 1\n', idOf(strasse))
const turm = mk('place', 'Aussichtsturm', 'name:\n  - value: Aussichtsturm\nkind: other\n', S)
const natur = mk('folder', 'Natur', 'of: content\nname: Natur\n')
const radfahren = mk('folder', 'Radfahren', 'of: content\nname: Radfahren\n', idOf(natur))
const kultur = mk('folder', 'Kultur', 'of: content\nname: Kultur\n')
const fahrt = mk('content', 'Fahrt', 'title: Fahrt\n', idOf(radfahren))
const web = mk('folder', 'Web', 'of: object\nname: Web\n')
const chor = mk('folder', 'Chor', 'of: object\nname: Chor\n', idOf(web))
const wald = mk('folder', 'Wald', 'of: object\nname: Wald\n', idOf(web))
const bild = mk('object', 'Bild', 'kind: image\ntitle: Bild\n', idOf(chor))
const loose = mk('object', 'Lose', 'kind: image\ntitle: Lose\n')
const all = [schnackenburg, gummern, strasse, markt, house, rathaus, turm, natur, radfahren, kultur, fahrt, web, chor, wald, bild, loose]
const verein = mk('organization', 'Verein', `name:\n  - value: Verein\nrelations:\n  - kind: seat\n    with: ${idOf(house)}\n`)

describe('moveOf: places', () => {
  it('moves a building from one street to the next: only its parent changes', () => {
    expect(moveOf(house, { parent: markt }, all)).toEqual({ parent: idOf(markt) })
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
    expect(moveOf(strasse, { parent: gummern }, all)).toEqual({ parent: idOf(gummern) })
    expect(moveOf(turm, { parent: strasse }, all)).toEqual({ parent: idOf(strasse) })
    expect(moveOf(markt, { parent: strasse }, all)).toEqual({ parent: idOf(strasse) })
  })
  it('puts any place directly under "Orte" (in none), if it does not lie there', () => {
    expect(moveOf(gummern, { places: true }, all)).toEqual({ parent: undefined })
    expect(moveOf(schnackenburg, { places: true }, all)).toBeUndefined()
  })
  it('takes the place a sibling lies in as the target, or "Orte" for one that lies in none', () => {
    expect(siblingTarget(rathaus, all)?.parent).toBe(strasse)
    expect(moveOf(markt, siblingTarget(rathaus, all)!, all)).toEqual({ parent: idOf(strasse) })
    expect(siblingTarget(schnackenburg, all)).toEqual({ places: true })
    expect(siblingTarget(undefined, all)).toBeUndefined()
  })
  it('takes no folder as a target', () => {
    expect(moveOf(house, { folder: natur }, all)).toBeUndefined()
    expect(moveOf(house, { root: 'object' }, all)).toBeUndefined()
  })
})

describe('moveOf: folders and what lies in them', () => {
  it('puts a folder into another, or on the top of its tree; a folder has one parent', () => {
    expect(moveOf(kultur, { folder: natur }, all)).toEqual({ parent: idOf(natur) })
    expect(moveOf(radfahren, { root: 'content' }, all)).toEqual({ parent: undefined })
    expect(moveOf(radfahren, { folder: kultur }, all)).toEqual({ parent: idOf(kultur) })
  })
  it('does not put a folder into itself or into what lies in it', () => {
    expect(moveOf(natur, { folder: natur }, all)).toBeUndefined()
    expect(moveOf(natur, { folder: radfahren }, all)).toBeUndefined()
  })
  it('puts a content into the folder it is dropped on, and takes it out of the one it lay in', () => {
    expect(moveOf(fahrt, { folder: kultur }, all)).toEqual({ parent: idOf(kultur) })
    expect(moveOf(fahrt, { folder: radfahren }, all)).toBeUndefined()
  })
  it('lets an entry lie at the top of its tree, in no folder', () => {
    expect(moveOf(fahrt, { root: 'content' }, all)).toEqual({ parent: undefined })
    expect(moveOf(loose, { root: 'object' }, all)).toBeUndefined()
  })
  it('keeps the kinds apart: a content does not go into a folder of objects, or to the top of another tree', () => {
    expect(moveOf(fahrt, { folder: web }, all)).toBeUndefined()
    expect(moveOf(fahrt, { root: 'object' }, all)).toBeUndefined()
    expect(moveOf(bild, { folder: natur }, all)).toBeUndefined()
    expect(moveOf(web, { folder: natur }, all)).toBeUndefined()
  })
  it('puts an object into the folder it is dropped on', () => {
    expect(moveOf(bild, { folder: wald }, all)).toEqual({ parent: idOf(wald) })
    expect(moveOf(loose, { folder: wald }, all)).toEqual({ parent: idOf(wald) })
    expect(moveOf(chor, { folder: wald }, all)).toEqual({ parent: idOf(wald) })
  })
  it('puts nothing into an entry that is no folder', () => {
    expect(moveOf(bild, { folder: loose }, all)).toBeUndefined()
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
    expect(await ws.move(house.path, { parent: idOf(markt) })).toBeUndefined()
    const moved = ws.entries.find((e) => e.path === house.path)
    expect(moved?.data).toMatchObject({ id: idOf(house), name: [{ value: 'Am Markt 3' }], parent: [{ value: idOf(markt) }], address: 'Am Markt 3, 29493 Schnackenburg' })
    expect(ws.dirty).toEqual([])
  })

  it('moves although another entry has unsaved changes, and leaves those alone', async () => {
    const ws = await started()
    ws.setTextOf(rathaus.path, rathaus.text.replace('Rathaus', 'Rathaus (geändert)'))
    expect(await ws.move(house.path, { parent: idOf(markt) })).toBeUndefined()
    expect(ws.dirty.map((e) => e.path)).toEqual([rathaus.path])
  })

  it('keeps the name and a hand-written address of a house that is not named after its street', async () => {
    const ws = await started()
    expect(await ws.move(rathaus.path, { parent: idOf(markt) })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === rathaus.path)?.data).toMatchObject({ name: [{ value: 'Rathaus' }], parent: [{ value: idOf(markt) }], address: 'Hinter dem Markt 1' })
  })

  it('moves a street: what lies in it follows by its parent, nothing else is touched', async () => {
    const ws = await started()
    expect(await ws.move(strasse.path, { parent: idOf(gummern) })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === strasse.path)?.data?.parent).toEqual([{ value: idOf(gummern) }])
    expect(parentIdOf(ws.entries.find((e) => e.path === house.path))).toBe(idOf(strasse))
  })

  it('puts a place directly under "Orte": its parent is gone', async () => {
    const ws = await started()
    expect(await ws.move(gummern.path, { parent: undefined })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === gummern.path)?.data?.parent).toBeUndefined()
  })

  it('saves the new folder of an object at once, and lets a folder go to the top', async () => {
    const ws = await started()
    expect(await ws.move(bild.path, { parent: idOf(wald) })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === bild.path)?.data?.parent).toBe(idOf(wald))
    expect(await ws.move(chor.path, { parent: undefined })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === chor.path)?.data?.parent).toBeUndefined()
    expect(ws.dirty).toEqual([])
  })

  it('moves a folder and a content by their parent', async () => {
    const ws = await started()
    expect(await ws.move(fahrt.path, { parent: idOf(kultur) })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === fahrt.path)?.data?.parent).toBe(idOf(kultur))
    expect(await ws.move(radfahren.path, { parent: undefined })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === radfahren.path)?.data?.parent).toBeUndefined()
  })
})

describe('Workspace.moveMany', () => {
  it('moves several entries at once: all are in their new places when it returns, and saved together', async () => {
    const ws = await started()
    expect(await ws.moveMany([{ path: bild.path, move: { parent: idOf(wald) } }, { path: loose.path, move: { parent: idOf(wald) } }])).toBeUndefined()
    expect(ws.entries.find((e) => e.path === bild.path)?.data?.parent).toBe(idOf(wald))
    expect(ws.entries.find((e) => e.path === loose.path)?.data?.parent).toBe(idOf(wald))
    expect(ws.dirty).toEqual([])
  })
})

describe('renaming a street', () => {
  it('takes the new name into the addresses of what lies in the street, and only of those', async () => {
    const street = mk('place', 'Elb', 'name:\n  - value: Niedernstrasse\nkind: street\n', S)
    const three = mk('place', 'Elb3', 'name:\n  - value: "3"\nkind: building\naddress: Niedernstrasse 3, 29493 Schnackenburg\n', idOf(street))
    const town = mk('place', 'Elb5', 'name:\n  - value: Rathaus\nkind: building\naddress: Niedernstr. 5\n', idOf(street))
    const shop = mk('place', 'Laden', 'name:\n  - value: Laden\nkind: building\naddress: Niedernstrasse 1\n', idOf(markt))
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
