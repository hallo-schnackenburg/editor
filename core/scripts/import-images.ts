// Takes the pictures that the contents link to on the old site (`![text](https://schnackenburg.de/wp-content/uploads/…)`) into the archive:
// every picture becomes an object (kind image, in the folder "Bilder der alten Website"), the content refers to it as `![text](object:<id>)`
// and lists it in `objects`.
//
//   npm run import-images -- <data repository> --fix        (the objects of an earlier run get the rules for titles and makers)
//   npm run import-images -- <data repository> <folder for the files> [--write] [--bucket=dev] [--site=https://schnackenburg.de]
//
// Without `--write` nothing is changed or downloaded: the run says which pictures it would take. The files are put in the layout of the
// bucket (`<folder>/files/ab/cd/<sha256>/original.<ext>`). With `--bucket=dev` (the name of a file in `api/.secrets`) they are also put into
// that bucket, unless they are already there. The objects are written only after every picture is fetched and stored.
// A run that is repeated takes up where it was: pictures that have an object (its `notes` name the address) are not fetched again.
// The site protects its pictures against being linked from elsewhere: the requests say that they come from the site itself. If it answers
// with its placeholder anyway (the same file for different addresses), the run stops.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import YAML from 'yaml'
import { entryPath, newId } from '../src/index.js'
import { IMMUTABLE_CACHE, presign, type S3Config } from '../src/s3.js'

const GROUP_TITLE = 'Bilder der alten Website'
/** The address an object was imported from (`import.url` of an import of pictures), or nothing. */
const importedFrom = (data: unknown): string | undefined => {
  const from = (data as { import?: { from?: unknown; url?: unknown } } | null)?.import
  return from?.from === 'images' && typeof from.url === 'string' ? from.url : undefined
}
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }

export interface Fetched {
  bytes: Uint8Array
  mime: string
}
export type Fetcher = (url: string) => Promise<Fetched>
/** Puts a file into the bucket (unless it is there). */
export type Uploader = (path: string, bytes: Uint8Array, mime: string) => Promise<'uploaded' | 'there'>

/** An uploader for a bucket: the file is looked for first, so that a run that is repeated sends nothing twice. */
export const bucketUploader = (config: S3Config, fetchFn: typeof fetch = fetch): Uploader => async (path, bytes, mime) => {
  const head = await fetchFn(await presign(config, { method: 'HEAD', key: path, expires: 300 }), { method: 'HEAD' })
  if (head.ok) {
    if (Number(head.headers.get('content-length')) !== bytes.length) throw new Error(`${path}: im Bucket liegt schon etwas anderes unter diesem Pfad.`)
    return 'there'
  }
  if (head.status !== 404) throw new Error(`${path}: der Bucket antwortet ${head.status}.`)
  const headers = { 'content-type': mime, 'cache-control': IMMUTABLE_CACHE }
  const put = await fetchFn(await presign(config, { method: 'PUT', key: path, expires: 3600, headers }), { method: 'PUT', headers, body: bytes as unknown as BodyInit })
  if (!put.ok) throw new Error(`${path}: der Upload scheitert (${put.status}).`)
  return 'uploaded'
}

/** The settings of the bucket from a secrets file of the worker (`api/.secrets/local`). */
export function bucketConfig(secrets: string): S3Config {
  const env = Object.fromEntries(secrets.split('\n').flatMap((line) => (/^\s*[A-Z0-9_]+\s*=/.test(line) ? [[line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]] : [])))
  const missing = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter((k) => !env[k])
  if (missing.length > 0) throw new Error(`In den Secrets fehlt: ${missing.join(', ')}.`)
  return { endpoint: env.S3_ENDPOINT, bucket: env.S3_BUCKET, accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
}

const walk = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : name.endsWith('.yaml') ? [join(dir, name)] : [])) : []

/** The pictures in a Markdown text: the whole match, the text, the address. */
export const pictures = (text: string, site: string): { all: string; alt: string; url: string }[] => {
  const pattern = new RegExp(`!\\[([^\\]]*)\\]\\((${site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/wp-content/uploads/[^)\\s]+)\\)`, 'g')
  return [...text.matchAll(pattern)].map((m) => ({ all: m[0], alt: m[1], url: m[2] }))
}

const extOf = (url: string, mime: string): string => {
  const fromUrl = /\.([a-z0-9]+)(?:\?|$)/i.exec(url)?.[1]?.toLowerCase()
  if (fromUrl && MIME[fromUrl]) return fromUrl === 'jpeg' ? 'jpg' : fromUrl
  return Object.entries(MIME).find(([, m]) => m === mime)?.[0] ?? 'bin'
}

const dump = (data: unknown) => YAML.stringify(data, { lineWidth: 0 })

