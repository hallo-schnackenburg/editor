// The helper that fills in a form while the person types: `POST /assist`. The browser sends what the form holds and which fields the
// helper may fill (empty ones the person has not touched); the answer holds only what is safe to enter. The model never changes anything
// by itself and never supplies coordinates: those come from a search in OpenStreetMap (second stage). What the model says is checked
// field by field here (a choice is one of its options, a reference leads to an entry of the index), the rest is dropped.
// Everything but `handleAssist` is free of the network, so it can be tested on its own.

import { costOf, modelOf, toolChoice } from './usage.js'
import { MODEL, fitsRank, MODEL_ID, nameOf, valueOf, type EntryType } from '@editor/core'
import { CHAT_TYPES, describeTypes, isPlaceholder, type ChatEnv, type IndexEntry } from './chat.js'
import { MAX_BODY, json } from '@editor/lib/common'
import { cachedGet, LEVEL, wikidataChain } from './geo.js'
import type { Auth } from '@editor/lib/session'

export class BadAssist extends Error {}

/** What this Worker can do for the app; the app warns when it is older than it needs (`GET /assist`). */
export const ASSIST_VERSION = 5

/** `fields`: the type and the fields from what the form holds. `location`: the coordinates of the place or organization, from a map search. */
export type Stage = 'fields' | 'location' | 'kind'

export interface AssistRequest {
  /** The model the person chose (haiku, sonnet, opus). */
  model?: string
  stage: Stage
  /** The type of the entry, if the person has chosen it or it is known. */
  type: EntryType | null
  /** What the form holds now (the field values). */
  data: Record<string, unknown>
  /** The fields the helper may fill: empty, and not touched by the person. */
  open: string[]
  /** Entities with their id, type and name, so that references can be set without looking anything up. */
  index: IndexEntry[]
  /** Where the entry is believed to be (a place that led to it): the map search looks there first, for names that exist several times. */
  near?: { lat: number; lon: number }
}

