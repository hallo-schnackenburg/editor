import { describe, expect, it } from 'vitest'
import { BadAssist, buildAssistModelRequest, fillOf, handleAssist, locationQuery, parseAssistRequest, sanitizeFill, type AssistRequest } from '../src/assist.js'

const index = [
  { id: 'schnackenburg', type: 'place', name: 'Schnackenburg' },
  { id: 'gummern', type: 'place', name: 'Gummern' },
  { id: 'erika-mustermann', type: 'person', name: 'Erika Mustermann' },
]
const request = (over: Partial<AssistRequest> = {}): AssistRequest => ({ stage: 'fields', type: null, data: { name: [{ value: 'Freiwillige Feuerwehr Schnackenburg' }] }, open: ['kind', 'places', 'tags', 'description'], index, ...over })

describe('parsing what the browser sends', () => {
  it('keeps the stage, the type, the open fields and a sane index', () => {
    const parsed = parseAssistRequest({ stage: 'location', type: 'place', data: { name: [{ value: 'x' }] }, open: ['location', 3], index: [...index, { id: 1 }] })
    expect(parsed).toMatchObject({ stage: 'location', type: 'place', open: ['location'] })
    expect(parsed.index).toHaveLength(3)
  })
  it('refuses what is not an object, and too long an index', () => {
    expect(() => parseAssistRequest('x')).toThrow(BadAssist)
    expect(() => parseAssistRequest({ data: {}, index: Array(1600).fill({ id: 'a', type: 'place', name: 'a' }) })).toThrow(/Too many/)
  })
})

describe('what of the answer is entered', () => {
  const org = request({ type: 'organization' })
  it('takes the type when it was not known, and only known fields that are open', () => {
    const answer = sanitizeFill({ type: 'event', fields: { place: ['schnackenburg'], name: 'Hacked', nonsense: 1, tags: ['Feuerwehr', '_stub'] } }, request({ open: ['place', 'tags'] }))
    expect(answer.type).toBe('event')
    expect(answer.fields).toEqual({ place: ['schnackenburg'], tags: ['Feuerwehr'] })
  })
  it('drops references that are not in the index or of the wrong type, and invalid choices', () => {
    const answer = sanitizeFill({ fields: { place: ['nirgends', 'erika-mustermann', { value: 'gummern' }], kind: 'not-a-kind' } }, { ...request({ type: 'event' }), open: ['place', 'kind'] })
    expect(answer.fields).toEqual({ place: ['gummern'] })
  })
  it('takes what a building is used for and the one place it lies in, as plain values', () => {
    const place = { ...request({ type: 'place' }), open: ['use', 'parent'] }
    expect(sanitizeFill({ fields: { use: ['museum', 'palace', 'other'], parent: ['gummern', 'schnackenburg'] } }, place).fields).toEqual({ use: ['museum'], parent: 'gummern' })
  })
  it('never takes coordinates, files or texts, even when they are open', () => {
    const answer = sanitizeFill({ fields: { location: { lat: 1, lon: 2 }, files: [], links: [] } }, { ...org, open: ['location', 'files', 'links'] })
    expect(answer.fields).toEqual({})
  })
  it('is empty for nonsense', () => {
    expect(sanitizeFill('x', org)).toEqual({ fields: {} })
    expect(sanitizeFill({ fields: 3 }, org)).toEqual({ fields: {} })
  })
})

describe('the request to the model', () => {
  it('forces the fill call, and puts the cached parts first', () => {
    const body = buildAssistModelRequest(request(), 'm')
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'fill' })
    expect(body.system.every((b) => b.cache_control.type === 'ephemeral')).toBe(true)
    expect(body.system[1].text).toContain('schnackenburg|place|Schnackenburg')
    expect(JSON.parse(body.messages[0].content).open).toContain('kind')
  })
  it('reads the arguments of the call', () => {
    expect(fillOf({ content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name: 'fill', input: { fields: { a: 1 } } }] })).toEqual({ fields: { a: 1 } })
    expect(fillOf({ content: [] })).toBeUndefined()
  })
})

