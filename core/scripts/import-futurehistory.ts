// Takes the Future History entries ("sights") of Schnackenburg into the contents database. They are our own: written by Stephan Prieß
// for Hallo Schnackenburg, with pictures used by permission of the archives they come from (named on every object).
//
//   npm run import-futurehistory -- <data repository> <folder for the files> [--write] [--bucket=dev]
//
// Without `--write` nothing is changed or downloaded: the run says what it would do. With it, every sight becomes
//   - a content in the folder "Stadtrundgang": title, teaser, the German text as Markdown (the English half is left out), the main
//     picture and the picture of today together at the top, the tags of Future History, `about` the place it shows;
//   - objects for the main picture, the picture of today, the audio guide and the video (in the object folder "Stadtrundgang"),
//     with year, who made it, licence and where the original is;
//   - the places it shows, as entities with the coordinates of the sight (where the photo was taken), filed in the nearest locality.
// Places that exist already (by name) are used, not made again. The files are put in the layout of the bucket
// (`<folder>/files/ab/cd/<sha256>/original.<ext>`); with `--bucket=dev` (a file in `api/.secrets`) they also go into that bucket.
// A repeated run skips the sights that are there (`import`: from futurehistory, the id of the sight).

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
// @ts-expect-error turndown ships no types
import TurndownService from 'turndown'
import YAML from 'yaml'
import { entryPath, momentOfDay, nameOf, newId } from '../src/index.js'
import { bucketConfig, bucketUploader, type Fetched, type Fetcher, type Uploader } from './import-images.js'

export const SITE = 'https://www.future-history.eu'
const BOUNDS = '11.40,52.95,11.70,53.10'
const USER = 8354
const FOLDER = 'Stadtrundgang'
const AUTHOR = 'Stephan Prieß'
/** What every entry of the import carries: where it comes from. */
const IMPORT = { from: 'futurehistory' }
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp3: 'audio/mpeg', mp4: 'video/mp4' }

/** Those of them that are a choice of our own. */
const LICENSE_KEYS: Record<number, string> = { 14: 'cc0', 15: 'all_rights', 16: 'cc_by_sa', 17: 'cc_by' }

/** The licences of Future History (its taxonomy, vocabulary 5). */
const LICENCES: Record<number, string> = {
  14: 'Gemeinfrei',
  15: 'Alle Rechte vorbehalten',
  16: 'CC BY-SA',
  17: 'CC BY',
  893: 'CC BY-NC-SA',
  2457: 'CC BY-ND',
}

/** The localities a place is filed in: the nearest one to where the sight is. Their points are those of the sights that show them. */
const LOCALITIES: [string, number, number][] = [
  ['Schnackenburg', 53.0367, 11.5672],
  ['Gummern', 53.0157, 11.563],
  ['Kapern', 53.0187, 11.5321],
  ['Holtorf', 53.032, 11.5105],
  ['Lütkenwisch', 53.033, 11.5937],
]

type Kind = 'locality' | 'street' | 'square' | 'building' | 'grounds' | 'water' | 'crossing' | 'other'
/** The place a sight is about. Made if no place of that name exists; `parent: null` files it nowhere (outside our localities). */
export interface PlaceSpec {
  name: string
  kind?: Kind
  /** What a building is used for, one of the options of `use`. */
  use?: string
  /** What a place of the kind other is. */
  label?: string
  parent?: string | null
}
const building = (name: string, use?: string): PlaceSpec => ({ name, kind: 'building', ...(use ? { use } : {}) })
const street = (name: string): PlaceSpec => ({ name, kind: 'street' })
const grounds = (name: string): PlaceSpec => ({ name, kind: 'grounds' })
const other = (name: string, label: string): PlaceSpec => ({ name, kind: 'other', label })
const crossing = (name: string, parent?: null): PlaceSpec => ({ name, kind: 'crossing', ...(parent === null ? { parent } : {}) })
const known = (name: string): PlaceSpec => ({ name })

/**
 * The place each sight shows or is about (by the id of the sight). A sight that is not listed (a person, an event, an aerial view,
 * a newspaper article) is about the nearest locality.
 */
