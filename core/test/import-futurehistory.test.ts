import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import YAML from 'yaml'
import { creditFields, germanMarkdown, importFutureHistory, nearestLocality, originalUrl, type Sight } from '../scripts/import-futurehistory.js'
import type { Fetcher } from '../scripts/import-images.js'

const FILES = 'https://www.future-history.eu/sites/default/files'
const credit = (over: Partial<Sight['imageMain']> = {}): Sight['imageMain'] => ({ year: null, url: null, licence: null, copyright: null, imageSourceURL: null, author: null, ...over })
const sight = (over: Partial<Sight>): Sight => ({
  id: 1,
  title: { de: 'X' },
  teaser: { de: null },
  text: { de: '<p>Text.</p>' },
  audioURL: { de: null },
  videoURL: { de: null },
  lat: 53.0367,
  lng: 11.5672,
  showYear: true,
  imageMain: credit(),
  imageOverlay: credit(),
  userId: 8354,
  tags: [],
  created: 1734252780,
  ...over,
})

const BILINGUAL = '<p><strong><em>English version below</em></strong></p>\r\n\r\n<p>Der Marktplatz&nbsp;ist <em>alt</em>.</p>\r\n\r\n<p>© 2026 Stephan Prieß</p>\r\n\r\n<p>&nbsp;</p>\r\n\r\n<p>The market square is old.</p>\r\n\r\n<p>© 2026 Stephan Prieß</p>\r\n'

const SIGHTS: Sight[] = [
  sight({
    id: 5094,
    title: { de: 'Marktplatz' },
    teaser: { de: 'Blick zur Gaststätte "Stadt Hamburg"' },
    text: { de: BILINGUAL },
    audioURL: { de: `${FILES}/ansicht-audio/aa-1.mp3` },
    imageMain: credit({ year: 1920, url: `${FILES}/styles/ansicht_bild_portal/public/ansicht-pictures/ap-1.jpeg?itok=x`, licence: [15], copyright: 'Wendland-Archiv', imageSourceURL: 'https://www.wendland-archiv.de/details/Marktplatz/41048', author: 'Unbekannt' }),
    imageOverlay: credit({ year: 2025, url: `${FILES}/styles/mc-1000x595/public/ansicht-pictures-overlay/ao-1.jpg?itok=y`, licence: [15], author: 'Stephan Prieß' }),
    tags: [296, 5120],
  }),
  sight({ id: 5126, title: { de: 'Alandstraße' }, lat: 53.0359, lng: 11.5654, imageMain: credit({ year: 1975, url: `${FILES}/ansicht-pictures/ap-2.jpeg`, licence: [16], copyright: 'Privat' }) }),
  sight({ id: 5135, title: { de: 'Alandstraße' }, lat: 53.0367, lng: 11.5673 }),
  sight({ id: 5408, title: { de: 'Reinhard Dahms' }, lat: 52.9984, lng: 11.551, videoURL: { de: `${FILES}/ansicht-video/av-1.mp4` } }),
  sight({ id: 9999, userId: 1 }),
]
const TERMS = [
  { 'Begriff-ID': '296', 'Vokabular-ID': '3', name: 'Marktplatz' },
  { 'Begriff-ID': '5120', 'Vokabular-ID': '3', name: 'Schnackenburg' },
]

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'fh-'))
  const places = ['Schnackenburg', 'Gummern', 'Kapern', 'Holtorf', 'Lütkenwisch', 'Marktplatz']
  places.forEach((name, i) => {
    mkdirSync(join(dir, `entities/0/${i}`), { recursive: true })
    writeFileSync(join(dir, `entities/0/${i}/p${i}.yaml`), `id: p${i}\ntype: place\nname:\n  - value: ${name}\n`)
  })
  return dir
}
const fetcher = (calls: string[] = []): Fetcher => async (url) => {
  calls.push(url)
  return { bytes: new TextEncoder().encode(`bytes of ${url}`), mime: 'application/octet-stream' }
}
const entries = (dir: string, top: string) =>
  readdirSync(join(dir, top), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => YAML.parse(readFileSync(join(f.parentPath, f.name), 'utf8')))