describe('the map search', () => {
  it('asks for the address, else the name with the place it lies in', () => {
    expect(locationQuery(request({ type: 'place', data: { name: [{ value: 'Gummern 3' }], address: 'Gummern 3, 29493 Schnackenburg' } }))).toBe('Gummern 3, 29493 Schnackenburg')
    expect(locationQuery(request({ type: 'place', data: { name: [{ value: 'Fähranleger' }], parent: 'gummern' } }))).toBe('Fähranleger, Gummern')
    expect(locationQuery(request({ data: { name: [{ value: 'Feuerwehr Schnackenburg' }], parent: 'schnackenburg' } }))).toBe('Feuerwehr Schnackenburg')
  })
})

describe('handleAssist', () => {
  const env = { ANTHROPIC_API_KEY: 'k' }
  let n = 0
  const some = () => ({ login: `p${n++}` }) as never
  const post = (body: unknown) => new Request('https://x/assist', { method: 'POST', body: JSON.stringify(body) })
  const model = (input: unknown): typeof fetch => (async () => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'fill', input }] }))) as never
  let t = 1_000_000
  const clock = () => (t += 5000)

  it('answers with the checked fields', async () => {
    const response = await handleAssist(post({ type: 'event', data: { name: [{ value: 'Feuerwehrfest' }] }, open: ['place'], index }), '/assist', some(), env, model({ fields: { place: ['schnackenburg', 'zzz'] } }), clock)
    expect(await response!.json()).toEqual({ fields: { place: ['schnackenburg'] } })
  })
  it('finds coordinates by the map search, with the source, and never from the model', async () => {
    const map = (async () => new Response(JSON.stringify([{ display_name: 'Feuerwehr, Schnackenburg', lat: '52.9921', lon: '11.5551' }]))) as never
    const response = await handleAssist(post({ stage: 'location', type: 'place', data: { name: [{ value: 'Feuerwehr Schnackenburg' }] }, open: ['location'], index }), '/assist', some(), env, map, clock)
    expect(await response!.json()).toEqual({ fields: { location: { lat: 52.9921, lon: 11.5551 } }, source: { location: 'OpenStreetMap: Feuerwehr, Schnackenburg' } })
  })
  it('takes street and number from the hit, and says when the map has none', async () => {
    const hit = (address: Record<string, string>) => ({ display_name: 'Grenzlandmuseum, Schnackenburg', name: 'Grenzlandmuseum', lat: '53.03', lon: '11.56', category: 'tourism', type: 'museum', address })
    const ask = async (hits: unknown[]) =>
      (await handleAssist(post({ stage: 'kind', type: 'place', data: { name: [{ value: 'Grenzlandmuseum' }] }, open: ['kind', 'use', 'address'], index: [] }), '/assist', some(), env, (async (url: string) => new Response(JSON.stringify(String(url).includes('/reverse') ? {} : hits))) as never, clock))!.json()
    expect(await ask([hit({ road: 'Elbstraße', house_number: '9', postcode: '29493', village: 'Schnackenburg' })])).toMatchObject({ fields: { kind: 'building', use: ['museum'], address: 'Elbstraße 9, 29493 Schnackenburg' } })
    const none = await ask([hit({ village: 'Schnackenburg' })])
    expect(none.fields).not.toHaveProperty('address')
    expect(none.notes).toContain('Adresse: Straße und Hausnummer nicht bekannt.')
  })

  it('asks the map for a name without the addition in brackets', async () => {
    const { locationQuery, plainName } = await import('../src/assist.js')
    expect(plainName('Schnackenburg (Stadt)')).toBe('Schnackenburg')
    expect(locationQuery({ stage: 'kind', type: 'place', data: { name: [{ value: 'Schnackenburg' }], parent: 'stadt' }, open: [], index: [{ id: 'stadt', type: 'place', name: 'Schnackenburg (Stadt)' }] } as never)).toBe('Schnackenburg')
    expect(locationQuery({ stage: 'kind', type: 'place', data: { name: [{ value: 'Lanz (Ort)' }], parent: 'amt' }, open: [], index: [{ id: 'amt', type: 'place', name: 'Amt Lenzen-Elbtalaue' }] } as never)).toBe('Lanz, Amt Lenzen-Elbtalaue')
  })

  it('sends no temperature to the model (Haiku 5.5 rejects it)', async () => {
    const { buildAssistModelRequest } = await import('../src/assist.js')
    expect(buildAssistModelRequest({ stage: 'fields', type: 'place', data: { name: [{ value: 'X' }] }, open: ['description'], index: [] } as never, 'claude-haiku-5-5')).not.toHaveProperty('temperature')
  })

  it('says what a place is: kind, rank and the place above, only what the index knows', async () => {
    const hit = (category: string, type: string, address: Record<string, string> = {}) => ({ display_name: 'Stresow, Aland', lat: '53.0', lon: '11.6', category, type, address })
    const idx = [{ id: 'aulosen', type: 'place', name: 'Aulosen' }, { id: 'aland', type: 'place', name: 'Aland' }]
    const ask = async (hits: unknown[], open = ['kind', 'subtype', 'parent'], data: Record<string, unknown> = { name: 'Stresow' }) =>
      (await handleAssist(post({ stage: 'kind', type: 'place', data, open, index: idx }), '/assist', some(), env, (async () => new Response(JSON.stringify(hits))) as never, clock))!.json()
    expect(await ask([hit('place', 'hamlet', { hamlet: 'Stresow', village: 'Aulosen', municipality: 'Aland' })])).toMatchObject({ fields: { kind: 'locality', subtype: 'hamlet', parent: 'aulosen' }, source: { kind: 'OpenStreetMap: Stresow, Aland', subtype: 'OpenStreetMap: Stresow, Aland', parent: 'OpenStreetMap: Stresow, Aland' } })
    expect(await ask([hit('place', 'suburb')], ['subtype'])).toMatchObject({ fields: { subtype: 'district' } })
    expect(await ask([hit('waterway', 'stream')])).toMatchObject({ fields: { kind: 'water' } })
    expect(await ask([hit('man_made', 'bridge')])).toMatchObject({ fields: { kind: 'crossing' } })
    expect((await ask([hit('shop', 'bakery')])).fields).toEqual({})
    // A road of the same name far away does not make the place unclear.
    const far = { display_name: 'Lanzer Weg, Elsewhere', lat: '53.2', lon: '11.9', category: 'highway', type: 'residential', address: {} }
    expect(await ask([far, hit('place', 'village')], ['kind', 'subtype'])).toMatchObject({ fields: { kind: 'locality', subtype: 'village' } })
    // Places above that do not exist yet are named, nearest first, up to one that exists (or the state).
    expect(await ask([hit('place', 'hamlet', { hamlet: 'Stresow', suburb: 'Neudorf', municipality: 'Aland', county: 'Landkreis Stendal', state: 'Sachsen-Anhalt' })], ['parent'])).toMatchObject({
      fields: {},
      above: [{ name: 'Neudorf', subtype: 'district' }, { name: 'Aland', subtype: 'municipality', id: 'aland' }],
    })
    expect((await ask([hit('place', 'village', { municipality: 'Amt Lenzen-Elbtalaue' })], ['parent'])).above).toEqual([{ name: 'Amt Lenzen-Elbtalaue', subtype: 'joint_municipality' }])
    expect((await ask([hit('place', 'hamlet', { municipality: 'Gemeinde X', county: 'Landkreis Y', state: 'Brandenburg' })], ['parent'])).above).toEqual([
      { name: 'Gemeinde X', subtype: 'municipality' }, { name: 'Landkreis Y', subtype: 'county' }, { name: 'Brandenburg', subtype: 'state' },
    ])
    expect(await ask([hit('place', 'hamlet', { village: 'Aulosen' })], ['kind'])).toMatchObject({ fields: { kind: 'locality' } })
  })
  it('tells no point and no postal code of a Landkreis or a Bundesland', async () => {
    const hit = { display_name: 'Niedersachsen', lat: '53.0', lon: '11.6', category: 'place', type: 'village', address: { postcode: '29451' } }
    const ask = async (stage: string, subtype: string) =>
      (await handleAssist(post({ stage, type: 'place', data: { name: [{ value: 'Niedersachsen' }], kind: 'locality', subtype }, open: ['location', 'postal_code'], index: [] }), '/assist', some(), env, (async () => new Response(JSON.stringify([hit]))) as never, clock))!.json()
    for (const stage of ['kind', 'location']) {
      expect((await ask(stage, 'state')).fields, stage).toEqual({})
      expect(Object.keys((await ask(stage, 'village')).fields).sort(), stage).toEqual(['location', 'postal_code'])
    }
  })
  it('takes the hit next to the place that led to the entry, however many there are, and none when all are far', async () => {
    const at = (name: string, lat: string, lon: string) => ({ display_name: name, lat, lon, category: 'place', type: 'village', address: {} })
    const ask = async (near: { lat: number; lon: number }) =>
      (await handleAssist(post({ stage: 'kind', type: 'place', data: { name: [{ value: 'Lanz' }] }, open: ['kind', 'subtype'], index: [], near }), '/assist', some(), env, (async () => new Response(JSON.stringify([at('Lanz, weit', '53.6', '12.4'), at('Lanz, nah', '53.04', '11.6'), at('Lanz, auch weit', '52.5', '10.9')]))) as never, clock))!.json()
    expect(await ask({ lat: 53.03, lon: 11.59 })).toMatchObject({ fields: { kind: 'locality', subtype: 'village' }, source: { kind: 'OpenStreetMap: Lanz, nah' } })
    expect(await ask({ lat: 52.0, lon: 9.0 })).toMatchObject({ fields: {}, notes: [expect.stringContaining('keiner eindeutig')] })
  })
  it('searches around the place that led to the entry, when it is given', async () => {
    let url = ''
    const spy = (async (u: string) => ((url = u), new Response('[]'))) as never
    await handleAssist(post({ stage: 'kind', type: 'place', data: { name: [{ value: 'Lanz' }] }, open: ['kind'], index: [], near: { lat: 53.0, lon: 11.6 } }), '/assist', some(), env, spy, clock)
    expect(decodeURIComponent(url)).toContain('viewbox=11.48,53.08,11.72,52.92')
  })
  it('finds the postal code of a locality by the map search, only when the hits agree on one', async () => {
    const hit = (code?: string) => ({ display_name: 'Gummern, Schnackenburg', lat: '52.99', lon: '11.55', ...(code ? { address: { postcode: code } } : {}) })
    const ask = async (hits: unknown[], kind = 'locality', open = ['postal_code']) =>
      (await handleAssist(post({ stage: 'location', type: 'place', data: { name: [{ value: 'Gummern' }], kind }, open, index }), '/assist', some(), env, (async () => new Response(JSON.stringify(hits))) as never, clock))!.json()
    expect(await ask([hit('29493')])).toEqual({ fields: { postal_code: '29493' }, source: { postal_code: 'OpenStreetMap: Gummern, Schnackenburg' } })
    expect(await ask([hit('29493'), hit('29493')])).toMatchObject({ fields: { postal_code: '29493' } })
    expect(await ask([hit('29493'), hit('29471')])).toEqual({ fields: {} })
    expect(await ask([hit()])).toEqual({ fields: {} })
    expect(await ask([hit('29493')], 'street')).toEqual({ fields: {} })
    expect(await ask([hit('29493')], 'locality', ['location', 'postal_code'])).toMatchObject({ fields: { location: { lat: 52.99, lon: 11.55 }, postal_code: '29493' } })
  })
  it('makes the address of a building from its coordinates, and a link from a Wikipedia article that fits', async () => {
    const web = (async (url: string) => {
      if (url.includes('/reverse')) return new Response(JSON.stringify({ address: { road: 'Elbstraße', house_number: '9', postcode: '29493', village: 'Schnackenburg' } }))
      if (url.includes('Grenzlandmuseum')) return new Response(JSON.stringify({ type: 'standard', title: 'Grenzlandmuseum', extract: 'In Schnackenburg.', content_urls: { desktop: { page: 'https://de.wikipedia.org/wiki/Grenzlandmuseum' } } }))
      if (url.includes('Schnackenburg')) return new Response(JSON.stringify({ type: 'standard', title: 'Schnackenburg', coordinates: { lat: 53.04, lon: 11.57 }, content_urls: { desktop: { page: 'https://de.wikipedia.org/wiki/Schnackenburg' } } }))
      return new Response('{}', { status: 404 })
    }) as never
    const ask = async (type: string, data: Record<string, unknown>, open: string[]) => (await handleAssist(post({ stage: 'location', type, data, open, index }), '/assist', some(), env, web, clock))!.json()
    expect(await ask('place', { name: [{ value: 'Elbstraße 9' }], kind: 'building', location: { lat: 53.03, lon: 11.56 } }, ['address'])).toEqual({ fields: { address: 'Elbstraße 9, 29493 Schnackenburg' }, source: { address: 'OpenStreetMap' } })
    expect(await ask('place', { name: [{ value: 'Schnackenburg' }], kind: 'locality' }, ['links'])).toEqual({ fields: { links: [{ label: 'Wikipedia', url: 'https://de.wikipedia.org/wiki/Schnackenburg' }] }, source: { links: 'Wikipedia: Schnackenburg' } })
    expect(await ask('organization', { name: [{ value: 'Grenzlandmuseum' }] }, ['links'])).toMatchObject({ fields: { links: [{ label: 'Wikipedia' }] } })
    expect(await ask('organization', { name: [{ value: 'Unbekannt' }] }, ['links'])).toEqual({ fields: {} })
    expect(await ask('person', { name: [{ value: 'Schnackenburg' }] }, ['links'])).toEqual({ fields: {} })
    expect(await ask('place', { name: [{ value: 'Elbstraße 9' }], kind: 'street', location: { lat: 53.03, lon: 11.56 } }, ['address'])).toEqual({ fields: {} })
  })
  it('never takes names from the model: they are the person\'s', () => {
    const request = { stage: 'fields', type: 'place', data: { name: [{ value: 'Elbstraße' }] }, open: ['name'], index } as never
    expect(sanitizeFill({ fields: { name: [{ value: 'Elbstr.' }] } }, request).fields).toEqual({})
  })
  it('finds nothing when the hits are not the same spot', async () => {
    const map = (async () => new Response(JSON.stringify([{ lat: '52.99', lon: '11.55' }, { lat: '52.95', lon: '11.60' }]))) as never
    const response = await handleAssist(post({ stage: 'location', type: 'place', data: { name: [{ value: 'Kirche' }] }, open: ['location'], index }), '/assist', some(), env, map, clock)
    expect(await response!.json()).toEqual({ fields: {} })
  })
  it('holds back a person who asks again at once, and a body that is not valid', async () => {
    const fast = () => 1_000_000_000
    const same = some()
    await handleAssist(post({ data: {}, open: [], index }), '/assist', same, env, model({ fields: {} }), fast)
    expect((await handleAssist(post({ data: {}, open: [], index }), '/assist', same, env, model({ fields: {} }), fast))!.status).toBe(429)
    expect((await handleAssist(new Request('https://x/assist', { method: 'POST', body: 'nope' }), '/assist', some(), env, model({}), clock))!.status).toBe(400)
  })
  it('is none of its business for other routes', async () => {
    expect(await handleAssist(post({}), '/chat', some(), env, model({}), clock)).toBeUndefined()
  })
})