export const PLACES: Record<number, PlaceSpec> = {
  5074: building('Apotheke', 'shop'),
  5075: street('Grabenstraße'),
  5077: building('Windmühle', 'mill'),
  5092: building('St.-Nicolai-Kirche', 'church'),
  5093: crossing('Alandbrücke'),
  5094: known('Marktplatz'),
  5095: building('Amtshaus', 'town_hall'),
  5096: building('Tabakhandel Weber', 'shop'),
  5097: building('Tischlerei Schaedel', 'shop'),
  5098: building('Gasthaus Porath', 'inn'),
  5099: building('Holtorfer Kirche', 'church'),
  5100: building('Hotel Stadt Hamburg', 'inn'),
  5101: building('Alte Schule', 'school'),
  5102: street('Niedernstraße'),
  5103: grounds('Hafen'),
  5105: building('Gastwirtschaft Zur Krone', 'inn'),
  5106: building('Handelshaus Dornblüth', 'shop'),
  5107: crossing('Elbfähre'),
  5108: building('Dorfkirche Kapern', 'church'),
  5110: building('Kaufhaus Beyer', 'shop'),
  5111: building('Amts-Brauhaus'),
  5112: building('Gaststätte Deutsches Haus', 'inn'),
  5113: building('Gemüseladen Röber', 'shop'),
  5114: building('Bäckerei Grömöller', 'shop'),
  5115: building('Gastwirtschaft Schrader', 'inn'),
  5116: building('Schlachterei/Lädchen', 'shop'),
  5117: building('Doktorhaus/Café Witte', 'inn'),
  5118: building('EDEKA Manske', 'shop'),
  5119: building('Künstlerhaus'),
  5120: building('Schuster Grömöller', 'shop'),
  5121: crossing('Königsbrücke', null),
  5122: building('Kirchstraße 1', 'dwelling'),
  5123: known('Kapern'),
  5124: known('Holtorf'),
  5125: street('Alter Postweg'),
  5126: street('Alandstraße'),
  5127: building('Schmiede Burchard', 'shop'),
  5129: building('Bäckerei Oberin', 'shop'),
  5130: building('Alte Poststelle'),
  5133: building('Kohlenhandel Heuer', 'shop'),
  5135: street('Alandstraße'),
  5136: building('Milchgeschäft Behrns', 'shop'),
  5137: street('Alandstraße'),
  5138: building('Post'),
  5139: building('Kleiderfabrik'),
  5140: building('Ziegelei'),
  5141: building('Ehemalige Sparkasse'),
  5142: building('Ehemalige Böttcherei', 'shop'),
  5143: building('Ehemaliges Fischerhaus', 'dwelling'),
  5144: building('Bäckerei Witte', 'shop'),
  5145: building('Ehemalige Volksschule', 'school'),
  5146: building('Schmiede Gernecke', 'shop'),
  5147: other('Zwei Eichen', 'Naturdenkmal'),
  5161: building('Bockwindmühle', 'mill'),
  5165: known('Gummern'),
  5228: known('Schnackenburg'),
  5229: known('Stresow'),
  5230: known('Schnackenburg'),
  5259: street('Gewertsweg'),
  5260: other('Burg Schnackenburg', 'Burgstelle'),
  5263: known('Schnackenburg'),
  5276: other('Burg Schnackenburg', 'Burgstelle'),
  5278: building('Speichergebäude Dornblüth'),
  5281: other('Riesiger Schaukelstuhl', 'Sehenswürdigkeit'),
  5299: building('Ehemaliges Vogts-Haus', 'dwelling'),
  5300: known('Schnackenburg'),
  5301: crossing('Königsbrücke', null),
  5341: other('Drehfunkfeuer', 'Funkanlage'),
  5345: other('Eiche bei Gummern', 'Naturdenkmal'),
  5361: grounds('Landwehr bei Gummern'),
  5362: grounds('Landwehr bei Kapern'),
  5368: other('Böser Ort', 'Flurstück'),
  5372: building('Amtshaus', 'town_hall'),
  5376: building('Hallenhaus', 'dwelling'),
  5377: building('Querdielenhaus', 'dwelling'),
  5378: building('Hof auf einer Wurt', 'farm'),
  5379: other('Fahnenmast am Elbdeich', 'Sehenswürdigkeit'),
  5380: building('Gütemessstelle'),
  5381: street('Alandstraße'),
  5382: grounds('Jüdischer Friedhof'),
  5383: building('Aussichtsturm', 'tower'),
  5384: building('St.-Nicolai-Kirche', 'church'),
  5388: { name: 'Aland', kind: 'water', parent: null },
  5389: building('Zollschiffstation'),
  5391: known('Lütkenwisch'),
  5399: building('Ehemaliges Busunternehmen', 'shop'),
  5401: { name: 'Gandower Grenzturm', kind: 'building', use: 'tower', parent: null },
  5402: other('Alandwerder', 'Flurstück'),
  5405: other('Römisches Feldlager', 'Bodendenkmal'),
  5408: crossing('Königsbrücke', null),
  5416: other('Burg Schnackenburg', 'Burgstelle'),
  5439: building('Gasthaus Porath', 'inn'),
  5484: building('Amts-Brauhaus'),
  5492: building('Kirchstraße 1', 'dwelling'),
}