export interface AssistAnswer {
  type?: EntryType
  fields: Record<string, unknown>
  /** Where a value comes from, by field, if it is not the helper's own reading of the name (e.g. the map). */
  source?: Record<string, string>
  /** For a place: the places above it as the map names them, nearest first, up to one that exists (it has an `id`); those without an id are still to be made. */
  above?: { name: string; subtype: string; id?: string }[]
  /** What was done to get there, in German, one line each: shown to the person in the log. */
  notes?: string[]
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const MAX_INDEX = 1500

type FieldDef = { kind: string; of?: string; many?: boolean; options?: Record<string, string>; ref?: readonly string[]; single?: boolean; max?: number }
const fieldsOf = (type: EntryType): Record<string, FieldDef> => MODEL.types[type].fields as unknown as Record<string, FieldDef>

/** What the model may fill: texts, choices, references, tags, the values of a field that are references or choices (what holds now). Never files, texts by role, dates, rules, links or coordinates (those have their own way). */
const FILLABLE = new Set(['string', 'choice', 'ref', 'tags', 'values'])

export function parseAssistRequest(data: unknown): AssistRequest {
  if (!isRecord(data)) throw new BadAssist('Body must be an object.')
  const stage: Stage = data.stage === 'location' ? 'location' : data.stage === 'kind' ? 'kind' : 'fields'
  const type = typeof data.type === 'string' && (CHAT_TYPES as readonly string[]).includes(data.type) ? (data.type as EntryType) : null
  if (!isRecord(data.data)) throw new BadAssist('data must be an object.')
  const open = Array.isArray(data.open) ? data.open.filter((n): n is string => typeof n === 'string').slice(0, 40) : []
  const index = Array.isArray(data.index) ? data.index : []
  if (index.length > MAX_INDEX) throw new BadAssist('Too many entries in the index.')
  const near = isRecord(data.near) && typeof data.near.lat === 'number' && typeof data.near.lon === 'number' ? { lat: data.near.lat, lon: data.near.lon } : undefined
  return {
    model: typeof data.model === 'string' ? data.model : undefined,
    stage,
    type,
    data: data.data,
    open,
    ...(near ? { near } : {}),
    index: index.flatMap((i) => (isRecord(i) && typeof i.id === 'string' && typeof i.type === 'string' && typeof i.name === 'string' ? [{ id: i.id, type: i.type, name: i.name }] : [])),
  }
}

export const ASSIST_PROMPT = `You help a person fill in a form of the editor for the contents of the town of Schnackenburg an der Elbe (places, people, organizations, events, things; a Stadtarchiv). The person is typing; you add what is plain from what they typed, so that they have less to do.

Rules:
- Fill only fields that are listed in "open", and only when you are sure from the name and the other fields. Leaving a field out is always right when in doubt.
- If the type is not known, say which type it is (the "type" of the answer).
- Never make up facts: no coordinates, dates, phone numbers or street addresses that the person did not type.
- description (if it is open): if "facts" is given (text of the German Wikipedia about this very thing), write it from those facts only; else one or two plain German sentences, at most 250 characters, of what the thing is and where it belongs ("Ortsteil der Gemeinde Lanz im Landkreis Prignitz, Brandenburg."). Only what you are sure of about this very thing, no opinions, no dates you are not sure of; leave it out when you do not know it.
- References: use ids from the index only, never an id that is not in it. A place that lies in another place has that place as its parent.
- Names of the town and places are German; "Freiwillige Feuerwehr Schnackenburg" is an organization.
- The gender of a person: only from a first name that is clearly female or male; else leave it out.
- A place has a kind: locality (town, village, Ortsteil: the rank goes in the subtype), street, square, building (what it is used for goes in the field use), grounds (Gelände: a cemetery, a harbour, a sports ground, a dyke), water (Gewässer), crossing (bridge or ferry), or other (then label says in a word what it is: Aussichtspunkt).
- A field that is a list of values takes the plain value here (parent: the id, use: ["museum"]).
- Answer by calling fill. Put the fields in "fields", keyed by their names.

The types and their fields:
`

/** The request to the model: the fixed part (rules and types) and the index come first, so that they can be cached between calls. */
export function buildAssistModelRequest(request: AssistRequest, model: string, facts?: string) {
  const index = request.index.map((e) => `${e.id}|${e.type}|${e.name}`).join('\n')
  return {
    model,
    // No temperature, top_p or top_k: Haiku 5.5 rejects them.
    max_tokens: 700,
    system: [
      { type: 'text', text: ASSIST_PROMPT + describeTypes(), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `The index (id|type|name):\n${index}`, cache_control: { type: 'ephemeral' } },
    ],
    tools: [
      {
        name: 'fill',
        description: 'Say the type (if not known) and the fields to fill in.',
        input_schema: {
          type: 'object',
          properties: { type: { type: 'string', enum: CHAT_TYPES }, fields: { type: 'object', description: 'Field names with their values.' } },
          required: ['fields'],
        },
      },
    ],
    tool_choice: toolChoice(model, 'fill'),
    messages: [{ role: 'user', content: JSON.stringify({ type: request.type, data: request.data, open: request.open, ...(facts ? { facts } : {}) }) }],
  }
}

/** What of the model's answer is safe to enter: known fields in `open`, with values the field accepts. */
export function sanitizeFill(raw: unknown, request: AssistRequest): AssistAnswer {
  const answer: AssistAnswer = { fields: {} }
  if (!isRecord(raw)) return answer
  const type = request.type ?? (typeof raw.type === 'string' && (CHAT_TYPES as readonly string[]).includes(raw.type) ? (raw.type as EntryType) : undefined)
  if (!request.type && type) answer.type = type
  if (!type || !isRecord(raw.fields)) return answer
  const defs = fieldsOf(type)
  const byId = new Map(request.index.map((e) => [e.id, e]))
  const open = new Set(request.open)
  for (const [name, value] of Object.entries(raw.fields)) {
    const def = defs[name]
    if (!def || !FILLABLE.has(def.kind) || !open.has(name) || isPlaceholder(value)) continue
    const ok = clean(def, value, byId)
    if (ok !== undefined) answer.fields[name] = ok
  }
  return answer
}

function clean(def: FieldDef, value: unknown, byId: Map<string, IndexEntry>): unknown {
  if (def.kind === 'values') {
    if (def.of !== 'ref' && def.of !== 'choice') return undefined
    const all = (Array.isArray(value) ? value : [value]).map((v: unknown) => (isRecord(v) ? v.value : v)).filter((v) => v !== 'other')
    const good = all.flatMap((v) => clean({ ...def, kind: def.of!, single: true }, v, byId) ?? []) as string[]
    return good.length === 0 ? undefined : def.many ? good.slice(0, 10) : good[0]
  }
  if (def.kind === 'string') return typeof value === 'string' && value.trim() && value.length <= 500 ? value.trim() : undefined
  if (def.kind === 'choice') return typeof value === 'string' && def.options && value in def.options ? value : undefined
  if (def.kind === 'tags') {
    const tags = Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string' && /^[^\s_][^\n]{0,39}$/.test(t.trim())).map((t) => t.trim()) : []
    return tags.length > 0 ? tags.slice(0, 8) : undefined
  }
  if (def.kind === 'ref') {
    const ids = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && !!byId.get(v) && (def.ref ?? []).includes(byId.get(v)!.type))
    if (ids.length === 0) return undefined
    return def.single ? ids[0] : ids.slice(0, def.max ?? 10)
  }
  return undefined
}

/** The model's answer: the arguments of its `fill` call. */
export function fillOf(response: unknown): unknown {
  const content = isRecord(response) && Array.isArray(response.content) ? response.content : []
  const call = content.find((b) => isRecord(b) && b.type === 'tool_use' && b.name === 'fill')
  return isRecord(call) ? call.input : undefined
}

/** Schnackenburg; places are looked for within about 30 km of it. */
const HOME = { lat: 53.037, lon: 11.568, dLat: 0.27, dLon: 0.45 }

