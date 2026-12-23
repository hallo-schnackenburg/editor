import { nameOf } from '@editor/core'
import { describe, expect, it } from 'vitest'
import type { Agent, AssistAnswer, AssistRequest } from '../src/agent.js'
import { Assistant } from '../src/assistant.svelte.js'
import { makeEntry, withText, type Entry } from '../src/logic.js'

const place = makeEntry('entities/places/schnackenburg.yaml', 'id: schnackenburg\ntype: place\nname:\n  - value: Schnackenburg\nkind: locality\npostal_code: "29493"\n', 'sha')
const org = (extra = '') => makeEntry('entities/events/feuerwehr.yaml', `id: feuerwehr\ntype: event\nname:\n  - value: Fest der Feuerwehr Schnackenburg\n${extra}`, 'sha')

/** The little of a workspace the helper needs: the open entry, all entries, and the text of the open entry replaced. */
function stand(entry: Entry, answers: (request: AssistRequest) => AssistAnswer, gap = 0) {
  const state = { entries: [entry, place], editable: true, fresh: false, requests: [] as AssistRequest[] }
  const ws = {
    get entries() { return state.entries },
    get selected() { return state.entries[0] },
    get editable() { return state.editable },
    isNew: () => state.fresh,
    edit: (text: string) => { state.entries = [withText(state.entries[0], text), ...state.entries.slice(1)] },
    setTextOf: (path: string, text: string) => { state.entries = state.entries.map((e) => (e.path === path ? withText(e, text) : e)) },
    make: (_type: string, name: string, options: { parent?: string; kind?: string } = {}) => {
      const id = name.toLowerCase().replace(/\W+/g, '-')
      state.entries = [...state.entries, makeEntry(`entities/places/${id}.yaml`, `id: ${id}\ntype: place\nname:\n  - value: ${name}\n${options.kind ? `kind: ${options.kind}\n` : ''}${options.parent ? `parent:\n  - value: ${options.parent}\n` : ''}`, undefined, '')]
      return id
    },
  }
  const agent: Agent = { respond: async () => [], assist: async (request) => { state.requests.push(request); return answers(request) } }
  const assistant = new Assistant(ws as never, agent, 0, gap)
  return { state, ws, assistant }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('the helper', () => {
  it('enters what comes back into empty fields and marks them', async () => {
    const { ws, assistant } = stand(org(), (r) => (r.stage === 'fields' ? { fields: { place: ['schnackenburg'] } } : { fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.place).toEqual([{ value: 'schnackenburg' }])
    expect(Object.keys(assistant.filled[ws.selected.path])).toEqual(['place'])
  })

  it('asks only for fields that are empty and not the name, and never for other texts or addresses', async () => {
    const { state, ws, assistant } = stand(org('place: [{ value: schnackenburg }]\n'), () => ({ fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    const open = state.requests[0].open
    expect(open).not.toContain('place')
    expect(open).not.toContain('name')
    expect(open).toContain('description')
    expect(open).not.toContain('note')
  })

  it('does nothing while Auto is switched off, and looks at the open entry when it is switched on', async () => {
    const { state, ws, assistant } = stand(org(), () => ({ fields: { place: ['schnackenburg'] } }))
    assistant.setOn(false)
    assistant.nudge(ws.selected.path)
    await settle()
    expect(state.requests).toHaveLength(0)
    expect(ws.selected.data?.place).toBeUndefined()
    assistant.setOn(true)
    await settle()
    expect(ws.selected.data?.place).toEqual([{ value: 'schnackenburg' }])
  })

  it('does not overwrite what was typed while the answer was on its way', async () => {
    const holder: { ws?: { edit(text: string): void; selected: Entry } } = {}
    let typed = false
    const { ws, assistant } = stand(org(), () => {
      if (!typed) holder.ws!.edit(holder.ws!.selected.text + 'place: [{ value: gummern }]\n')
      typed = true
      return { fields: { place: ['schnackenburg'] } }
    })
    holder.ws = ws
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.place).toEqual([{ value: 'gummern' }])
  })

  it('takes back what it entered', async () => {
    const { ws, assistant } = stand(org(), () => ({ fields: { place: ['schnackenburg'] } }))
    assistant.nudge(ws.selected.path)
    await settle()
    assistant.undo(ws.selected.path, 'place')
    expect(ws.selected.data?.place).toBeUndefined()
    expect(assistant.filled[ws.selected.path]?.place).toBeUndefined()
  })

  it('does not ask for a name that is too short, nor when nothing changed since the last question', async () => {
    const short = stand(makeEntry('entities/organizations/x.yaml', 'id: x\ntype: organization\nname:\n  - value: Ab\n', 'sha'), () => ({ fields: {} }))
    short.assistant.nudge(short.ws.selected.path)
    await settle()
    expect(short.state.requests).toHaveLength(0)
    const same = stand(org(), () => ({ fields: {} }))
    same.assistant.nudge(same.ws.selected.path)
    await settle()
    same.assistant.nudge(same.ws.selected.path)
    await settle()
    expect(same.state.requests.filter((r) => r.stage === 'fields')).toHaveLength(1)
  })

  it('keeps the source of a value that comes from the map', async () => {
    const entry = makeEntry('entities/places/gummern/3.yaml', 'id: gummern/3\ntype: place\nname:\n  - value: Gummern 3\nkind: building\nparent:\n  - value: schnackenburg\n', 'sha')
    const { ws, assistant } = stand(entry, (r) => (r.stage === 'location' ? { fields: { location: { lat: 52.98, lon: 11.57 } }, source: { location: 'OpenStreetMap: x' } } : { fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.location).toEqual({ lat: 52.98, lon: 11.57 })
    expect(assistant.filled[ws.selected.path].location.source).toBe('OpenStreetMap: x')
  })
})

describe('the helper and the postal code', () => {
  const place = (kind: string) => makeEntry('entities/places/gummern.yaml', `id: gummern\ntype: place\nname:\n  - value: Gummern\nkind: ${kind}\n`, 'sha')
  it('asks the map for the postal code of a locality, not of other places, and never the model', () => {
    const { assistant } = stand(place('locality'), () => ({ fields: {} }))
    expect(assistant.openFields(place('locality'), 'location')).toEqual(['location', 'postal_code', 'links'])
    expect(assistant.openFields(place('street'), 'location')).toEqual(['location', 'links'])
    const county = place('locality')
    county.data = { ...county.data, subtype: 'county' }
    expect(assistant.openFields(county, 'location')).toEqual(['links'])
    expect(assistant.openFields(place('locality'), 'fields')).not.toContain('postal_code')
  })
})

describe('the helper and a postal code from above', () => {
  it('takes the postal code of the place above without asking the map, and says where it is from', async () => {
    const entry = makeEntry('entities/places/kern.yaml', 'id: kern\ntype: place\nname:\n  - value: Schnackenburg (Kern)\nkind: locality\nsubtype: district\nparent:\n  - value: schnackenburg\n', 'sha')
    const { state, ws, assistant } = stand(entry, () => ({ fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.postal_code).toBe('29493')
    expect(assistant.filled[ws.selected.path].postal_code.source).toBe('Von Schnackenburg')
    expect(state.requests.flatMap((r) => r.open)).not.toContain('postal_code')
  })
})

describe('the helper and what it can fill', () => {
  const entry = (kind: string, extra = '') => makeEntry('entities/places/x.yaml', `id: x
type: place
name:
  - value: Elbstraße 9
kind: ${kind}
${extra}`, 'sha')
  it('asks the web for the address of a building only, and for a link only of places and organizations', () => {
    const club = makeEntry('entities/organizations/club.yaml', 'id: club\ntype: organization\nname:\n  - value: Verein\n', 'sha')
    const { assistant } = stand(entry('building'), () => ({ fields: {} }))
    expect(assistant.openFields(entry('building'), 'location')).toContain('address')
    expect(assistant.openFields(entry('street'), 'location')).not.toContain('address')
    expect(assistant.openFields(club, 'location')).toContain('links')
    expect(assistant.openFields(club, 'location')).not.toContain('address')
  })
  it('leaves the names to the person, and fills again what was emptied, at the next change', async () => {
    const { state, ws, assistant } = stand(entry('street'), (r) => (r.stage === 'fields' ? { fields: { tags: ['Straße'] } } : { fields: {} }))
    expect(assistant.openFields(ws.selected, 'fields')).not.toContain('name')
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.tags).toEqual(['Straße'])
    expect(state.requests.length).toBeGreaterThan(0)
  })
  it('knows the kind of a place from how its name ends, without asking', async () => {
    const named = (name: string) => makeEntry('entities/places/y.yaml', `id: y
type: place
name:
  - value: ${name}
`, 'sha')
    const { ws, assistant } = stand(named('Elbstraße'), () => ({ fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.kind).toBe('street')
    expect(assistant.filled[ws.selected.path].kind.source).toBe('aus dem Namen')
  })
})

describe('the helper and the parent', () => {
  it('sets the parent of a place', async () => {
    const entry = makeEntry('entities/places/fischerhaus.yaml', 'id: fischerhaus\ntype: place\nname:\n  - value: Fischerhaus\nkind: building\n', 'sha')
    const { state, ws, assistant } = stand(entry, (r) => (r.stage === 'fields' ? { fields: { parent: 'schnackenburg' } } : { fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.parent).toEqual([{ value: 'schnackenburg' }])
  })
})

describe('the helper and what the map says about a place', () => {
  const named = (extra: string) => makeEntry('entities/places/stresow.yaml', `id: stresow\ntype: place\nname:\n  - value: Stresow\n${extra}`, 'sha')
  const aulosen = makeEntry('entities/places/aulosen.yaml', 'id: aulosen\ntype: place\nname:\n  - value: Aulosen\nkind: locality\n', 'sha')
  const map = (r: AssistRequest): AssistAnswer =>
    r.stage === 'kind' ? { fields: { kind: 'locality', subtype: 'hamlet', parent: 'aulosen' }, source: { kind: 'OpenStreetMap: Stresow' } } : { fields: {} }

  it('sets kind, rank and the place above where they are empty', async () => {
    const { state, ws, assistant } = stand(named(''), map)
    state.entries = [named(''), place, aulosen]
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data).toMatchObject({ kind: 'locality', subtype: 'hamlet', parent: [{ value: 'aulosen' }] })
    expect(state.requests.find((r) => r.stage === 'kind')?.open).toEqual(['kind', 'subtype', 'use', 'parent', 'address', 'location', 'links', 'postal_code'])
  })

  it('treats the kind "Ort" of a new place as not chosen yet, but not that of a saved place', async () => {
    const water = (r: AssistRequest): AssistAnswer => (r.stage === 'kind' ? { fields: { kind: 'water' } } : { fields: {} })
    const fresh = stand(named('kind: locality\n'), water)
    fresh.state.fresh = true
    fresh.assistant.nudge(fresh.ws.selected.path)
    await settle()
    expect(fresh.ws.selected.data?.kind).toBe('water')
    const saved = stand(named('kind: locality\n'), water)
    saved.assistant.nudge(saved.ws.selected.path)
    await settle()
    expect(saved.ws.selected.data?.kind).toBe('locality')
  })
})

describe('the helper and an old Ortsteil', () => {
  it('makes a place of the kind "district" a locality with that rank', async () => {
    const old = makeEntry('entities/places/holtorf.yaml', 'id: holtorf\ntype: place\nname:\n  - value: Holtorf\nkind: district\nparent:\n  - value: schnackenburg\n', 'sha')
    const { ws, assistant } = stand(old, () => ({ fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data).toMatchObject({ kind: 'locality', subtype: 'district' })
  })
})

describe('the helper and the places above', () => {
  const stresow = makeEntry('entities/places/stresow.yaml', 'id: stresow\ntype: place\nname:\n  - value: Stresow\n', 'sha')
  const chain = (r: AssistRequest): AssistAnswer =>
    r.stage === 'kind' && nameOf(r.data) === 'Stresow'
      ? { fields: { kind: 'locality', subtype: 'hamlet' }, above: [{ name: 'Aulosen', subtype: 'district' }, { name: 'Aland', subtype: 'municipality' }, { name: 'Sachsen-Anhalt', subtype: 'state' }] }
      : { fields: {} }

  it('makes the places that are missing, from the top down, marks them, and puts the nearest into "In"', async () => {
    const { state, ws, assistant } = stand(stresow, chain)
    assistant.nudge(ws.selected.path)
    await settle()
    await settle()
    const byName = (name: string) => state.entries.find((e) => nameOf(e.data) === name)!
    expect(byName('Sachsen-Anhalt').data).toMatchObject({ kind: 'locality', subtype: 'state' })
    expect(byName('Sachsen-Anhalt').data?.parent).toBeUndefined()
    expect(byName('Aland').data).toMatchObject({ subtype: 'municipality', parent: [{ value: 'sachsen-anhalt' }] })
    expect(byName('Aulosen').data).toMatchObject({ subtype: 'district', parent: [{ value: 'aland' }] })
    expect(ws.selected.data).toMatchObject({ kind: 'locality', subtype: 'hamlet', parent: [{ value: 'aulosen' }] })
    expect(Object.keys(assistant.made).sort()).toEqual(['entities/places/aland.yaml', 'entities/places/aulosen.yaml', 'entities/places/sachsen-anhalt.yaml'])
    expect(Object.keys(assistant.filled['entities/places/aland.yaml'])).toEqual(['kind', 'subtype', 'parent'])
    assistant.seen('entities/places/aland.yaml')
    expect(assistant.made['entities/places/aland.yaml']).toBeUndefined()
  })

  it('saves the places it made, but not the entry that is open', async () => {
    const { state, ws, assistant } = stand(stresow, chain)
    const saved: string[][] = []
    ;(ws as unknown as { sync: unknown }).sync = async (o: { only?: Set<string> }) => (saved.push([...(o.only ?? [])].sort()), true)
    assistant.nudge(ws.selected.path)
    await settle()
    await settle()
    await settle()
    expect(state.entries.length).toBeGreaterThan(2)
    expect(saved.flat()).toContain('entities/places/aland.yaml')
    expect(saved.flat()).not.toContain(ws.selected.path)
  })

  it('looks at the place a complete entry lies in, and makes what is missing above it', async () => {
    const museum = makeEntry('entities/places/museum.yaml', 'id: museum\ntype: place\nname:\n  - value: Grenzlandmuseum\nkind: building\nuse:\n  - value: museum\nparent:\n  - value: schnackenburg\naddress: Am Markt 4\nlocation: { lat: 53.03, lon: 11.56 }\nlinks:\n  - label: Wikipedia\n    url: https://de.wikipedia.org/wiki/X\n', 'sha')
    const { state, ws, assistant } = stand(museum, (r) =>
      r.stage === 'kind' && nameOf(r.data) === 'Schnackenburg'
        ? { fields: { kind: 'locality', subtype: 'city' }, above: [{ name: 'Landkreis Lüchow-Dannenberg', subtype: 'county' }] }
        : { fields: {} },
    )
    assistant.nudge(ws.selected.path)
    for (let i = 0; i < 6; i++) await settle()
    expect(state.entries.find((e) => nameOf(e.data) === 'Landkreis Lüchow-Dannenberg')?.data).toMatchObject({ kind: 'locality', subtype: 'county' })
    expect(state.entries.find((e) => e.data?.id === 'schnackenburg')?.data?.subtype).toBe('city')
  })

  it('puts a building with a street in its address into that street, made if it is missing', async () => {
    const house = makeEntry('entities/places/elbstr-9.yaml', 'id: elbstr-9\ntype: place\nname:\n  - value: Elbstr. 9\nkind: building\nuse:\n  - value: dwelling\nparent:\n  - value: schnackenburg\naddress: Elbstraße 9, 29493 Schnackenburg\nlocation: { lat: 53.03, lon: 11.56 }\n', 'sha')
    const { state, ws, assistant } = stand(house, () => ({ fields: {} }))
    assistant.nudge(ws.selected.path)
    for (let i = 0; i < 4; i++) await settle()
    const street = state.entries.find((e) => nameOf(e.data) === 'Elbstraße')
    expect(street?.data).toMatchObject({ kind: 'street', parent: [{ value: 'schnackenburg' }] })
    expect(state.entries[0].data?.parent).toEqual([{ value: street?.data?.id }])
    // a second look does not make it again
    assistant.nudge(ws.selected.path)
    for (let i = 0; i < 4; i++) await settle()
    expect(state.entries.filter((e) => nameOf(e.data) === 'Elbstraße')).toHaveLength(1)
  })

  it('does not make a place twice when one of that name is there', async () => {
    const { state, ws, assistant } = stand(stresow, chain)
    state.entries = [stresow, place, makeEntry('entities/places/aland.yaml', 'id: aland-id\ntype: place\nname:\n  - value: Aland\nkind: locality\n', 'sha')]
    assistant.nudge(ws.selected.path)
    await settle()
    await settle()
    expect(state.entries.filter((e) => nameOf(e.data) === 'Aland')).toHaveLength(1)
    expect(state.entries.find((e) => nameOf(e.data) === 'Aulosen')?.data?.parent).toEqual([{ value: 'aland-id' }])
  })
})

describe('the helper when the question about the kind fails', () => {
  it('still asks the others', async () => {
    const entry = makeEntry('entities/places/luetkenwisch.yaml', 'id: luetkenwisch\ntype: place\nname:\n  - value: Lütkenwisch\n', 'sha')
    const { ws, assistant } = stand(entry, (r) => {
      if (r.stage === 'kind') throw new Error('500')
      return r.stage === 'fields' ? { fields: { kind: 'locality' } } : { fields: {} }
    })
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.kind).toBe('locality')
  })
})

describe('the helper and a place above that is incomplete', () => {
  it('looks at it too, and goes on from there', async () => {
    const lutken = makeEntry('entities/places/luetkenwisch.yaml', 'id: luetkenwisch\ntype: place\nname:\n  - value: Lütkenwisch\n', 'sha')
    const lanz = makeEntry('entities/places/lanz.yaml', 'id: lanz\ntype: place\nname:\n  - value: Lanz\n', 'sha')
    const { state, ws, assistant } = stand(lutken, (r) =>
      r.stage !== 'kind' ? { fields: {} }
      : nameOf(r.data) === 'Lütkenwisch' ? { fields: { kind: 'locality', subtype: 'district', parent: 'lanz' } }
      : { fields: { kind: 'locality', subtype: 'municipality' }, above: [{ name: 'Amt Lenzen-Elbtalaue', subtype: 'joint_municipality' }] })
    state.entries = [lutken, place, lanz]
    assistant.nudge(ws.selected.path)
    await settle()
    await settle()
    await settle()
    expect(state.entries.find((e) => nameOf(e.data) === 'Lanz')?.data).toMatchObject({ kind: 'locality', subtype: 'municipality', parent: [{ value: 'amt-lenzen-elbtalaue' }] })
    expect(state.entries.find((e) => nameOf(e.data) === 'Amt Lenzen-Elbtalaue')?.data).toMatchObject({ subtype: 'joint_municipality' })
    expect(Object.keys(assistant.made)).toEqual(['entities/places/amt-lenzen-elbtalaue.yaml'])
  })
})

describe('the helper and the place above a locality', () => {
  it('does not ask the model for the place above a place (the map says), and gives the place it came from as a start for the search', async () => {
    const entry = makeEntry('entities/places/luetkenwisch.yaml', 'id: luetkenwisch\ntype: place\nname:\n  - value: Lütkenwisch\nkind: locality\nsubtype: district\n', 'sha')
    const { state, ws, assistant } = stand(entry, () => ({ fields: {} }))
    expect(assistant.openFields(ws.selected, 'fields')).not.toContain('parent')
    const street = makeEntry('entities/places/s.yaml', 'id: s\ntype: place\nname:\n  - value: Elbstraße 9\nkind: building\n', 'sha')
    expect(assistant.openFields(street, 'fields')).not.toContain('parent')
    assistant.nudge(ws.selected.path)
    await settle()
    expect(state.requests.every((r) => r.near === undefined)).toBe(true)
  })
})

describe('the helper and the description', () => {
  it('asks for a description, and for no other text', () => {
    const entry = makeEntry('entities/places/x.yaml', 'id: x\ntype: place\nname:\n  - value: Lanz\nkind: locality\n', 'sha')
    const { assistant } = stand(entry, () => ({ fields: {} }))
    const open = assistant.openFields(entry, 'fields')
    expect(open).toContain('description')
    expect(open).not.toContain('note')
  })
})

describe('the helper and the Worker', () => {
  it('puts its questions a moment apart, also those of the open entry and of a place in the background, so that the Worker refuses none', async () => {
    const lutken = makeEntry('entities/places/luetkenwisch.yaml', 'id: luetkenwisch\ntype: place\nname:\n  - value: Lütkenwisch\n', 'sha')
    const lanz = makeEntry('entities/places/lanz.yaml', 'id: lanz\ntype: place\nname:\n  - value: Lanz\n', 'sha')
    const times: number[] = []
    const { state, ws, assistant } = stand(lutken, (r) => {
      times.push(Date.now())
      return r.stage !== 'kind' ? { fields: {} } : nameOf(r.data) === 'Lütkenwisch' ? { fields: { kind: 'locality', parent: 'lanz' } } : { fields: { kind: 'locality' } }
    }, 40)
    state.entries = [lutken, place, lanz]
    assistant.nudge(ws.selected.path)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(times.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(30) // timers are a few ms early now and then
  })
})
