// What the open data says about a place, beyond the map search: Wikidata (the administrative chain upwards, the rank, the postal
// code, the German Wikipedia article). All of it is a pure function of the answers of the services, which are cached for a month, so
// the same name gives the same result again and the services are asked as little as possible.

const AGENT = { 'user-agent': 'contents-editor (schnackenburg.de)', accept: 'application/json' }
const TTL = 60 * 60 * 24 * 30

/** A GET through the cache of the edge (where there is one): a service answers a given question once a month. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** The least time between two questions to the map (its rules say one a second); none in the tests. */
export const pacing = { gap: typeof process !== 'undefined' && process.env?.VITEST ? 0 : 1100, next: 0 }
async function paced(url: string): Promise<[string, RequestInit]> {
  if (pacing.gap > 0 && url.includes('nominatim.openstreetmap.org')) {
    const wait = pacing.next - Date.now()
    pacing.next = Math.max(pacing.next, Date.now()) + pacing.gap
    if (wait > 0) await sleep(wait)
  }
  return [url, { headers: AGENT }]
}

export async function cachedGet(url: string, fetchFn: typeof fetch): Promise<Response> {
  const store = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined
  const key = new Request(url)
  try {
    const hit = await store?.match(key)
    if (hit) return hit
  } catch {
    // no cache: ask
  }
  // The services are busy now and then (429, 5xx): a little later, once or twice more. The map is asked no more than once a second.
  let response = await fetchFn(...(await paced(url)))
  for (let attempt = 1; attempt <= 2 && [429, 502, 503, 504].includes(response.status); attempt++) {
    await sleep(900 * attempt)
    response = await fetchFn(...(await paced(url)))
  }
  if (response.ok && store) {
    try {
      const body = await response.clone().text()
      await store.put(key, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${TTL}` } }))
    } catch {
      // not stored: still answered
    }
  }
  return response
}

export interface WikidataPlace {
  qid: string
  label: string
  /** The ranks the types of the item give, from the most to the least administrative. */
  ranks: string[]
  /** The item above (P131): the one that holds now (no end date), the preferred one if there are several. */
  above?: string
  postcodes: string[]
  /** The German Wikipedia article. */
  wikipedia?: { title: string; url: string }
}

const ORDER = ['state', 'county', 'joint_municipality', 'city', 'market_town', 'municipality', 'district', 'village', 'hamlet']

/** How high a rank stands: a place lies only in one that stands higher (a hamlet in a village, a village in a municipality, never the other way round). */
export const LEVEL: Record<string, number> = { state: 0, county: 1, joint_municipality: 2, city: 3, market_town: 3, municipality: 3, district: 4, village: 5, hamlet: 6 }

/** The rank a German type label stands for ("Ortsteil" is a district, "Samtgemeinde" a joint municipality); none if it says nothing about rank. */
export function rankOfLabel(label: string): string | undefined {
  const l = label.toLowerCase()
  if (/samtgemeinde|verbandsgemeinde|verwaltungsgemeinschaft|^amt\b/.test(l)) return 'joint_municipality'
  if (/landkreis|^kreis\b/.test(l)) return 'county'
  if (/bundesland|land der bundesrepublik|^land\b/.test(l)) return 'state'
  if (/flecken/.test(l)) return 'market_town'
  if (/stadt|hansestadt/.test(l)) return 'city'
  if (/gemeinde/.test(l)) return 'municipality'
  if (/ortsteil|ortschaft|stadtteil|gemeindeteil/.test(l)) return 'district'
  if (/^dorf\b/.test(l)) return 'village'
  if (/weiler/.test(l)) return 'hamlet'
  return undefined
}

type Claim = { rank?: string; mainsnak?: { datavalue?: { value?: unknown } }; qualifiers?: Record<string, unknown> }
type Entity = { labels?: { de?: { value: string } }; claims?: Record<string, Claim[]>; sitelinks?: { dewiki?: { title: string; url: string } } }

const idOf = (claim: Claim): string | undefined => {
  const v = claim.mainsnak?.datavalue?.value
  return typeof v === 'object' && v !== null && typeof (v as { id?: unknown }).id === 'string' ? (v as { id: string }).id : undefined
}

/** The statements that hold now: not deprecated, with no end date; the preferred ones first. */
const current = (claims: Claim[] | undefined): Claim[] =>
  (claims ?? []).filter((c) => c.rank !== 'deprecated' && !c.qualifiers?.P582).sort((a, b) => Number(b.rank === 'preferred') - Number(a.rank === 'preferred'))

async function entities(ids: string[], props: string, fetchFn: typeof fetch): Promise<Record<string, Entity>> {
  if (ids.length === 0) return {}
  const params = new URLSearchParams({ action: 'wbgetentities', ids: [...ids].sort().join('|'), props, languages: 'de', sitefilter: 'dewiki', format: 'json', origin: '*' })
  try {
    const response = await cachedGet(`https://www.wikidata.org/w/api.php?${params}`, fetchFn)
    if (!response.ok) return {}
    return ((await response.json()) as { entities?: Record<string, Entity> }).entities ?? {}
  } catch {
    return {}
  }
}

/**
 * The item of a place and the items above it (P131), up to the state or `levels` steps. Each one with its name, its ranks (from its types,
 * most administrative first), its postal codes and its German Wikipedia article. Empty if Wikidata does not answer.
 */
export async function wikidataChain(qid: string, fetchFn: typeof fetch, levels = 5): Promise<WikidataPlace[]> {
  const raw: { qid: string; entity: Entity }[] = []
  const seen = new Set<string>()
  for (let next: string | undefined = qid; next && !seen.has(next) && raw.length < levels; ) {
    seen.add(next)
    const here: string = next
    const entity: Entity | undefined = (await entities([here], 'claims|labels|sitelinks/urls', fetchFn))[here]
    if (!entity) break
    raw.push({ qid: here, entity })
    next = current(entity.claims?.P131).map(idOf).find((id): id is string => !!id)
  }
  // The labels of all the types in one question.
  const typeIds = [...new Set(raw.flatMap((r) => current(r.entity.claims?.P31).map(idOf).filter((id): id is string => !!id)))]
  const types = await entities(typeIds, 'labels', fetchFn)
  return raw.map(({ qid: id, entity }, i) => {
    const ranks = current(entity.claims?.P31)
      .map(idOf)
      .map((t) => (t ? rankOfLabel(types[t]?.labels?.de?.value ?? '') : undefined))
      .filter((r): r is string => !!r)
    const postcodes = current(entity.claims?.P281).map((c) => c.mainsnak?.datavalue?.value).filter((v): v is string => typeof v === 'string' && /^\d{5}$/.test(v))
    return {
      qid: id,
      label: entity.labels?.de?.value ?? '',
      ranks: [...new Set(ranks)].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)),
      ...(raw[i + 1] ? { above: raw[i + 1].qid } : {}),
      postcodes,
      ...(entity.sitelinks?.dewiki ? { wikipedia: entity.sitelinks.dewiki } : {}),
    }
  })
}