/** The viewbox of a map search: around a point if there is one (a few km), else the surroundings of Schnackenburg. */
const round = (n: number): number => Math.round(n * 1e5) / 1e5
const viewboxOf = (near?: { lat: number; lon: number }): string => (near ? `${round(near.lon - 0.12)},${round(near.lat + 0.08)},${round(near.lon + 0.12)},${round(near.lat - 0.08)}` : `${HOME.lon - HOME.dLon},${HOME.lat + HOME.dLat},${HOME.lon + HOME.dLon},${HOME.lat - HOME.dLat}`)

/**
 * The hit that is meant: with a point (the place that led to the entry) the nearest one within about 15 km; without, the first if all
 * the hits are at one spot. Nothing if it is not clear.
 */
export function pickHit<T extends { lat?: string; lon?: string; name?: string; display_name?: string; osm_id?: number }>(all: T[], near?: { lat: number; lon: number }, name?: string): T | undefined {
  // Hits that carry exactly the name are the ones meant ("Lanz" is not "Lanzer Weg"); the order is by the distance, then by the id, so that the same input always gives the same hit.
  const exact = name ? all.filter((h) => fold(h.name ?? (h.display_name ?? '').split(',')[0]) === fold(name)) : []
  const hits = [...(exact.length > 0 ? exact : all)].sort((a, b) => (a.osm_id ?? 0) - (b.osm_id ?? 0))
  const [first] = hits
  if (!first) return undefined
  const away = (h: T, at: { lat: number; lon: number }) => Math.hypot(Number(h.lat) - at.lat, (Number(h.lon) - at.lon) * 0.6)
  // All at one spot: it is that spot.
  if (hits.every((f) => Math.abs(Number(f.lat) - Number(first.lat)) < 0.003 && Math.abs(Number(f.lon) - Number(first.lon)) < 0.005)) return first
  if (near) {
    const best = [...hits].sort((a, b) => away(a, near) - away(b, near) || (a.osm_id ?? 0) - (b.osm_id ?? 0))[0]
    return away(best, near) < 0.14 ? best : undefined
  }
  // Else the one that is clearly the nearest to Schnackenburg (twice as near as the next).
  const home = { lat: HOME.lat, lon: HOME.lon }
  const sorted = [...hits].sort((a, b) => away(a, home) - away(b, home) || (a.osm_id ?? 0) - (b.osm_id ?? 0))
  return away(sorted[0], home) * 2 < away(sorted[1], home) ? sorted[0] : undefined
}

/** One clear place from OpenStreetMap: nothing if there is none, or if the hits are not the same spot (then it is not clear which is meant). */
export async function locate(query: string, fetchFn: typeof fetch, near?: { lat: number; lon: number }, placesOnly = false): Promise<{ lat: number; lon: number; name: string; postcode?: string } | undefined> {
  const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: '5', addressdetails: '1', 'accept-language': 'de', viewbox: viewboxOf(near), bounded: '1' })
  try {
    const response = await fetchFn(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { 'user-agent': 'editor (schnackenburg.de)', accept: 'application/json' } })
    if (!response.ok) return undefined
    let found = ((await response.json()) as { display_name?: string; lat?: string; lon?: string; category?: string; address?: { postcode?: string } }[]).filter((f) => f.lat && f.lon)
    // The same choice as for the kind: where there are places among the hits, only those count.
    if (placesOnly && found.some((f) => f.category === 'place')) found = found.filter((f) => f.category === 'place')
    if (found.length === 0) return undefined
    const first = pickHit(found, near, query.split(',')[0])
    if (!first) return undefined
    // A postal code only if the hits that have one agree on it (one code of five digits, not a list); with a point, the one of the hit that is meant.
    const codes = [...new Set((near ? [first] : found).map((f) => f.address?.postcode).filter((c): c is string => typeof c === 'string'))]
    const postcode = codes.length === 1 && /^\d{5}$/.test(codes[0]) ? codes[0] : undefined
    return { lat: Math.round(Number(first.lat) * 1e5) / 1e5, lon: Math.round(Number(first.lon) * 1e5) / 1e5, name: first.display_name ?? query, ...(postcode ? { postcode } : {}) }
  } catch {
    return undefined
  }
}

/** The address at a point, from OpenStreetMap: street, number, postal code and place, or nothing if street and number are not both known. */
export async function reverseAddress(lat: number, lon: number, fetchFn: typeof fetch): Promise<string | undefined> {
  const params = new URLSearchParams({ lat: String(lat), lon: String(lon), format: 'jsonv2', zoom: '18', addressdetails: '1', 'accept-language': 'de' })
  try {
    const response = await fetchFn(`https://nominatim.openstreetmap.org/reverse?${params}`, { headers: { 'user-agent': 'editor (schnackenburg.de)', accept: 'application/json' } })
    if (!response.ok) return undefined
    const { address } = (await response.json()) as { address?: Record<string, string> }
    const road = address?.road
    const number = address?.house_number
    if (!road || !number) return undefined
    const place = address.village ?? address.town ?? address.city ?? address.hamlet ?? address.suburb
    return `${road} ${number}${address.postcode && place ? `, ${address.postcode} ${place}` : ''}`
  } catch {
    return undefined
  }
}