/** The title of a picture from the name of its file: without the extension, the size and the hash the uploads carry, words apart, each starting with a capital letter (the rest of a word as it is: DRK, IMG). */
export function titleFromFile(nameOrUrl: string): string {
  let name = decodeURIComponent(nameOrUrl.split('?')[0].split('/').pop() ?? nameOrUrl)
  name = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/-\d+x\d+$/, '')
  const words = name.split(/[-_\s]+/).filter(Boolean)
  while (words.length > 1 && /^[0-9a-f]{8}$/.test(words[words.length - 1]) && /\d/.test(words[words.length - 1])) words.pop()
  const title = words.map((w) => w.charAt(0).toLocaleUpperCase('de') + w.slice(1)).join(' ')
  return title || 'Bild'
}

/** What the text under a picture on the old site is: a caption, only who made it (©VSB, Foto: B. Vogt), or just the name of the file. */
export function classifyCaption(text: string): { caption?: string; maker?: string } {
  const t = text.trim()
  if (!t || /\.(jpe?g|png|gif|webp|svg)$/i.test(t)) return {}
  if (/^(©|\(c\)|copyright\b|foto:|bild:|quelle:)/i.test(t) && t.length < 60) return { maker: t.replace(/^(?:©|\(c\)|copyright\b|foto:|bild:|quelle:|\s)+/i, '') }
  return { caption: t }
}

/** The fields of an object for a picture: the title from the file, the text as caption and alternative text if it is one. */
export function describePicture(url: string, text: string): Record<string, unknown> {
  const { caption, maker } = classifyCaption(text)
  return { title: titleFromFile(url), ...(caption ? { alt: caption, caption } : {}), ...(maker ? { made_by: [{ value: 'other', label: maker }] } : {}) }
}

export async function importImages(repo: string, out: string, options: { write: boolean; site: string; fetch: Fetcher; upload?: Uploader; log?: (line: string) => void }): Promise<{ pictures: number; fetched: number; objects: number; contents: number; failed: string[] }> {
  const log = options.log ?? (() => {})
  const site = options.site.replace(/\/$/, '')

  // What is there: the objects made earlier (by the address they were imported from) and the folder.
  const known = new Map<string, string>()
  let group: string | undefined
  for (const file of walk(join(repo, 'objects'))) {
    const data = YAML.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null
    if (!data || typeof data.id !== 'string') continue
    const url = importedFrom(data)
    if (url) known.set(url, data.id)
  }

  for (const file of walk(join(repo, 'folders'))) {
    const data = YAML.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null
    if (data && data.type === 'folder' && data.of === 'object' && data.name === GROUP_TITLE && typeof data.id === 'string') group = data.id
  }

  const contents = walk(join(repo, 'contents'))
  const todo: { file: string; doc: YAML.Document; role: string; text: string; found: ReturnType<typeof pictures> }[] = []
  for (const file of contents) {
    const doc = YAML.parseDocument(readFileSync(file, 'utf8'))
    const text = doc.get('text') as YAML.YAMLMap | null
    if (!text || !YAML.isMap(text)) continue
    for (const item of text.items) {
      const role = String((item.key as YAML.Scalar).value)
      const value = YAML.isScalar(item.value) ? item.value.value : undefined
      if (typeof value !== 'string') continue
      const found = pictures(value, site)
      if (found.length > 0) todo.push({ file, doc, role, text: value, found })
    }
  }
  const urls = [...new Set(todo.flatMap((t) => t.found.map((f) => f.url)))]
  log(`${urls.length} Bilder in ${new Set(todo.map((t) => t.file)).size} Inhalten, ${urls.filter((u) => known.has(u)).length} schon als Objekt.`)
  if (!options.write) return { pictures: urls.length, fetched: 0, objects: 0, contents: 0, failed: [] }

  const files = new Map<string, Record<string, unknown>>() // url → its entry for `files`
  const bySha = new Map<string, string[]>()
  let fetched = 0
  let created = 0
  let uploaded = 0
  const failed: string[] = []
  const made: [string, string][] = [] // path, text
  if (!group) {
    group = newId()
    made.push([entryPath('folder', group), dump({ id: group, type: 'folder', of: 'object', name: GROUP_TITLE, subtype: 'collection' })])
  }
  const ids = new Map(known)
  const alts = new Map<string, string>()
  for (const t of todo) for (const f of t.found) if (!alts.has(f.url) || f.alt.length > alts.get(f.url)!.length) alts.set(f.url, f.alt)
  for (const url of urls) {
    if (ids.has(url)) continue
    let got: Fetched
    try {
      got = await options.fetch(url)
    } catch (error) {
      // A picture that is gone (or was never there under this name) stays a link; the others go on.
      failed.push(`${(error as Error).message}`)
      continue
    }
    const { bytes, mime } = got
    fetched++
    if (!mime.startsWith('image/')) throw new Error(`${url}: keine Bilddatei (${mime || 'ohne Typ'}).`)
    const sha = createHash('sha256').update(bytes).digest('hex')
    // The same file under several addresses: two are probably a picture that was uploaded twice, more is the placeholder of the site.
    const same = [...(bySha.get(sha) ?? []), url]
    bySha.set(sha, same)
    if (same.length > 2) throw new Error(`${same.join(', ')} liefern dieselbe Datei: das ist vermutlich der Platzhalter der Seite, nicht das Bild.`)
    if (same.length === 2) log(`Gleiche Datei: ${same.join(' und ')}`)
    const ext = extOf(url, mime)
    const path = `files/${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}/original.${ext}`
    mkdirSync(dirname(join(out, path)), { recursive: true })
    writeFileSync(join(out, path), bytes)
    if (options.upload && (await options.upload(path, bytes, MIME[ext] ?? mime)) === 'uploaded') uploaded++
    const id = newId()
    ids.set(url, id)
    const name = decodeURIComponent(url.split('/').pop() ?? 'bild')
    files.set(url, { role: 'main', original_name: name, path, sha256: sha, mime: MIME[ext] ?? mime, bytes: bytes.length })
    made.push([entryPath('object', id), dump({ id, type: 'object', kind: 'image', ...describePicture(url, alts.get(url) ?? ''), parent: group, files: [files.get(url)], import: { from: 'images', url } })])
    created++
  }
  for (const [path, text] of made) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }

  // The contents: the address becomes the object, which the content lists.
  let changed = 0
  const byFile = new Map<string, typeof todo>()
  for (const t of todo) byFile.set(t.file, [...(byFile.get(t.file) ?? []), t])
  for (const [file, list] of byFile) {
    const doc = list[0].doc
    const used: string[] = []
    for (const t of list) {
      let text = t.text
      for (const f of t.found) {
        const id = ids.get(f.url)
        if (!id) continue // not fetched: stays as it is
        text = text.split(f.all).join(`![${f.alt}](object:${id})`)
        if (!used.includes(id)) used.push(id)
      }
      doc.setIn(['text', t.role], text)
    }
    const have = ((doc.get('objects') as YAML.YAMLSeq | null)?.toJSON() as string[] | undefined) ?? []
    if (used.length > 0) doc.set('objects', [...have, ...used.filter((id) => !have.includes(id))])
    writeFileSync(file, doc.toString({ lineWidth: 0 }))
    changed++
  }
  for (const line of failed) log(`Nicht geladen: ${line}`)
  log(`${created} Objekte angelegt, ${fetched} Bilder geladen${options.upload ? `, ${uploaded} in den Bucket hochgeladen` : ''}, ${changed} Inhalte geändert.`)
  return { pictures: urls.length, fetched, objects: created, contents: changed, failed }
}

