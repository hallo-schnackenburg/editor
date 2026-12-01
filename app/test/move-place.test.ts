import { describe, expect, it } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { idOf, makeEntry, placeMove, siblingTarget, type Entry } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'

const SEED: Record<string, string> = {
  'entities/places/schnackenburg.yaml': 'id: schnackenburg\ntype: place\nname: Schnackenburg\nkind: locality\npostal_code: "29493"\n',
  'entities/places/gummern.yaml': 'id: gummern\ntype: place\nname: Gummern\nkind: locality\nparent: schnackenburg\n',
  'entities/places/niedernstrasse.yaml': 'id: 01jz0000000000000000000001\ntype: place\nname: Niedernstraße\nkind: street\nparent: schnackenburg\n',
  'entities/places/am-markt.yaml': 'id: 01jz0000000000000000000002\ntype: place\nname: Am Markt\nkind: square\nparent: schnackenburg\n',
  'entities/places/niedernstrasse-3.yaml':
    'id: 01jz0000000000000000000003\ntype: place\nname: Niedernstraße 3\nkind: building\nparent: 01jz0000000000000000000001\naddress: Niedernstraße 3, 29493 Schnackenburg\n',
  'entities/places/rathaus.yaml': 'id: 01jz0000000000000000000004\ntype: place\nname: Rathaus\nkind: building\nparent: 01jz0000000000000000000001\naddress: Hinter dem Markt 1\n',
  'entities/places/aussichtsturm.yaml': 'id: 01jz0000000000000000000005\ntype: place\nname: Aussichtsturm\nkind: other\nparent: schnackenburg\n',
  'entities/organizations/verein.yaml': 'id: verein\ntype: organization\nname: Verein\nplaces: [01jz0000000000000000000003]\n',
}
const entries = (): Entry[] => Object.entries(SEED).map(([path, text]) => makeEntry(path, text, 'sha'))
const get = (list: Entry[], id: string) => list.find((e) => idOf(e) === id)!

const N = '01jz0000000000000000000001'
const M = '01jz0000000000000000000002'
const H = '01jz0000000000000000000003'

describe('placeMove', () => {
  const all = entries()
  const house = get(all, H)
  const markt = get(all, M)
  const strasse = get(all, N)
  const ort = get(all, 'schnackenburg')
  const gummern = get(all, 'gummern')
  const turm = get(all, '01jz0000000000000000000005')

  it('moves a building from one street to the next: only its parent changes', () => {
    expect(placeMove(house, { parent: markt }, all)).toEqual({ parent: M })
  })
  it('does nothing where it already is', () => {
    expect(placeMove(house, { parent: strasse }, all)).toBeUndefined()
  })
  it('does not put a street in a street, or a place in itself or below', () => {
    expect(placeMove(strasse, { parent: markt }, all)).toBeUndefined()
    expect(placeMove(strasse, { parent: strasse }, all)).toBeUndefined()
    expect(placeMove(ort, { parent: strasse }, all)).toBeUndefined()
  })
  it('puts a street in a locality only, and a square or another place also in a street', () => {
    expect(placeMove(strasse, { parent: gummern }, all)).toEqual({ parent: 'gummern' })
    expect(placeMove(turm, { parent: gummern }, all)).toEqual({ parent: 'gummern' })
    expect(placeMove(turm, { parent: strasse }, all)).toEqual({ parent: N })
    expect(placeMove(markt, { parent: strasse }, all)).toEqual({ parent: N })
    expect(placeMove(strasse, { parent: markt }, all)).toBeUndefined()
  })
  it('puts any place directly under "Orte" (without a parent), if it does not lie there', () => {
    expect(placeMove(gummern, {}, all)).toEqual({})
    expect(placeMove(house, {}, all)).toEqual({})
    expect(placeMove(ort, {}, all)).toBeUndefined()
  })
  it('takes the place a sibling lies in as the target, or "Orte" for one that lies in none', () => {
    const rathaus = get(all, '01jz0000000000000000000004')
    expect(siblingTarget(rathaus, all)?.parent).toBe(strasse)
    expect(placeMove(markt, siblingTarget(rathaus, all)!, all)).toEqual({ parent: N }) // a square beside a house in a street: into the street
    expect(placeMove(house, siblingTarget(markt, all)!, all)).toEqual({ parent: 'schnackenburg' }) // beside a square: into the locality
    expect(placeMove(turm, siblingTarget(strasse, all)!, all)).toBeUndefined() // beside a street that lies in a locality: already there
    expect(siblingTarget(ort, all)).toEqual({})
    expect(siblingTarget(undefined, all)).toBeUndefined()
  })
})