const fold = (text: string): string => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** The German Wikipedia article of exactly this name, if there is one that fits: a place must lie near Schnackenburg, an organization's article must mention it. */
export async function wikipedia(name: string, type: string, fetchFn: typeof fetch): Promise<{ label: string; url: string; title: string; extract?: string } | undefined> {
  try {
    const response = await fetchFn(`https://de.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name.trim().replace(/ /g, '_'))}`, { headers: { 'user-agent': 'editor (schnackenburg.de)', accept: 'application/json' } })
    if (!response.ok) return undefined
    const page = (await response.json()) as { type?: string; title?: string; extract?: string; coordinates?: { lat: number; lon: number }; content_urls?: { desktop?: { page?: string } } }
    const url = page.content_urls?.desktop?.page
    if (page.type !== 'standard' || !page.title || !url || fold(page.title) !== fold(name)) return undefined
    const near = !!page.coordinates && Math.abs(page.coordinates.lat - HOME.lat) <= HOME.dLat && Math.abs(page.coordinates.lon - HOME.lon) <= HOME.dLon
    const mentions = /schnackenburg/i.test(page.extract ?? '')
    if (type === 'place' ? !near : !mentions) return undefined
    return { label: 'Wikipedia', url, title: page.title, ...(page.extract ? { extract: page.extract } : {}) }
  } catch {
    return undefined
  }
}

/** What to look for on the map: the address of a place if it has one, else its name with the place it lies in. */
/** A name as the map knows it: without the addition in brackets that tells entries apart ("Schnackenburg (Stadt)"). */
export function plainName(name: string): string {
  return name.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim() || name.trim()
}

export function locationQuery(request: AssistRequest): string | undefined {
  const d = request.data
  const name = nameOf(d) !== undefined ? nameOf(d)!.trim() : typeof d.title === 'string' ? d.title.trim() : ''
  if (!name) return undefined
  if (typeof d.address === 'string' && d.address.trim()) return d.address.trim()
  const parentId = valueOf(d, 'parent')
  const parent = parentId ? plainName(request.index.find((e) => e.id === parentId)?.name ?? '') : ''
  const own = plainName(name)
  return parent && !own.includes(parent) ? `${own}, ${parent}` : own
}

const fromMap = { place: ['hamlet', 'village', 'town', 'city', 'suburb', 'neighbourhood', 'quarter', 'city_district', 'isolated_dwelling', 'locality', 'square'] }

/** The use of a building as the map's tags say it (category and type of a hit), or the name gives it away. */
export function useOfBuilding(category = '', type = '', name = ''): string | undefined {
  const t = type.toLowerCase()
  if (category === 'tourism' && t === 'museum') return 'museum'
  if (category === 'tourism' && ['hotel', 'guest_house', 'hostel', 'motel', 'apartment'].includes(t)) return 'inn'
  if (category === 'amenity') {
    if (t === 'place_of_worship') return 'church'
    if (t === 'townhall') return 'town_hall'
    if (['school', 'kindergarten', 'college'].includes(t)) return 'school'
    if (t === 'fire_station') return 'fire_station'
    if (['restaurant', 'pub', 'cafe', 'bar', 'biergarten', 'fast_food'].includes(t)) return 'inn'
  }
  if (category === 'man_made' && ['tower', 'water_tower', 'lighthouse'].includes(t)) return 'tower'
  if (category === 'man_made' && ['watermill', 'windmill'].includes(t)) return 'mill'
  if (category === 'historic' && ['memorial', 'monument', 'wayside_cross', 'wayside_shrine'].includes(t)) return 'memorial'
  if (category === 'historic' && ['castle', 'city_gate', 'tower', 'fort'].includes(t)) return 'tower'
  if (category === 'building') {
    if (['church', 'chapel', 'cathedral', 'mosque', 'synagogue', 'temple'].includes(t)) return 'church'
    if (['house', 'residential', 'detached', 'semidetached_house', 'terrace', 'apartments', 'farmhouse', 'dormitory'].includes(t)) return 'dwelling'
    if (['farm', 'farm_auxiliary', 'barn', 'stable', 'cowshed', 'greenhouse', 'silo'].includes(t)) return 'farm'
    if (['school', 'kindergarten'].includes(t)) return 'school'
    if (t === 'townhall' || t === 'civic' || t === 'public') return 'town_hall'
    if (t === 'fire_station') return 'fire_station'
    if (['retail', 'commercial', 'shop', 'industrial', 'warehouse'].includes(t)) return 'shop'
    if (['hotel'].includes(t)) return 'inn'
  }
  return useFromName(name)
}

/** The use a name gives away ("Heimatmuseum", "St.-Georg-Kirche", "Feuerwehrhaus"). */
export function useFromName(name: string): string | undefined {
  if (/museum/i.test(name)) return 'museum'
  if (/kirche|kapelle|dom\b/i.test(name)) return 'church'
  if (/rathaus/i.test(name)) return 'town_hall'
  if (/feuerwehr/i.test(name)) return 'fire_station'
  if (/schule|kita|kindergarten/i.test(name)) return 'school'
  if (/mühle/i.test(name)) return 'mill'
  if (/gasthof|gaststätte|gasthaus|hotel|pension|restaurant/i.test(name)) return 'inn'
  if (/denkmal|gedenk/i.test(name)) return 'memorial'
  return undefined
}