/** Brings the objects of an earlier run to the rules above (title from the file, who made it as `made_by`): only what still has the value the import gave. */
export function fixObjects(repo: string, log: (line: string) => void = () => {}): number {
  let changed = 0
  for (const file of walk(join(repo, 'objects'))) {
    const doc = YAML.parseDocument(readFileSync(file, 'utf8'))
    const url = importedFrom(doc.toJS())
    if (doc.get('kind') !== 'image' || !url) continue
    const title = doc.get('title')
    if (title !== doc.get('caption') && title !== doc.get('alt')) continue // it was edited since: left alone
    const wanted = describePicture(url, String(doc.get('caption') ?? doc.get('alt') ?? ''))
    for (const field of ['title', 'alt', 'caption', 'made_by']) {
      if (wanted[field] === undefined) doc.delete(field)
      else doc.set(field, wanted[field])
    }
    writeFileSync(file, doc.toString({ lineWidth: 0 }))
    changed++
  }
  log(`${changed} Objekte angepasst.`)
  return changed
}

const realFetch =
  (site: string): Fetcher =>
  async (url) => {
    const response = await fetch(url, { headers: { referer: `${site}/`, 'user-agent': 'Mozilla/5.0 (compatible; editor-import)' } })
    if (!response.ok) throw new Error(`${url}: ${response.status}`)
    return { bytes: new Uint8Array(await response.arrayBuffer()), mime: (response.headers.get('content-type') ?? '').split(';')[0] }
  }

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [repo, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const flags = process.argv.slice(2).filter((a) => a.startsWith('--'))
  const site = flags.find((f) => f.startsWith('--site='))?.slice(7) ?? 'https://schnackenburg.de'
  if (repo && flags.includes('--fix')) process.exit((fixObjects(repo, console.log), 0))
  if (!repo || !out) {
    console.error('npm run import-images -- <data repository> <folder for the files> [--write] [--bucket=dev] [--site=https://schnackenburg.de]')
    process.exit(2)
  }
  const name = flags.find((f) => f.startsWith('--bucket='))?.slice(9)
  const upload = name ? bucketUploader(bucketConfig(readFileSync(new URL(`../../api/.secrets/${name}`, import.meta.url), 'utf8'))) : undefined
  importImages(repo, out, { write: flags.includes('--write'), site, fetch: realFetch(site), upload, log: console.log }).catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}