async function started() {
  const ws = new Workspace(new FakeApi(SEED))
  await ws.start()
  ws.stopLive()
  return ws
}

describe('Workspace.movePlace', () => {
  it('moves the house, names it after the new street, makes its address again; id, file and references stay', async () => {
    const ws = await started()
    const error = await ws.movePlace('entities/places/niedernstrasse-3.yaml', { parent: M })
    expect(error).toBeUndefined()
    const moved = ws.entries.find((e) => e.path === 'entities/places/niedernstrasse-3.yaml')
    expect(moved?.data).toMatchObject({ id: H, name: 'Am Markt 3', parent: M, address: 'Am Markt 3, 29493 Schnackenburg' })
    expect(ws.dirty).toEqual([])
  })

  it('keeps the name and a hand-written address of a house that is not named after its street', async () => {
    const ws = await started()
    expect(await ws.movePlace('entities/places/rathaus.yaml', { parent: M })).toBeUndefined()
    expect(ws.entries.find((e) => e.path === 'entities/places/rathaus.yaml')?.data).toMatchObject({ name: 'Rathaus', parent: M, address: 'Hinter dem Markt 1' })
  })

  it('moves a street: what lies in it follows by its parent', async () => {
    const ws = await started()
    expect(await ws.movePlace('entities/places/niedernstrasse.yaml', { parent: 'gummern' }, () => true)).toBeUndefined()
    expect(ws.entries.find((e) => idOf(e) === N)?.data?.parent).toBe('gummern')
    expect(ws.entries.find((e) => idOf(e) === H)?.data?.parent).toBe(N)
  })

  it('puts a place directly under "Orte": its parent is gone', async () => {
    const ws = await started()
    expect(await ws.movePlace('entities/places/gummern.yaml', {})).toBeUndefined()
    expect(ws.entries.find((e) => idOf(e) === 'gummern')?.data?.parent).toBeUndefined()
  })
})

describe('renaming a street', () => {
  const seed = (): Record<string, string> => ({
    ...SEED,
    'entities/places/schnackenburg/niedernstrasse.yaml': 'id: schnackenburg/niedernstrasse\ntype: place\nname: Niedernstrasse\nkind: street\nparent: schnackenburg\n',
    'entities/places/schnackenburg/niedernstrasse/niedernstrasse-3.yaml':
      'id: schnackenburg/niedernstrasse/niedernstrasse-3\ntype: place\nname: "3"\nkind: building\nparent: schnackenburg/niedernstrasse\naddress: Niedernstrasse 3, 29493 Schnackenburg\n',
    'entities/places/schnackenburg/niedernstrasse/rathaus.yaml': 'id: schnackenburg/niedernstrasse/rathaus\ntype: place\nname: Rathaus\nkind: building\nparent: schnackenburg/niedernstrasse\naddress: Niedernstr. 5\n',
    'entities/places/schnackenburg/am-markt/laden.yaml': 'id: schnackenburg/am-markt/laden\ntype: place\nname: Laden\nkind: building\nparent: schnackenburg/am-markt\naddress: Niedernstrasse 1\n',
  })

  it('takes the new name into the addresses of what lies in the street, and only of those', async () => {
    const ws = new Workspace(new FakeApi(seed()))
    await ws.start()
    ws.stopLive()
    await ws.select('entities/places/schnackenburg/niedernstrasse.yaml')
    ws.edit(ws.selected!.text.replace('Niedernstrasse', 'Niedernstraße'))
    expect(await ws.finish(() => true, { wait: false })).toBe(true)
    const data = (path: string) => ws.entries.find((e) => e.path === path)?.data
    expect(data('entities/places/schnackenburg/niedernstrasse/niedernstrasse-3.yaml')?.address).toBe('Niedernstraße 3, 29493 Schnackenburg')
    expect(data('entities/places/schnackenburg/niedernstrasse/rathaus.yaml')?.address).toBe('Niedernstraße 5')
    expect(data('entities/places/schnackenburg/am-markt/laden.yaml')?.address).toBe('Niedernstrasse 1')
  })
})