/** What kind of place the map says a hit is, and for a locality its rank, for a building its use, for another place what it is; nothing if the hit says nothing clear. */
export function placeKindOf(hit: { category?: string; type?: string; name?: string }): { kind: string; subtype?: string; use?: string; label?: string } | undefined {
  const { category, type = '' } = hit
  const use = useOfBuilding(category, type)
  if (use && category !== 'place' && category !== 'natural' && category !== 'waterway' && category !== 'highway' && !(category === 'man_made' && type === 'bridge')) return { kind: 'building', use }
  if (category === 'place') {
    if (type === 'square') return { kind: 'square' }
    if (type === 'hamlet') return { kind: 'locality', subtype: 'hamlet' }
    if (type === 'village') return { kind: 'locality', subtype: 'village' }
    if (type === 'town' || type === 'city') return { kind: 'locality', subtype: 'city' }
    if (['suburb', 'neighbourhood', 'quarter', 'city_district'].includes(type)) return { kind: 'locality', subtype: 'district' }
    return fromMap.place.includes(type) ? { kind: 'locality' } : undefined
  }
  if (category === 'boundary' && type === 'administrative') return { kind: 'locality' }
  if (category === 'waterway' || (category === 'natural' && ['water', 'bay'].includes(type))) return { kind: 'water' }
  if (category === 'man_made' && type === 'bridge') return { kind: 'crossing' }
  if ((category === 'amenity' && type === 'ferry_terminal') || (category === 'route' && type === 'ferry')) return { kind: 'crossing' }
  if (category === 'highway' && !['bus_stop', 'platform', 'street_lamp', 'crossing'].includes(type)) return { kind: 'street' }
  if (category === 'building') return { kind: 'building', ...(hit.name && useFromName(hit.name) ? { use: useFromName(hit.name) } : {}) }
  if (category === 'leisure' || (category === 'landuse' && type === 'cemetery') || (category === 'amenity' && type === 'grave_yard') || (category === 'tourism' && ['camp_site', 'caravan_site', 'picnic_site'].includes(type))) return { kind: 'grounds' }
  if (['tourism', 'historic', 'natural'].includes(category ?? '') && type in OTHER_PLACES) return { kind: 'other', label: OTHER_PLACES[type] }
  return undefined
}

/** What the map calls a place of no kind of its own. */
const OTHER_PLACES: Record<string, string> = { viewpoint: 'Aussichtspunkt', artwork: 'Kunstwerk', information: 'Infotafel', boundary_stone: 'Grenzstein', ruins: 'Ruine', archaeological_site: 'Bodendenkmal', beach: 'Badestelle', peak: 'Berg' }

/** The places above, as the map names them in the address of a hit, nearest first. */
const ABOVE: Record<string, string> = { hamlet: 'hamlet', neighbourhood: 'district', suburb: 'district', quarter: 'district', city_district: 'district', village: 'village', town: 'city', city: 'city', municipality: 'municipality', county: 'county', state: 'state' }

/** The rank a name gives away ("Amt Lenzen-Elbtalaue", "Samtgemeinde Elbtalaue", "Landkreis Stendal"); it goes before the one the map's key says. */
export function rankFromName(name: string): string | undefined {
  if (/^amt\b/i.test(name)) return 'joint_municipality'
  if (/^samtgemeinde\b/i.test(name)) return 'joint_municipality'
  if (/^(land)?kreis\b/i.test(name)) return 'county'
  return undefined
}

/** The places above as the map names them in the address of a hit (a fallback where Wikidata has nothing), nearest first, up to one that exists. */
function chainFromAddress(first: { address?: Record<string, string> }, own: string, index: AssistRequest['index']): NonNullable<AssistAnswer['above']> {
  const seen = new Set([fold(own)])
  const chain: NonNullable<AssistAnswer['above']> = []
  for (const [key, subtype] of Object.entries(ABOVE)) {
    const name = first.address?.[key]
    if (!name || seen.has(fold(name))) continue
    seen.add(fold(name))
    const existing = index.find((e) => e.type === 'place' && fold(e.name) === fold(name))
    chain.push({ name, subtype: rankFromName(name) ?? subtype, ...(existing ? { id: existing.id } : {}) })
    if (existing) break
  }
  return chain
}

/** The places above as Wikidata has them (P131 upwards), up to one that exists or the state. */
function chainFromWikidata(items: Awaited<ReturnType<typeof wikidataChain>>, own: string, index: AssistRequest['index']): NonNullable<AssistAnswer['above']> {
  const chain: NonNullable<AssistAnswer['above']> = []
  for (const item of items.slice(1)) {
    const subtype = rankFromName(item.label) ?? item.ranks[0]
    if (!item.label || !subtype || fold(item.label) === fold(own)) continue
    const existing = index.find((e) => e.type === 'place' && fold(e.name) === fold(item.label))
    chain.push({ name: item.label, subtype, ...(existing ? { id: existing.id } : {}) })
    if (existing || subtype === 'state') break
  }
  return chain
}