/** More places a sight is about, besides the one above. */
export const ALSO_ABOUT: Record<number, string[]> = {
  5111: ['Grenzlandmuseum Schnackenburg'],
}

export interface Credit {
  year: number | null
  url: string | null
  licence: number[] | null
  copyright: string | null
  imageSourceURL?: string | null
  author: string | null
}
export interface Sight {
  id: number
  title: { de: string }
  teaser: { de: string | null }
  text: { de: string | null }
  audioURL: { de: string | null }
  videoURL: { de: string | null }
  lat: number
  lng: number
  showYear: boolean
  imageMain: Credit
  imageOverlay: Credit
  userId: number
  tags: number[] | null
  created: number
}
interface Term {
  'Begriff-ID': string
  'Vokabular-ID': string
  name: string
}

const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', emDelimiter: '*', strongDelimiter: '**' })

/** The German text as Markdown: the notice "English version below" and the English half after it are left out. */
export function germanMarkdown(html: string | null): string {
  if (!html) return ''
  let text = html
  if (/English version below/i.test(text)) {
    text = text.replace(/<p>\s*(<[^>]+>\s*)*English version below(\s*<\/[^>]+>)*\s*<\/p>/i, '')
    // The German half ends with its copyright line, followed by an empty paragraph; without that line, at the first empty paragraph.
    const marked = /<p>\s*©[^<]*<\/p>\s*<p>(\s|&nbsp;)*<\/p>/.exec(text)
    const end = marked ? marked.index + marked[0].search(/<\/p>/) + 4 : text.search(/<p>(\s|&nbsp;)*<\/p>/)
    if (end >= 0) text = text.slice(0, end)
  }
  return (turndown.turndown(text) as string)
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The address of the file as uploaded (Future History links scaled copies: `styles/<style>/public/…?itok=…`). */
export const originalUrl = (url: string): string => url.replace(/\/styles\/[^/]+\/public\//, '/').replace(/\?.*$/, '')

/** Who made a picture, where it is from and its licence, as fields of the object: the holder of the rights is where the original is. */
export function creditFields(credit: Credit): Record<string, unknown> {
  const holder = credit.copyright && credit.copyright !== 'null' ? credit.copyright : undefined
  const uri = credit.imageSourceURL || undefined
  const licences = credit.licence ?? []
  const license = licences.map((l) => LICENSE_KEYS[l]).find(Boolean)
  const note = license ? undefined : licences.map((l) => LICENCES[l]).filter(Boolean).join(', ') || undefined
  return {
    ...(credit.author && credit.author !== 'Unbekannt' ? { made_by: [{ value: 'other', label: credit.author }] } : {}),
    ...(holder || uri ? { found_at: [{ value: 'other', label: holder ?? new URL(uri!).hostname.replace(/^www\./, ''), original: true, ...(uri ? { uri } : {}), ...(note ? { note } : {}) }] } : {}),
    ...(license ? { license } : {}),
  }
}

const distance = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180))
export const nearestLocality = (lat: number, lng: number): string => LOCALITIES.reduce((best, l) => (distance([lat, lng], [l[1], l[2]]) < distance([lat, lng], [best[1], best[2]]) ? l : best))[0]

const extOf = (url: string): string => {
  const ext = /\.([a-z0-9]+)$/i.exec(url)?.[1]?.toLowerCase() ?? 'bin'
  return ext === 'jpeg' ? 'jpg' : ext
}
const dump = (data: unknown) => YAML.stringify(data, { lineWidth: 0, blockQuote: 'literal' })
const walk = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : name.endsWith('.yaml') ? [join(dir, name)] : [])) : []
const date = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10)

export interface Plan {
  sights: Sight[]
  skipped: number
  places: string[]
}