describe('import-futurehistory', () => {
  it('keeps the German half of a text, as Markdown', () => {
    expect(germanMarkdown(BILINGUAL)).toBe('Der Marktplatz ist *alt*.\n\n© 2026 Stephan Prieß')
    expect(germanMarkdown('<p>Nur deutsch.</p>')).toBe('Nur deutsch.')
  })

  it('links the uploaded file, not the scaled copy', () => {
    expect(originalUrl(`${FILES}/styles/mc-1000x595/public/ansicht-pictures-overlay/ao-1.jpg?itok=y`)).toBe(`${FILES}/ansicht-pictures-overlay/ao-1.jpg`)
  })

  it('says who made a picture, where it is from and what others may do with it', () => {
    expect(creditFields(credit({ licence: [15], copyright: 'Wendland-Archiv', author: 'Otto Kiehn' }))).toEqual({ made_by: [{ value: 'other', label: 'Otto Kiehn' }], found_at: [{ value: 'other', label: 'Wendland-Archiv', original: true }], license: 'all_rights' })
    expect(creditFields(credit({ licence: [15], author: 'Unbekannt', copyright: 'Wendland-Archiv' }))).toEqual({ found_at: [{ value: 'other', label: 'Wendland-Archiv', original: true }], license: 'all_rights' })
    expect(creditFields(credit())).toEqual({})
  })

  it('files a place in the nearest locality', () => {
    expect(nearestLocality(53.0187, 11.5321)).toBe('Kapern')
    expect(nearestLocality(52.9984, 11.551)).toBe('Gummern')
    expect(nearestLocality(53.0371, 11.6014)).toBe('Lütkenwisch')
  })

  it('changes nothing without --write', async () => {
    const dir = repo()
    const calls: string[] = []
    const log: string[] = []
    await importFutureHistory(dir, join(dir, 'out'), { write: false, sights: SIGHTS, terms: TERMS, fetch: fetcher(calls), log: (l) => log.push(l) })
    expect(calls).toEqual([])
    expect(log[0]).toBe('4 Sichten neu (1 schon da oder nicht von uns), 2 Orte neu, 5 Dateien.')
  })

  it('makes contents, objects, places, the author and the folders, and skips them the next time', async () => {
    const dir = repo()
    const calls: string[] = []
    await importFutureHistory(dir, join(dir, 'out'), { write: true, sights: SIGHTS, terms: TERMS, fetch: fetcher(calls) })
    expect(calls).toContain(`${FILES}/ansicht-pictures/ap-1.jpeg`)
    expect(calls).toContain(`${FILES}/ansicht-pictures-overlay/ao-1.jpg`)

    const folders = entries(dir, 'folders')
    expect(folders.map((f) => `${f.of}:${f.name}`).sort()).toEqual(['content:Stadtrundgang', 'object:Stadtrundgang'])
    const all = entries(dir, 'entities')
    const person = all.find((e) => e.type === 'person')
    expect(person.name).toEqual([{ value: 'Stephan Prieß' }])
    const street = all.filter((e) => e.name[0].value === 'Alandstraße')
    expect(street).toHaveLength(1)
    expect(street[0]).toMatchObject({ kind: 'street', parent: [{ value: 'p0' }], location: { lat: 53.0359, lon: 11.5654 } })
    const bridge = all.find((e) => Array.isArray(e.name) && e.name[0].value === 'Königsbrücke')
    expect(bridge.kind).toBe('crossing')
    expect(bridge.parent).toBeUndefined()

    const contents = entries(dir, 'contents')
    expect(contents).toHaveLength(4)
    const markt = contents.find((c) => c.import?.id === '5094')
    expect(markt).toMatchObject({ title: 'Marktplatz', author: [{ value: person.id }], about: [{ value: 'p5' }], published_at: '2024-12-15T00:00:00+01:00', tags: ['Marktplatz', 'Schnackenburg'], import: { from: 'futurehistory', id: '5094' } })
    expect(markt.text.teaser).toBe('Blick zur Gaststätte "Stadt Hamburg"')
    expect(markt.objects).toHaveLength(3)
    expect(markt.text.body).toBe(`![](object:${markt.objects[0]})\n![](object:${markt.objects[1]})\n\nDer Marktplatz ist *alt*.\n\n© 2026 Stephan Prieß`)

    const objects = entries(dir, 'objects')
    const main = objects.find((o) => o.id === markt.objects[0])
    expect(main).toMatchObject({ kind: 'image', title: 'Marktplatz', date: [{ value: '1920' }], caption: 'Marktplatz, 1920', license: 'all_rights', found_at: [{ value: 'other', label: 'Wendland-Archiv', original: true, uri: 'https://www.wendland-archiv.de/details/Marktplatz/41048' }] })
    expect(main.files[0]).toMatchObject({ role: 'main', original_name: 'ap-1.jpeg', mime: 'image/jpeg' })
    expect(main.files[0].path).toMatch(/^files\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}\/original\.jpg$/)
    expect(readFileSync(join(dir, 'out', main.files[0].path), 'utf8')).toBe(`bytes of ${FILES}/ansicht-pictures/ap-1.jpeg`)
    expect(main.import).toEqual({ from: 'futurehistory', url: `${FILES}/ansicht-pictures/ap-1.jpeg` })
    expect(main.notes).toBeUndefined()
    expect(main.tags).toBeUndefined()
    expect(objects.find((o) => o.kind === 'audio').files[0].mime).toBe('audio/mpeg')
    expect(objects.find((o) => o.kind === 'video').files[0].mime).toBe('video/mp4')

    const again: string[] = []
    await importFutureHistory(dir, join(dir, 'out'), { write: true, sights: SIGHTS, terms: TERMS, fetch: fetcher(again) })
    expect(again).toEqual([])
    expect(entries(dir, 'contents')).toHaveLength(4)
  })
})