/** The places the first sentence of an article names by their rank ("... der Gemeinde Lanz des Amtes Lenzen-Elbtalaue im Landkreis Prignitz ..."). */
export function chainFromExtract(extract: string, index: AssistRequest['index']): NonNullable<AssistAnswer['above']> {
  const out: NonNullable<AssistAnswer['above']> = []
  const word = /\b(Samtgemeinde|Verbandsgemeinde|Amtes|Amt|Landkreis)\s+([A-ZÄÖÜ][\wäöüß.]*(?:[-–][A-ZÄÖÜ][\wäöüß.]*)*(?:\s\([A-Za-zäöüß]+\))?)/g
  for (const m of extract.slice(0, 400).matchAll(word)) {
    const name = `${m[1] === 'Amtes' ? 'Amt' : m[1]} ${m[2]}`.replace(/[–]/g, '-')
    const subtype = rankFromName(name)
    if (!subtype || out.some((p) => fold(p.name) === fold(name))) continue
    const existing = index.find((e) => e.type === 'place' && fold(e.name) === fold(name))
    out.push({ name, subtype, ...(existing ? { id: existing.id } : {}) })
  }
  return out
}

/**
 * The places above from the sources: Wikidata's chain, and the ones the map names by their rank in the name (Amt, Samtgemeinde, Landkreis)
 * that Wikidata does not hold as "lies in". Nearest first, up to the first one that exists or the state.
 */
function mergeChains(wd: NonNullable<AssistAnswer['above']>, osm: NonNullable<AssistAnswer['above']>): NonNullable<AssistAnswer['above']> {
  const known = new Set(wd.map((p) => fold(p.name)))
  const extra = osm.filter((p) => rankFromName(p.name) && !known.has(fold(p.name)))
  if (extra.length === 0) return wd
  const all = [...wd, ...extra].sort((a, b) => (LEVEL[b.subtype] ?? 3) - (LEVEL[a.subtype] ?? 3))
  const out: typeof all = []
  for (const p of all) {
    out.push(p)
    if (p.id || p.subtype === 'state') break
  }
  return out
}