export async function importFutureHistory(
  repo: string,
  out: string,
  options: { write: boolean; sights: Sight[]; terms: Term[]; fetch: Fetcher; upload?: Uploader; log?: (line: string) => void },
): Promise<{ contents: number; objects: number; places: number; files: number; uploaded: number }> {
  const log = options.log ?? (() => {})

  // What is there: places and persons by name, folders by name and kind, the sights imported before.
  const places = new Map<string, string>()
  const persons = new Map<string, string>()
  const folders = new Map<string, string>()
  const done = new Set<number>()
  for (const file of [...walk(join(repo, 'entities')), ...walk(join(repo, 'folders')), ...walk(join(repo, 'contents'))]) {
    const data = YAML.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null
    if (!data || typeof data.id !== 'string') continue
    if (data.type === 'place' && nameOf(data)) places.set(nameOf(data)!, data.id)
    if (data.type === 'person' && nameOf(data)) persons.set(nameOf(data)!, data.id)
    if (data.type === 'folder' && typeof data.name === 'string') folders.set(`${data.of}:${data.name}`, data.id)
    const from = data.import as { from?: unknown; id?: unknown } | undefined
    if (data.type === 'content' && from?.from === 'futurehistory' && from.id !== undefined) done.add(Number(from.id))
  }

  const terms = new Map(options.terms.map((t) => [Number(t['Begriff-ID']), t.name]))
  const sights = options.sights.filter((s) => s.userId === USER && !done.has(s.id)).sort((a, b) => a.id - b.id)
  const missingPlaces = new Set<string>()
  for (const s of sights) {
    const spec = PLACES[s.id]
    if (spec && !places.has(spec.name)) {
      if (!spec.kind) throw new Error(`Sicht ${s.id}: den Ort „${spec.name}“ gibt es nicht.`)
      missingPlaces.add(spec.name)
    }
    for (const name of [nearestLocality(s.lat, s.lng), ...(ALSO_ABOUT[s.id] ?? [])])
      if (!places.has(name)) throw new Error(`Sicht ${s.id}: den Ort „${name}“ gibt es nicht.`)
  }
  const fileCount = sights.reduce((n, s) => n + [s.imageMain.url, s.imageOverlay.url, s.audioURL.de, s.videoURL.de].filter(Boolean).length, 0)
  log(`${sights.length} Sichten neu (${options.sights.length - sights.length} schon da oder nicht von uns), ${missingPlaces.size} Orte neu, ${fileCount} Dateien.`)
  if (!options.write) return { contents: 0, objects: 0, places: 0, files: 0, uploaded: 0 }

  const made: [string, string][] = []
  const folderOf = (of: string, name: string, extra: Record<string, unknown> = {}) => {
    const key = `${of}:${name}`
    if (!folders.has(key)) {
      const id = newId()
      folders.set(key, id)
      made.push([entryPath('folder', id), dump({ id, type: 'folder', of, name, ...extra })])
    }
    return folders.get(key)!
  }
  const contentFolder = folderOf('content', FOLDER)
  const objectFolder = folderOf('object', FOLDER, { subtype: 'collection' })
  if (!persons.has(AUTHOR)) {
    const id = newId()
    persons.set(AUTHOR, id)
    made.push([entryPath('person', id), dump({ id, type: 'person', name: [{ value: AUTHOR }], import: IMPORT })])
  }
  const author = persons.get(AUTHOR)!

  // The places, made where the first sight that shows them is.
  let placeCount = 0
  for (const s of sights) {
    const spec = PLACES[s.id]
    if (!spec || places.has(spec.name)) continue
    const id = newId()
    places.set(spec.name, id)
    const parent = spec.parent === null ? undefined : places.get(spec.parent ?? nearestLocality(s.lat, s.lng))
    made.push([
      entryPath('place', id),
      dump({ id, type: 'place', kind: spec.kind, ...(spec.label ? { label: spec.label } : {}), ...(spec.use ? { use: [{ value: spec.use }] } : {}), ...(parent ? { parent: [{ value: parent }] } : {}), name: [{ value: spec.name }], location: { lat: Number(s.lat.toFixed(6)), lon: Number(s.lng.toFixed(6)) }, import: IMPORT }),
    ])
    placeCount++
  }

  let files = 0
  let uploaded = 0
  const store = async (url: string): Promise<Record<string, unknown>> => {
    const { bytes, mime }: Fetched = await options.fetch(url)
    const ext = extOf(url)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const path = `files/${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}/original.${ext}`
    mkdirSync(dirname(join(out, path)), { recursive: true })
    writeFileSync(join(out, path), bytes)
    const type = MIME[ext] ?? mime
    if (options.upload && (await options.upload(path, bytes, type)) === 'uploaded') uploaded++
    files++
    return { role: 'main', original_name: url.split('/').pop(), path, sha256: sha, mime: type, bytes: bytes.length }
  }
  const object = async (kind: string, url: string, fields: Record<string, unknown>): Promise<string> => {
    const id = newId()
    const file = await store(url)
    made.push([entryPath('object', id), dump({ id, type: 'object', kind, ...fields, parent: objectFolder, files: [file], import: { ...IMPORT, url } })])
    return id
  }
  const picture = (s: Sight, credit: Credit) => {
    const year = s.showYear && credit.year ? credit.year : undefined
    return {
      title: s.title.de,
      ...(year ? { date: [{ value: String(year).padStart(4, '0') }], caption: `${s.title.de}, ${year}` } : {}),
      ...creditFields(credit),
    }
  }

  let contents = 0
  for (const s of sights) {
    log(`${s.id} ${s.title.de}`)
    const ids: string[] = []
    let main: string | undefined
    let today: string | undefined
    if (s.imageMain.url) ids.push((main = await object('image', originalUrl(s.imageMain.url), picture(s, s.imageMain))))
    if (s.imageOverlay.url) ids.push((today = await object('image', originalUrl(s.imageOverlay.url), picture(s, s.imageOverlay))))
    if (s.audioURL.de) ids.push(await object('audio', s.audioURL.de, { title: `${s.title.de} (Audioguide)`, made_by: [{ value: author }] }))
    if (s.videoURL.de) ids.push(await object('video', s.videoURL.de, { title: `${s.title.de} (Video)`, made_by: [{ value: author }] }))

    const spec = PLACES[s.id]
    const about = [...new Set([spec ? places.get(spec.name)! : places.get(nearestLocality(s.lat, s.lng))!, ...(ALSO_ABOUT[s.id] ?? []).map((n) => places.get(n)!)])]
    // Old picture and today's in one paragraph: the website shows such a pair as a slider.
    const pictures = [main, today].filter(Boolean).map((id) => `![](object:${id})`).join('\n')
    const body = [pictures, germanMarkdown(s.text.de)].filter(Boolean).join('\n\n')
    const tags = [...new Set((s.tags ?? []).map((t) => terms.get(t)).filter((t): t is string => !!t))]
    const id = newId()
    made.push([
      entryPath('content', id),
      dump({
        id,
        type: 'content',
        title: s.title.de,
        parent: contentFolder,
        author: [{ value: author }],
        about: about.map((value) => ({ value })),
        objects: ids,
        published_at: momentOfDay(date(s.created)),
        text: { body: body || s.title.de, ...(s.teaser.de ? { teaser: s.teaser.de } : {}) },
        ...(tags.length > 0 ? { tags } : {}),
        import: { ...IMPORT, id: String(s.id) },
      }),
    ])
    contents++
  }

  // Written only when every file is fetched and stored.
  for (const [path, text] of made) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
  log(`${contents} Inhalte, ${files} Objekte, ${placeCount} Orte angelegt${options.upload ? `, ${uploaded} Dateien in den Bucket hochgeladen` : ''}.`)
  return { contents, objects: files, places: placeCount, files, uploaded }
}

