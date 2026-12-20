import { describe, expect, it } from 'vitest'
import { MODEL_ID } from '@editor/core'
import { ASSIST_VERSION, chainFromExtract, handleAssist, pickHit } from '../src/assist.js'
import { rankOfLabel, wikidataChain } from '../src/geo.js'

const claim = (id: string, over: object = {}) => ({ rank: 'normal', mainsnak: { datavalue: { value: { id } } }, ...over })
const ENTITIES: Record<string, object> = {
  Q1: { labels: { de: { value: 'Stresow' } }, claims: { P31: [claim('T1')], P131: [claim('Q2')], P281: [{ rank: 'normal', mainsnak: { datavalue: { value: '29413' } } }] }, sitelinks: { dewiki: { title: 'Stresow', url: 'https://de.wikipedia.org/wiki/Stresow' } } },
  Q2: { labels: { de: { value: 'Aulosen' } }, claims: { P31: [claim('T2')], P131: [claim('Q0', { qualifiers: { P582: [{}] } }), claim('Q3')] } },
  Q3: { labels: { de: { value: 'Aland' } }, claims: { P31: [claim('T3')], P131: [claim('Q4')] } },
  Q4: { labels: { de: { value: 'Sachsen-Anhalt' } }, claims: { P31: [claim('T4')] } },
  T1: { labels: { de: { value: 'Dorf' } } },
  T2: { labels: { de: { value: 'Ortsteil' } } },
  T3: { labels: { de: { value: 'Gemeinde in Deutschland' } } },
  T4: { labels: { de: { value: 'Land der Bundesrepublik Deutschland' } } },
}
const wikidata = (async (url: string) => {
  const ids = (new URL(url).searchParams.get('ids') ?? '').split('|')
  return new Response(JSON.stringify({ entities: Object.fromEntries(ids.map((id) => [id, ENTITIES[id]])) }))
}) as unknown as typeof fetch

describe('the ranks Wikidata names', () => {
  it('reads German type labels as ranks, most specific words first', () => {
    expect(['Ortsteil', 'Gemeinde in Deutschland', 'Samtgemeinde', 'Landkreis', 'Land der Bundesrepublik Deutschland', 'Dorf', 'Hansestadt', 'Flecken'].map(rankOfLabel)).toEqual(['district', 'municipality', 'joint_municipality', 'county', 'state', 'village', 'city', 'market_town'])
    expect(rankOfLabel('Wüstung')).toBeUndefined()
  })
})

describe('the chain upwards from Wikidata', () => {
  it('follows the statement that holds now, with ranks, postal code and article', async () => {
    const chain = await wikidataChain('Q1', wikidata)
    expect(chain.map((c) => [c.label, c.ranks[0]])).toEqual([['Stresow', 'village'], ['Aulosen', 'district'], ['Aland', 'municipality'], ['Sachsen-Anhalt', 'state']])
    expect(chain[0]).toMatchObject({ postcodes: ['29413'], wikipedia: { url: 'https://de.wikipedia.org/wiki/Stresow' } })
  })
  it('is empty when Wikidata does not answer', async () => {
    expect(await wikidataChain('Q1', (async () => new Response('no', { status: 500 })) as never)).toEqual([])
  })
})

describe('the hit that is meant', () => {
  const at = (display_name: string, lat: string, lon: string, osm_id = 1) => ({ display_name, lat, lon, osm_id })
  it('prefers hits that carry exactly the name, however near the others are', () => {
    const hits = [at('Lanzer Weg, Lenzen', '53.04', '11.6'), at('Lanz, Prignitz', '53.09', '11.5', 2)]
    expect(pickHit(hits, { lat: 53.04, lon: 11.6 }, 'Lanz')?.display_name).toBe('Lanz, Prignitz')
  })
  it('gives the same hit for the same input, the lower id on a tie', () => {
    const hits = [at('A, x', '53.0', '11.6', 9), at('A, y', '53.0', '11.6', 4)]
    expect(pickHit([...hits].reverse(), { lat: 53.0, lon: 11.6 })?.osm_id).toBe(pickHit(hits, { lat: 53.0, lon: 11.6 })?.osm_id)
  })
})