describe('the use of a building', () => {
  it('comes from the tags of the hit, or from the name', async () => {
    const { placeKindOf, useOfBuilding } = await import('../src/assist.js')
    expect(placeKindOf({ category: 'tourism', type: 'museum' })).toEqual({ kind: 'building', use: 'museum' })
    expect(placeKindOf({ category: 'amenity', type: 'place_of_worship' })).toEqual({ kind: 'building', use: 'church' })
    expect(placeKindOf({ category: 'building', type: 'yes', name: 'Feuerwehrhaus Schnackenburg' })).toEqual({ kind: 'building', use: 'fire_station' })
    expect(placeKindOf({ category: 'building', type: 'yes' })).toEqual({ kind: 'building' })
    expect(placeKindOf({ category: 'highway', type: 'residential' })).toEqual({ kind: 'street' })
    expect(placeKindOf({ category: 'landuse', type: 'cemetery' })).toEqual({ kind: 'grounds' })
    expect(placeKindOf({ category: 'tourism', type: 'viewpoint' })).toEqual({ kind: 'other', label: 'Aussichtspunkt' })
    expect(placeKindOf({ category: 'tourism', type: 'attraction' })).toBeUndefined()
    expect(useOfBuilding('building', 'yes', 'Alte Mühle')).toBe('mill')
  })
})