/** The third question, for a place: what the map and Wikidata say it is (kind, rank), where it is, its postal code and article, and the place it lies in. */
async function placeFromTheWeb(assist: AssistRequest, fetchFn: typeof fetch): Promise<AssistAnswer> {
  const query = locationQuery(assist)
  if (assist.type !== 'place' || !query) return { fields: {} }
  const name = plainName(nameOf(assist.data) ?? '')
  const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: '8', addressdetails: '1', extratags: '1', 'accept-language': 'de', viewbox: viewboxOf(assist.near), bounded: '1' })
  type Hit = { display_name?: string; name?: string; osm_id?: number; lat?: string; lon?: string; category?: string; type?: string; address?: Record<string, string>; extratags?: Record<string, string> }
  let hits: Hit[]
  try {
    const response = await cachedGet(`https://nominatim.openstreetmap.org/search?${params}`, fetchFn)
    if (!response.ok) return { fields: {}, notes: [`Karte: Fehler ${response.status}.`] }
    hits = ((await response.json()) as Hit[]).filter((f) => f.lat && f.lon)
  } catch {
    return { fields: {}, notes: ['Karte: nicht erreichbar.'] }
  }
  // A name often matches roads and houses named after the place too: where there are places among the hits, only those count.
  const places = hits.filter((f) => f.category === 'place')
  if (places.length > 0) hits = places
  const first = pickHit(hits, assist.near, name)
  console.log('assist kind', JSON.stringify({ query, hits: hits.length, near: !!assist.near, picked: first?.display_name ?? null }))
  const shownHits = hits.slice(0, 3).map((h) => h.display_name ?? '?').join(' | ')
  if (!first) return { fields: {}, notes: [hits.length === 0 ? `Karte: keine Treffer für „${query}“.` : `Karte: ${hits.length} Treffer für „${query}“, keiner eindeutig (${shownHits}).`] }
  const notes = [`Karte: ${hits.length} Treffer für „${query}“, gewählt: ${first.display_name ?? '?'}.`]
  const from = `OpenStreetMap: ${first.display_name ?? query}`
  const fields: Record<string, unknown> = {}
  const source: Record<string, string> = {}
  const has = (field: string) => assist.open.includes(field)

  // Wikidata: the item of the chosen object, and the places above it.
  const qid = first.extratags?.wikidata
  const items = qid && /^Q\d+$/.test(qid) ? await wikidataChain(qid, fetchFn) : []
  const own = items[0]
  if (qid && !own) notes.push('Wikidata: keine Antwort.')
  const wd = own ? `Wikidata: ${own.label}` : ''

  // A hit that is an administrative boundary (a Gemeinde) or has a rank in Wikidata is a locality, whatever the map calls it.
  const found = placeKindOf(first) ?? (own?.ranks.length ? { kind: 'locality' } : undefined)
  if (found && has('kind')) Object.assign(fields, { kind: found.kind, ...(found.label ? { label: found.label } : {}) }), (source.kind = from)
  const kind = found?.kind ?? (typeof assist.data.kind === 'string' ? assist.data.kind : '')
  if (kind === 'building' && has('use') && found?.use) Object.assign(fields, { use: [found.use] }), (source.use = from)
  if (kind === 'locality' && has('subtype')) {
    // The rank the administration gives (Gemeinde, Ortsteil) goes before what the map's tag says (village, hamlet).
    if (own?.ranks[0]) Object.assign(fields, { subtype: own.ranks[0] }), (source.subtype = wd)
    else if (found?.subtype) Object.assign(fields, { subtype: found.subtype }), (source.subtype = from)
  }
  if (has('location')) Object.assign(fields, { location: { lat: round(Number(first.lat)), lon: round(Number(first.lon)) } }), (source.location = from)
  if (kind === 'building' && has('address')) {
    // The address a hit carries (street and number); else the one at its coordinates.
    const a = first.address
    const road = a?.road
    const place = a?.village ?? a?.town ?? a?.city ?? a?.hamlet ?? a?.suburb
    const line = road && a?.house_number ? `${road} ${a.house_number}${a.postcode && place ? `, ${a.postcode} ${place}` : ''}` : await reverseAddress(Number(first.lat), Number(first.lon), fetchFn)
    if (line) Object.assign(fields, { address: line }), (source.address = from)
    else notes.push('Adresse: Straße und Hausnummer nicht bekannt.')
  }
  if (kind === 'locality' && has('postal_code')) {
    const code = own?.postcodes.length === 1 ? own.postcodes[0] : /^\d{5}$/.test(first.address?.postcode ?? '') ? first.address!.postcode : undefined
    if (code) Object.assign(fields, { postal_code: code }), (source.postal_code = own?.postcodes.length === 1 ? wd : from)
  }
  if (has('links') && own?.wikipedia) Object.assign(fields, { links: [{ label: 'Wikipedia', url: own.wikipedia.url }] }), (source.links = `Wikipedia: ${own.wikipedia.title}`)

  let above: AssistAnswer['above']
  if (has('parent')) {
    // What the map names, and what the first sentence of the article names: both only by a rank in the name (Amt, Samtgemeinde, Landkreis).
    let extract: string | undefined
    if (own?.wikipedia?.title) {
      try {
        const page = await cachedGet(`https://de.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(own.wikipedia.title.replace(/ /g, '_'))}`, fetchFn)
        if (page.ok) extract = ((await page.json()) as { extract?: string }).extract
      } catch {
        extract = undefined
      }
    }
    const osm = [...chainFromAddress(first, name, assist.index), ...(extract ? chainFromExtract(extract, assist.index) : [])]
    const wdc = items.length > 1 ? chainFromWikidata(items, name, assist.index) : []
    if (wdc.length > 0 && osm.length > 0 && !rankFromName(osm[0].name) && !wdc.some((p) => fold(p.name) === fold(osm[0].name))) notes.push(`Darüber nennen Wikidata „${wdc[0].name}“ und die Karte „${osm[0].name}“; genommen: Wikidata.`)
    // Only places that stand higher than this one: a state lies in none, and a place never lies in one below it (that would make a loop).
    const ownRank = (typeof fields.subtype === 'string' ? fields.subtype : undefined) ?? (typeof assist.data.subtype === 'string' ? assist.data.subtype : undefined) ?? found?.subtype
    const ownLevel = ownRank !== undefined ? LEVEL[ownRank] : undefined
    const higher = (c: NonNullable<AssistAnswer['above']>) => (ownLevel !== undefined ? c.filter((p) => (LEVEL[p.subtype] ?? 99) < ownLevel) : c)
    const pick = (c: NonNullable<AssistAnswer['above']>) => {
      const kept = higher(c)
      if (kept.length < c.length) notes.push(`Übergeordnet ausgelassen: ${c.filter((p) => !kept.includes(p)).map((p) => p.name).join(', ')} (kein höherer Rang).`)
      return kept
    }
    const chain = pick(wdc.length > 0 ? mergeChains(wdc, osm) : osm)
    const via = wdc.length > 0 ? 'Wikidata' : from
    if (chain[0]?.id) Object.assign(fields, { parent: chain[0].id }), (source.parent = via)
    else if (chain.length > 0) above = chain
  }
  // What a place of this rank cannot have (the coordinates of a Landkreis) is not told.
  const rank = fields.subtype ?? assist.data.subtype
  for (const field of Object.keys(fields)) if (!fitsRank(field, rank)) delete fields[field], delete source[field]
  return { fields, ...(Object.keys(source).length > 0 ? { source } : {}), ...(above ? { above } : {}), notes }
}