describe('the kind stage with Wikidata', () => {
  const login = { login: 'sven', name: 'Sven', avatar: '' } as never
  const hit = { display_name: 'Stresow, Aland', name: 'Stresow', osm_id: 5, lat: '53.0', lon: '11.6', category: 'place', type: 'hamlet', address: { postcode: '29413' }, extratags: { wikidata: 'Q1' } }
  const fetchFn = (async (url: string) => (url.includes('wikidata') ? wikidata(url) : new Response(JSON.stringify([hit])))) as unknown as typeof fetch
  let t = 0
  const clock = () => (t += 5000)
  const ask = async (open: string[], index: object[] = []) =>
    (await handleAssist(new Request('http://x/assist', { method: 'POST', body: JSON.stringify({ stage: 'kind', type: 'place', data: { name: 'Stresow' }, open, index }) }), '/assist', login, {} as never, fetchFn, clock))!.json() as Promise<{ fields: Record<string, unknown>; above?: unknown[]; source?: Record<string, string>; notes: string[] }>

  it('sets rank, place, postal code and article, and names the places above that do not exist yet', async () => {
    const answer = await ask(['kind', 'subtype', 'location', 'postal_code', 'links', 'parent'])
    expect(answer.fields).toMatchObject({ kind: 'locality', subtype: 'village', location: { lat: 53, lon: 11.6 }, postal_code: '29413', links: [{ label: 'Wikipedia', url: 'https://de.wikipedia.org/wiki/Stresow' }] })
    expect(answer.above).toEqual([{ name: 'Aulosen', subtype: 'district' }, { name: 'Aland', subtype: 'municipality' }, { name: 'Sachsen-Anhalt', subtype: 'state' }])
    expect(answer.source?.location).toContain('OpenStreetMap')
  })
  it('puts the nearest place that exists into "In" and goes no further', async () => {
    const answer = await ask(['parent'], [{ id: 'aland', type: 'place', name: 'Aland' }])
    expect(answer.above).toEqual([{ name: 'Aulosen', subtype: 'district' }, { name: 'Aland', subtype: 'municipality', id: 'aland' }])
  })
  it('adds the Amt that the map names and Wikidata does not hold, between the municipality and the state', async () => {
    const withAmt = { ...hit, address: { municipality: 'Amt Lenzen-Elbtalaue' } }
    const fetchAmt = (async (url: string) => (url.includes('wikidata') ? wikidata(url) : new Response(JSON.stringify([withAmt])))) as unknown as typeof fetch
    const answer = (await handleAssist(new Request('http://x/assist', { method: 'POST', body: JSON.stringify({ stage: 'kind', type: 'place', data: { name: 'Stresow' }, open: ['parent'], index: [] }) }), '/assist', login, {} as never, fetchAmt, clock))!
    expect((await answer.json() as { above: { name: string }[] }).above.map((p) => p.name)).toEqual(['Aulosen', 'Aland', 'Amt Lenzen-Elbtalaue', 'Sachsen-Anhalt'])
  })
  it('gives a state no place above, and leaves out ones that stand lower', async () => {
    const state = (await handleAssist(new Request('http://x/assist', { method: 'POST', body: JSON.stringify({ stage: 'kind', type: 'place', data: { name: 'Stresow', subtype: 'state' }, open: ['parent'], index: [] }) }), '/assist', login, {} as never, fetchFn, clock))!
    expect((await state.json() as { above?: unknown[]; fields: object }).above).toBeUndefined()
  })
  it('takes a boundary of the map, or a hit the map does not call a place, as a locality when Wikidata gives it a rank', async () => {
    for (const [category, type] of [['boundary', 'administrative'], ['shop', 'whatever']]) {
      const odd = { ...hit, category, type }
      const f = (async (url: string) => (url.includes('wikidata') ? wikidata(url) : new Response(JSON.stringify([odd])))) as unknown as typeof fetch
      const r = (await handleAssist(new Request('http://x/assist', { method: 'POST', body: JSON.stringify({ stage: 'kind', type: 'place', data: { name: 'Stresow' }, open: ['kind', 'subtype'], index: [] }) }), '/assist', login, {} as never, f, clock))!
      expect((await r.json() as { fields: object }).fields).toEqual({ kind: 'locality', subtype: 'village' })
    }
  })
  it('asks for nothing that is not open', async () => {
    expect((await ask(['kind'])).fields).toEqual({ kind: 'locality' })
  })
})

describe('the places an article names', () => {
  it('reads Amt, Samtgemeinde and Landkreis from the first sentence', () => {
    const extract = 'Lütkenwisch ist ein bewohnter Gemeindeteil der Gemeinde Lanz des Amtes Lenzen-Elbtalaue im Landkreis Prignitz in Brandenburg.'
    expect(chainFromExtract(extract, [{ id: 'prignitz', type: 'place', name: 'Landkreis Prignitz' }])).toEqual([{ name: 'Amt Lenzen-Elbtalaue', subtype: 'joint_municipality' }, { name: 'Landkreis Prignitz', subtype: 'county', id: 'prignitz' }])
  })
  it('puts the Amt of the article between the municipality and the Landkreis in the kind stage', async () => {
    const login = { login: 'x', name: 'x', avatar: '' } as never
    const hit = { display_name: 'Lütkenwisch, Lanz', name: 'Lütkenwisch', osm_id: 1, lat: '53.1', lon: '11.5', category: 'place', type: 'village', address: {}, extratags: { wikidata: 'Q1' } }
    const f = (async (url: string) => {
      if (url.includes('wikidata')) return wikidata(url)
      if (url.includes('rest_v1')) return new Response(JSON.stringify({ extract: 'Stresow ist ein Ortsteil der Gemeinde Aland des Amtes Test-Land in Sachsen-Anhalt.' }))
      return new Response(JSON.stringify([hit]))
    }) as unknown as typeof fetch
    let t = 0
    const r = (await handleAssist(new Request('http://x/assist', { method: 'POST', body: JSON.stringify({ stage: 'kind', type: 'place', data: { name: 'Lütkenwisch' }, open: ['parent'], index: [] }) }), '/assist', login, {} as never, f, () => (t += 5000)))!
    expect((await r.json() as { above: { name: string }[] }).above.map((p) => p.name)).toEqual(['Aulosen', 'Aland', 'Amt Test-Land', 'Sachsen-Anhalt'])
  })
})

describe('the version', () => {
  it('is told to a signed-in person who asks', async () => {
    const response = await handleAssist(new Request('http://x/assist'), '/assist', { login: 'a' } as never, {} as never, fetch)
    expect(await response!.json()).toEqual({ version: ASSIST_VERSION, model: MODEL_ID })
  })
})