const getJson = async <T>(url: string): Promise<T> => {
  const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; editor-import)' } })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return (await response.json()) as T
}
const realFetch: Fetcher = async (url) => {
  const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; editor-import)' } })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return { bytes: new Uint8Array(await response.arrayBuffer()), mime: (response.headers.get('content-type') ?? '').split(';')[0] }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [repo, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const flags = process.argv.slice(2).filter((a) => a.startsWith('--'))
  if (!repo || !out) {
    console.error('npm run import-futurehistory -- <data repository> <folder for the files> [--write] [--bucket=dev]')
    process.exit(2)
  }
  const name = flags.find((f) => f.startsWith('--bucket='))?.slice(9)
  const upload = name ? bucketUploader(bucketConfig(readFileSync(new URL(`../../api/.secrets/${name}`, import.meta.url), 'utf8'))) : undefined
  Promise.all([getJson<Sight[]>(`${SITE}/api/1_0/sight/bbox?bounds=${BOUNDS}`), getJson<Term[]>(`${SITE}/de/fh_view/fh_view_taxonomy.json`)])
    .then(([sights, terms]) => importFutureHistory(repo, out, { write: flags.includes('--write'), sights, terms, fetch: realFetch, upload, log: console.log }))
    .catch((error) => {
      console.error(error.message)
      process.exit(1)
    })
}