/** The second question: what the map and Wikipedia say about the entry: coordinates, postal code, the address of a building, the link to an article. Only what is asked for and found. */
async function fromTheWeb(assist: AssistRequest, fetchFn: typeof fetch): Promise<{ fields: Record<string, unknown>; source?: Record<string, string> }> {
  const defs = assist.type ? fieldsOf(assist.type) : {}
  const has = (name: string) => assist.open.includes(name) && name in defs
  const kinds = (defs as Record<string, { applies?: readonly string[] }>).postal_code?.applies
  const fits = (name: string) => assist.type !== 'place' || fitsRank(name, assist.data.subtype)
  const wantsLocation = has('location') && fits('location')
  const wantsCode = has('postal_code') && fits('postal_code') && !!kinds?.includes(String(assist.data.kind))
  const wantsAddress = has('address') && assist.type === 'place' && assist.data.kind === 'building'
  const wantsLink = has('links') && (assist.type === 'place' || assist.type === 'organization')
  const name = (nameOf(assist.data) ?? '').trim()
  const fields: Record<string, unknown> = {}
  const source: Record<string, string> = {}

  let at: { lat: number; lon: number } | undefined = isRecord(assist.data.location) && typeof assist.data.location.lat === 'number' && typeof assist.data.location.lon === 'number' ? { lat: assist.data.location.lat, lon: assist.data.location.lon } : undefined
  if (wantsLocation || wantsCode) {
    const query = locationQuery(assist)
    const found = query ? await locate(query, fetchFn, assist.near, assist.type === 'place' && ['locality', undefined].includes(assist.data.kind as string | undefined)) : undefined
    if (found) {
      const from = `OpenStreetMap: ${found.name}`
      if (wantsLocation) Object.assign(fields, { location: { lat: found.lat, lon: found.lon } }), (source.location = from)
      if (wantsCode && found.postcode) Object.assign(fields, { postal_code: found.postcode }), (source.postal_code = from)
      at = at ?? { lat: found.lat, lon: found.lon }
    }
  }
  if (wantsAddress && at) {
    const address = await reverseAddress(at.lat, at.lon, fetchFn)
    if (address) Object.assign(fields, { address }), (source.address = 'OpenStreetMap')
  }
  if (wantsLink && name && assist.type) {
    const page = await wikipedia(name, assist.type, fetchFn)
    if (page) Object.assign(fields, { links: [{ label: page.label, url: page.url }] }), (source.links = `Wikipedia: ${page.title}`)
  }
  return Object.keys(fields).length === 0 ? { fields } : { fields, source }
}

/** The least time between two calls of one person: a person typing is one call a while, a loop is stopped. */
const MIN_GAP_MS = 600
const lastCall = new Map<string, number>()

/** What the German Wikipedia says about the entry (its summary), as the facts a description may be written from; only when a description is asked for. */
async function factsOf(assist: AssistRequest, fetchFn: typeof fetch): Promise<string | undefined> {
  const name = (nameOf(assist.data) ?? '').trim()
  if (!assist.open.includes('description') || !name || (assist.type !== 'place' && assist.type !== 'organization')) return undefined
  return (await wikipedia(name, assist.type, fetchFn))?.extract?.slice(0, 1200)
}

/** `POST /assist`. Only for signed-in people (the caller checks); the key never reaches the browser. */
export async function handleAssist(request: Request, route: string, session: Auth, env: ChatEnv, fetchFn: typeof fetch, now: () => number = Date.now): Promise<Response | undefined> {
  if (route !== '/assist') return undefined
  if (request.method === 'GET') return json({ version: ASSIST_VERSION, model: MODEL_ID })
  if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
  const asked = lastCall.get(session.login) ?? 0
  if (now() - asked < MIN_GAP_MS) return json({ error: 'Zu viele Anfragen.' }, 429)
  lastCall.set(session.login, now())

  let assist: AssistRequest
  try {
    const raw = await request.text()
    if (raw.length > MAX_BODY) throw new BadAssist('Request too large.')
    assist = parseAssistRequest(JSON.parse(raw))
  } catch (error) {
    return json({ error: error instanceof BadAssist ? error.message : 'Body must be valid JSON.' }, 400)
  }

  if (assist.stage === 'location') return json(await fromTheWeb(assist, fetchFn))
  if (assist.stage === 'kind') return json(await placeFromTheWeb(assist, fetchFn))

  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Der Server hat keinen Anthropic-Schlüssel (server/.secrets).' }, 500)
  let answer: Response
  try {
    answer = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(buildAssistModelRequest(assist, modelOf(assist.model, env), await factsOf(assist, fetchFn))),
    })
  } catch {
    return json({ error: 'Das Modell ist nicht erreichbar.' }, 502)
  }
  if (!answer.ok) {
    const detail = await answer.text().catch(() => '')
    console.error('Anthropic API error (assist)', answer.status, detail)
    let reason = ''
    try {
      reason = String(JSON.parse(detail)?.error?.message ?? '').slice(0, 300)
    } catch {
      // not JSON; keep only the status
    }
    return json({ error: `Das Modell hat mit einem Fehler geantwortet (${answer.status})${reason ? `: ${reason}` : ''}` }, 502)
  }
  const reply = await answer.json()
  const cost = costOf(modelOf(assist.model, env), isRecord(reply) ? reply.usage : undefined)
  return json({ ...sanitizeFill(fillOf(reply), assist), ...(cost ? { cost } : {}) })
}
