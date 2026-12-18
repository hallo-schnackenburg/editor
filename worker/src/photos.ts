// The pictures API of the photo site. Two kinds of callers:
//
//   Anybody with the upload link of an album (no account): adds pictures to that album, and nothing else.
//     POST /photos/album/info      {token}: the album's name
//     POST /photos/album/files     {token, files: [{path, mime, bytes}]}: which files are not in the bucket yet, with signed URLs
//     POST /photos/album/remove    {token, batch?, id}: takes out a picture that this browser or this person put into the album
//     POST /photos/album/pictures  {token, batch?, pictures: [{title?, caption?, alt?, file}]}: makes the entries (once the files are in the bucket)
//   The link is `<name of the album>-<code>`, the code (4 letters) made from the album and the version of its last `upload_links` with UPLOAD_LINK_SECRET and found among
//   the albums (the name is only for the eye); the album has to be
//   `upload` and not past `upload_until` (a day: the link is for a time, not for one use). Somebody who is signed in (cookie `id_token`, see id-token.ts) is the `owner` of what they add; everybody else gets a
//   `batch`: a secret of the browser, of which only a hash stays in the data (as the internal tag `_upload:<hash>`).
//
//   A person of the sign-in service (cookie `id_token`, with a name): their own pictures, the ones they are the `owner` of.
//     POST   /photos/claim            {batch}: the pictures of that batch become the person's
//     GET    /photos/mine             the person's pictures
//     PATCH  /photos/pictures/<id>    {title?, caption?, alt?, license?}
//     DELETE /photos/pictures/<id>    removes the entry (the files stay in the bucket)
//     POST   /photos/files            {files: [{path, mime, bytes}]}: which files are not in the bucket yet, with signed URLs
//     POST   /photos/pictures         {pictures: [{title?, caption?, alt?, file}]}: makes the entries in the person's own stream (once the files are in the bucket)
//
// Entries are committed straight to the base branch as the GitHub App (app-token.ts), after the same checks the editor makes.

import { hubOf, type HubNamespace } from './hub.js'
import { entryPath, newId, parseFilePath, readObject, setField, splitType, variantPath, originalPath, type EntryType } from '@editor/core'
import type { IndexEntry } from '@editor/core'
import { installationToken, type AppEnv } from './app-token.js'
import { Refused, failure, json, readBody } from './common.js'
import { readIdPerson, type IdEnv, type IdPerson } from './id-token.js'
import { readIndex, readMany, readOne } from './index-read.js'
import { Repo } from './repository.js'
import { checkBeforeSaving } from './repo.js'
import type { GithubEnv } from './github.js'
import { planUpload, s3Config, type UploadEnv, type UploadItem } from './upload.js'

export interface PhotosEnv extends IdEnv, AppEnv, GithubEnv, UploadEnv {
  /** The pages that may call this API (exact origins, separated by commas). */
  PHOTOS_ORIGINS?: string
  /** The secret the upload links of the albums are made with. */
  UPLOAD_LINK_SECRET?: string
  /** The sign-in service as a service binding: its keys are asked there, not over the network (a Worker gets a 522 from a Pages address of the same account). */
  ID?: { fetch(request: Request): Promise<Response> }
  /** The hub that tells the open editors that the database changed (the webhook of GitHub does the same, but does not reach a Worker that runs locally). */
  HUB?: HubNamespace
}

const MAX_PICTURES = 20
export const MAX_PICTURE_BYTES = 40 * 1024 ** 2
const MAX_LISTED = 300
/** What an album may hold through its link: a link that gets around cannot fill the repository. */
export const MAX_PER_ALBUM = 1000
/** What a person may keep in their own stream. */
export const MAX_PER_PERSON = 5000
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const ID = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/
const HEX64 = /^[0-9a-f]{64}$/
const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz'
const VARIANTS = { preview: 'preview-400', web: 'web-2000' } as const

const encoder = new TextEncoder()
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const answer = (body: unknown, status = 200) => {
  const response = json(body, status)
  response.headers.set('cache-control', 'no-store')
  return response
}

// --- a small YAML writer: strings are written as JSON strings (which YAML reads), nothing else is needed here ---
type Value = string | number | boolean | undefined | Value[] | { [key: string]: Value }
const scalar = (v: string | number | boolean) => (typeof v === 'string' ? JSON.stringify(v) : String(v))
const isMap = (v: Value): v is { [key: string]: Value } => typeof v === 'object' && v !== null && !Array.isArray(v)

function mapLines(data: { [key: string]: Value }, indent: number): string[] {
  const pad = ' '.repeat(indent)
  const out: string[] = []
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      if (value.length === 0) continue
      out.push(`${pad}${key}:`)
      for (const item of value) {
        if (isMap(item)) {
          const inner = mapLines(item, indent + 4)
          out.push(`${pad}  - ${inner[0].trimStart()}`, ...inner.slice(1))
        } else if (item !== undefined) out.push(`${pad}  - ${scalar(item as string | number | boolean)}`)
      }
    } else if (isMap(value)) {
      out.push(`${pad}${key}:`, ...mapLines(value, indent + 2))
    } else out.push(`${pad}${key}: ${scalar(value)}`)
  }
  return out
}

export const toYaml = (data: { [key: string]: Value }): string => `${mapLines(data, 0).join('\n')}\n`

// --- what a person may send ---
function text(value: unknown, max: number, what: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') throw new Refused(`${what} ist kein Text.`)
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (trimmed.length > max) throw new Refused(`${what} ist zu lang.`)
  return trimmed || undefined
}

const integer = (value: unknown, min: number, max: number, what: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Refused(`${what} ist ungültig.`)
  return value
}

interface PictureFile {
  entry: { [key: string]: Value }
  /** What has to be in the bucket. */
  items: UploadItem[]
}

function readFile(raw: unknown): PictureFile {
  const f = (raw ?? {}) as Record<string, unknown>
  const mime = typeof f.mime === 'string' && f.mime in EXTENSIONS ? f.mime : undefined
  if (!mime) throw new Refused('Nur JPEG, PNG und WebP.')
  if (typeof f.sha256 !== 'string' || !HEX64.test(f.sha256)) throw new Refused('Die Prüfsumme ist ungültig.')
  const sha256 = f.sha256
  const bytes = integer(f.bytes, 1, MAX_PICTURE_BYTES, 'Die Größe')
  const path = originalPath(sha256, EXTENSIONS[mime])
  const name = (text(f.original_name, 200, 'Der Dateiname') ?? `foto.${EXTENSIONS[mime]}`).replace(/[\\/]/g, '-')
  const entry: { [key: string]: Value } = { role: 'main', original_name: name, path, sha256, mime, bytes }
  if (f.width !== undefined) entry.width = integer(f.width, 1, 100_000, 'Die Breite')
  if (f.height !== undefined) entry.height = integer(f.height, 1, 100_000, 'Die Höhe')
  const items: UploadItem[] = [{ path, mime, bytes }]
  const variants: Value[] = []
  const given = f.variants === undefined ? [] : f.variants
  if (!Array.isArray(given) || given.length > 2) throw new Refused('Die Vorschaubilder sind ungültig.')
  for (const v of given as Record<string, unknown>[]) {
    const kind = v?.kind === 'preview' || v?.kind === 'web' ? v.kind : undefined
    if (!kind) throw new Refused('Die Vorschaubilder sind ungültig.')
    if (typeof v.sha256 !== 'string' || !HEX64.test(v.sha256)) throw new Refused('Die Prüfsumme ist ungültig.')
    const vbytes = integer(v.bytes, 1, MAX_PICTURE_BYTES, 'Die Größe')
    const vpath = variantPath(sha256, VARIANTS[kind], v.sha256, 'jpg')
    variants.push({ kind, path: vpath, sha256: v.sha256, mime: 'image/jpeg', bytes: vbytes, width: integer(v.width, 1, 100_000, 'Die Breite'), height: integer(v.height, 1, 100_000, 'Die Höhe'), generator: { name: 'browser-canvas', version: '1' } })
    items.push({ path: vpath, mime: 'image/jpeg', bytes: vbytes })
  }
  if (variants.length > 0) entry.variants = variants
  return { entry, items }
}

// --- the upload link of an album ---

/** The letters of the code of a link: lowercase, without the ones that look alike (no i, l, o, 0, 1). */
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'
const CODE_LENGTH = 4
const LINK = /^(?:[a-z0-9-]*-)?([a-hjkmnp-z2-9]{4})$/

/** The name of an album as it stands in front of the code: only for the eye, it is not checked. */
export function linkSlug(name: string): string {
  const plain = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  return plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '')
}

/** The code of an album and a version of its link (a new last entry in `upload_links` makes the old code stop working). */
async function linkCode(secret: string, albumId: string, version: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${albumId}:${version}`)))
  return Array.from(mac.slice(0, CODE_LENGTH), (byte) => CODE_CHARS[byte % CODE_CHARS.length]).join('')
}

/** The link of an album: its name (for the eye) and the code. */
export async function linkToken(secret: string, albumId: string, version: string, name = ''): Promise<string> {
  const code = await linkCode(secret, albumId, version)
  const slug = linkSlug(name)
  return slug ? `${slug}-${code}` : code
}

// Somebody who keeps trying codes is stopped for a while (per Worker instance: a brake, not a lock).
const FAILURES = new Map<string, number[]>()
const MAX_FAILURES = 20
const FAILURE_WINDOW_MS = 10 * 60 * 1000
const recentFailures = (who: string, now: number): number[] => {
  const recent = (FAILURES.get(who) ?? []).filter((t) => now - t < FAILURE_WINDOW_MS)
  recent.length > 0 ? FAILURES.set(who, recent) : FAILURES.delete(who)
  return recent
}

const sameText = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** On every picture that came in through an upload link: only those may be changed by their owner on the photo site. */
const UPLOAD_TAG = '_upload'
const batchTag = async (batch: string): Promise<string> => `_upload:${toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(batch)))).slice(0, 32)}`

interface Context {
  token: string
  repo: string
  base: string
  /** Tells the open editors that the base branch moved to this commit. */
  tell?: (head: string) => Promise<void>
}

const kindOf = (entry: IndexEntry) => {
  const parts = splitType(entry.type)
  return { type: parts.type, subtype: parts.subtype ?? entry.subtype }
}
const isAlbum = (entry: IndexEntry) => kindOf(entry).type === 'folder' && kindOf(entry).subtype === 'album'
const isPicture = (entry: IndexEntry) => kindOf(entry).type === 'object'

interface Album {
  id: string
  name: string
  /** Of the link that opened it: the last of `upload_links` (1 while there is none). */
  version: string
}

/** Today's date in Schnackenburg (YYYY-MM-DD): a link is good through the whole day it ends. */
const berlinDay = (now: Date): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now)

/** The album a link opens. Why a link does not work is told: whoever has it knows it, and can ask for another one. */
async function albumOfLink(ctx: Context, env: PhotosEnv, token: unknown, entries: IndexEntry[], fetchFn: typeof fetch, now = new Date()): Promise<Album> {
  const invalid = () => new Refused('Der Link ist leider ungültig.', 404)
  const match = typeof token === 'string' && env.UPLOAD_LINK_SECRET ? LINK.exec(token.toLowerCase()) : null
  if (!match) throw invalid()
  const code = match[1]
  const slug = match[0].slice(0, -CODE_LENGTH - 1)

  // The code does not say which album: it is tried against all albums (few), by the versions of their links.
  const albums = entries.filter(isAlbum)
  const texts = new Map((await readMany(ctx.token, ctx.repo, ctx.base, undefined, albums.map((e) => e.path), fetchFn)).map((t) => [t.path, t.text]))
  const current: { entry: IndexEntry; data: Record<string, unknown>; version: string }[] = []
  let renewed = false
  for (const entry of albums) {
    const data = texts.has(entry.path) ? readObject(texts.get(entry.path)!) : undefined
    if (!data) continue
    const versions = (Array.isArray(data.upload_links) ? (data.upload_links as Record<string, unknown>[]) : []).map((l) => l?.version).filter((v): v is string => typeof v === 'string' && v !== '')
    const version = versions.at(-1) ?? '1'
    if (sameText(await linkCode(env.UPLOAD_LINK_SECRET!, entry.id, version), code)) current.push({ entry, data, version })
    else for (const earlier of versions.slice(0, -1)) if (sameText(await linkCode(env.UPLOAD_LINK_SECRET!, entry.id, earlier), code)) renewed = true
  }
  const found = current.length > 1 ? current.filter((c) => linkSlug(c.entry.title) === slug) : current
  if (found.length !== 1) {
    if (found.length === 0 && renewed) throw new Refused('Der Link wurde erneuert.', 404)
    console.warn(`upload link: the code fits ${current.length} of ${albums.length} albums on ${ctx.base} of ${ctx.repo}`)
    throw invalid()
  }
  const { entry, data, version } = found[0]
  if (data.upload !== true) throw new Refused('Das Hochladen ist beendet.', 404)
  if (data.upload_until !== undefined && !(typeof data.upload_until === 'string' && berlinDay(now) <= data.upload_until)) throw new Refused('Der Link ist abgelaufen.', 404)
  return { id: entry.id, name: entry.title, version }
}

async function commit(ctx: Context, files: { path: string; content: string }[], removals: string[], message: string, fetchFn: typeof fetch): Promise<void> {
  for (const file of files) {
    const issues = checkBeforeSaving(file.path, file.content)
    if (issues.length > 0) throw new Refused(`${file.path} is not valid.`, 422, issues)
  }
  const repository = new Repo(ctx.token, ctx.repo, ctx.base, fetchFn)
  for (let attempt = 0; ; attempt++) {
    try {
      const head = await repository.save(ctx.base, files, removals, message)
      if (head) await ctx.tell?.(head).catch(() => {})
      return
    } catch (error) {
      // Somebody else was faster (another upload at the same moment): the branch is read again.
      const status = (error as { status?: number }).status
      if (attempt >= 2 || (status !== 409 && status !== 422)) throw error
    }
  }
}

/** The file of the person: made when there is none (the entry that the pictures they uploaded refer to), and its name follows the name the person has in the sign-in service. Only the name, the handle and the mark of a profile go into the data. */
async function ensurePerson(ctx: Context, person: IdPerson & { handle: string }, fetchFn: typeof fetch): Promise<{ path: string; content: string }[]> {
  const path = entryPath('person', person.sub)
  const name = person.name ?? person.handle
  const existing = await readOne(ctx.token, ctx.repo, ctx.base, undefined, path, fetchFn)
  if (!existing) return [{ path, content: toYaml({ id: person.sub, type: 'person', name, handle: person.handle, profile: true }) }]
// What is missing or out of date: the handle (the address of the person's page), and the name as the sign-in service has it.
const data = readObject(existing.text)
let text = existing.text
if (!data?.handle) {
  const result = setField(text, 'handle', person.handle, data?.handle)
  if (result.ok) text = result.text
}
if (person.name && data?.name !== person.name) {
  const result = setField(text, 'name', person.name, data?.name)
  if (result.ok) text = result.text
}
return text === existing.text ? [] : [{ path, content: text }]
}

const originAllowed = (request: Request, env: PhotosEnv): boolean => {
  const origin = request.headers.get('origin')
  return !!origin && (env.PHOTOS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean).includes(origin)
}

async function pictureIdOf(route: string): Promise<string | null> {
  const id = /^\/photos\/pictures\/([^/]+)$/.exec(route)?.[1]
  return id && ID.test(id) ? id : null
}

const filesOf = (body: Record<string, unknown>) => {
  const files = Array.isArray(body.files) ? body.files : []
  if (files.length === 0 || files.length > 3) throw new Refused('Ungültige Dateiliste.')
  return files.map((f: Record<string, unknown>) => {
    const mime = typeof f?.mime === 'string' && f.mime in EXTENSIONS ? f.mime : undefined
    if (!mime || typeof f.path !== 'string' || !parseFilePath(f.path)) throw new Refused('Ungültige Datei.')
    return { path: f.path, mime, bytes: integer(f.bytes, 1, MAX_PICTURE_BYTES, 'Die Größe') }
  })
}

/** Pictures a person removed a moment ago: the index and the blobs of GitHub may still show them for a few seconds, and then they are not listed. */
const removed = new Map<string, number>()
const REMOVED_FOR = 5 * 60 * 1000
const wasRemoved = (repo: string, path: string, now = Date.now()): boolean => {
  for (const [key, at] of removed) if (now - at > REMOVED_FOR) removed.delete(key)
  return removed.has(`${repo}:${path}`)
}

/** The pictures of a person: what lists them in `refs` (the index), checked in the file (`owner`, and the internal tag `_upload`: a lender is the owner of an archive picture too). */
async function picturesOf(ctx: Context, sub: string, entries: IndexEntry[], fetchFn: typeof fetch): Promise<{ entry: IndexEntry; text: string; data: Record<string, unknown> }[]> {
  const candidates = entries.filter((e) => isPicture(e) && e.refs?.includes(sub) && !wasRemoved(ctx.repo, e.path)).slice(0, MAX_LISTED)
  const texts = await readMany(ctx.token, ctx.repo, ctx.base, undefined, candidates.map((e) => e.path), fetchFn)
  const byPath = new Map(texts.map((t) => [t.path, t.text]))
  const found: { entry: IndexEntry; text: string; data: Record<string, unknown> }[] = []
  for (const entry of candidates) {
    const text = byPath.get(entry.path)
    const data = text ? readObject(text) : undefined
    if (text && data && data.owner === sub && Array.isArray(data.tags) && data.tags.includes(UPLOAD_TAG)) found.push({ entry, text, data })
  }
  return found
}

const previewOf = (data: Record<string, unknown>): string | undefined => {
  const files = Array.isArray(data.files) ? (data.files as Record<string, unknown>[]) : []
  const main = files.find((f) => f.role === 'main') ?? files[0]
  const variants = Array.isArray(main?.variants) ? (main.variants as Record<string, unknown>[]) : []
  const small = variants.find((v) => v.kind === 'preview') ?? variants.find((v) => v.kind === 'web')
  return (small?.path ?? main?.path) as string | undefined
}

/** The size of the picture itself, for the rows of the pages (they keep the proportions before the picture is there). */
const sizeOf = (data: Record<string, unknown>): { width?: number; height?: number } => {
  const files = Array.isArray(data.files) ? (data.files as Record<string, unknown>[]) : []
  const main = files.find((f) => f.role === 'main') ?? files[0]
  return typeof main?.width === 'number' && typeof main?.height === 'number' ? { width: main.width, height: main.height } : {}
}

/** The picture in the size for a lightbox: the web version, else the picture itself. */
const webOf = (data: Record<string, unknown>): string | undefined => {
  const files = Array.isArray(data.files) ? (data.files as Record<string, unknown>[]) : []
  const main = files.find((f) => f.role === 'main') ?? files[0]
  const variants = Array.isArray(main?.variants) ? (main.variants as Record<string, unknown>[]) : []
  return ((variants.find((v) => v.kind === 'web') ?? main)?.path) as string | undefined
}

/** The licenses a picture can have (the enum of `license` in the schema); new pictures get the first CC one. */
const LICENSES = ['all_rights', 'commune', 'cc_by', 'cc_by_sa', 'cc_by_nc', 'cc0']
const DEFAULT_LICENSE = 'cc_by'

/** A picture as the page of a person lists it. */
const summary = (entries: IndexEntry[], entry: IndexEntry, data: Record<string, unknown>) => ({
  id: entry.id,
  title: typeof data.title === 'string' && data.title ? data.title : entry.title,
  caption: typeof data.caption === 'string' ? data.caption : undefined,
  alt: typeof data.alt === 'string' ? data.alt : undefined,
  license: typeof data.license === 'string' ? data.license : undefined,
  album: entries.find((e) => e.id === entry.parent)?.title,
  preview: previewOf(data),
  web: webOf(data),
  ...sizeOf(data),
})

/** The link to give out for an album (the editor shows it): the address of the photo site (an https one if there is one), the name of the album and the code of the album and its version. */
export async function albumLink(env: PhotosEnv, albumId: string, version: string, name = ''): Promise<string | null> {
  if (!env.UPLOAD_LINK_SECRET || !ID.test(albumId)) return null
  const origins = (env.PHOTOS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean)
  const origin = origins.find((o) => o.startsWith('https://')) ?? origins[0]
  return origin ? `${origin}/hochladen/#${await linkToken(env.UPLOAD_LINK_SECRET, albumId, version, name)}` : null
}

export async function handlePhotos(request: Request, route: string, env: PhotosEnv, fetchFn: typeof fetch): Promise<Response | null> {
  if (!route.startsWith('/photos/')) return null
  const repo = env.DATA_REPO
  if (!repo) return answer({ error: 'The server has no DATA_REPO.' }, 500)

  // A page of another site (also another subdomain: the cookie goes to all of them) must not be able to act for the person.
  if (!['GET', 'HEAD'].includes(request.method) && !originAllowed(request, env)) return answer({ error: 'Wrong origin.' }, 403)

  const idFetch: typeof fetch = env.ID ? (input, init) => env.ID!.fetch(new Request(input, init)) : fetchFn
  const person = await readIdPerson(request, env, idFetch)
  const named = person?.handle && ID.test(person.sub) ? { ...person, handle: person.handle } : null

  try {
    const base = env.BASE_BRANCH ?? 'main'
    const hub = env.HUB
    const tell = hub ? async (head: string) => void (await hubOf(hub).fetch(new Request('http://hub/notify', { method: 'POST', body: JSON.stringify({ type: 'push', ref: `refs/heads/${base}`, head }) }))) : undefined
    const ctx: Context = { token: await installationToken(env, fetchFn), repo, base, tell }
    const storage = s3Config(env)

    // --- by the link of an album ---
    if (route.startsWith('/photos/album/') && request.method === 'POST') {
      const data = await readBody(request)
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      const who = request.headers.get('cf-connecting-ip') ?? ''
      if (who && recentFailures(who, Date.now()).length >= MAX_FAILURES) throw new Refused('Zu viele Versuche. Bitte später noch einmal.', 429)
      const album = await albumOfLink(ctx, env, data.token, entries, fetchFn).catch((error: unknown) => {
        if (who && error instanceof Refused && error.status === 404 && error.message === 'Der Link ist leider ungültig.') FAILURES.set(who, [...recentFailures(who, Date.now()), Date.now()])
        if (error instanceof Refused) console.warn(`upload link: ${error.message} (${ctx.repo}, ${ctx.base}, ${entries.length} entries in the index)`)
        throw error
      })

      if (route === '/photos/album/info') return answer({ album: { id: album.id, name: album.name } })

      // The pictures this browser (its batch) or this person put into the album: the page shows them again after a reload.
      if (route === '/photos/album/mine') {
        const tag = typeof data.batch === 'string' && /^[0-9a-f]{32,128}$/.test(data.batch) ? await batchTag(data.batch) : undefined
        const candidates = entries
          .filter((e) => isPicture(e) && e.parent === album.id && !wasRemoved(ctx.repo, e.path) && ((tag && e.tags?.includes(tag)) || (named && e.refs?.includes(named.sub))))
          .sort((x, y) => (x.id < y.id ? 1 : -1))
          .slice(0, MAX_LISTED)
        const texts = new Map((await readMany(ctx.token, ctx.repo, ctx.base, undefined, candidates.map((e) => e.path), fetchFn)).map((t) => [t.path, t.text]))
        const pictures = candidates.flatMap((entry) => {
          const data = texts.has(entry.path) ? readObject(texts.get(entry.path)!) : undefined
          const tags = Array.isArray(data?.tags) ? (data!.tags as unknown[]) : []
          const own = (tag !== undefined && tags.includes(tag)) || (!!named && data?.owner === named.sub)
          return data && own && tags.includes(UPLOAD_TAG) ? [{ id: entry.id, preview: previewOf(data), web: webOf(data), ...sizeOf(data) }] : []
        })
        return answer({ pictures })
      }

      // A picture that went up by mistake: whoever put it there (this browser or this person) can take it out again.
      if (route === '/photos/album/remove') {
        const target = typeof data.id === 'string' && ID.test(data.id) ? entries.find((e) => e.id === data.id && isPicture(e) && e.parent === album.id) : undefined
        const tag = typeof data.batch === 'string' && /^[0-9a-f]{32,128}$/.test(data.batch) ? await batchTag(data.batch) : undefined
        const found = target && !wasRemoved(ctx.repo, target.path) ? (await readMany(ctx.token, ctx.repo, ctx.base, undefined, [target.path], fetchFn))[0] : undefined
        const object = found ? readObject(found.text) : undefined
        const tags = Array.isArray(object?.tags) ? (object!.tags as unknown[]) : []
        const own = (tag !== undefined && tags.includes(tag)) || (!!named && object?.owner === named.sub)
        if (!target || !object || !own || !tags.includes(UPLOAD_TAG)) throw new Refused('Das Foto gibt es nicht.', 404)
        await commit(ctx, [], [target.path], `Foto entfernt in „${album.name}“`, fetchFn)
        removed.set(`${ctx.repo}:${target.path}`, Date.now())
        return answer({ id: target.id })
      }

      if (route === '/photos/album/files') {
        if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
        return answer({ files: await planUpload(filesOf(data), storage, fetchFn) })
      }

      if (route === '/photos/album/pictures') {
        if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
        const given = Array.isArray(data.pictures) ? (data.pictures as Record<string, unknown>[]) : []
        if (given.length === 0 || given.length > MAX_PICTURES) throw new Refused(`Es müssen 1 bis ${MAX_PICTURES} Fotos sein.`)
        if (entries.filter((e) => isPicture(e) && e.parent === album.id).length + given.length > MAX_PER_ALBUM) throw new Refused('Das Album ist voll.', 409)
        if (!named && !(typeof data.batch === 'string' && /^[0-9a-f]{32,128}$/.test(data.batch))) throw new Refused('Die Kennung des Uploads fehlt.')

        const prepared = given.map((p) => ({ p, file: readFile(p?.file) }))
        // Every file has to be in the bucket already: an entry never points at nothing.
        const planned = await planUpload(prepared.flatMap((x) => x.file.items), storage, fetchFn)
        if (planned.some((a) => !a.exists || ('conflict' in a && a.conflict))) throw new Refused('Eine Datei fehlt noch im Speicher.', 409)

        const files = named ? await ensurePerson(ctx, named, fetchFn) : []
        const tags = [UPLOAD_TAG, `_link:${album.version}`, ...(named ? [] : [await batchTag(data.batch as string)])]
        const ids: string[] = []
        for (const { p, file } of prepared) {
          const id = newId()
          ids.push(id)
          const original = String(file.entry.original_name).replace(/\.[^.]+$/, '')
          const title = text(p.title, 120, 'Der Titel') ?? (text(original, 120, 'Der Dateiname') || 'Foto')
          files.push({
            path: entryPath('object', id),
            content: toYaml({ id, type: 'object:image', title, caption: text(p.caption, 2000, 'Die Beschreibung'), alt: text(p.alt, 500, 'Der Alternativtext'), license: DEFAULT_LICENSE, parent: album.id, owner: named?.sub, tags, files: [file.entry] }),
          })
        }
        await commit(ctx, files, [], `${ids.length === 1 ? 'Foto' : `${ids.length} Fotos`} in „${album.name}“`, fetchFn)
        return answer({ ids }, 201)
      }
    }

    // --- the pictures of a person ---
    if (!person) return answer({ error: 'Nicht angemeldet.' }, 401)
    if (!named) return answer({ error: person.handle ? 'Ungültiges Konto.' : 'Kein Name gewählt.' }, 403)

    if (route === '/photos/claim' && request.method === 'POST') {
      const data = await readBody(request)
      if (typeof data.batch !== 'string' || !/^[0-9a-f]{32,128}$/.test(data.batch)) throw new Refused('Die Kennung des Uploads ist ungültig.')
      const tag = await batchTag(data.batch)
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      const candidates = entries.filter((e) => isPicture(e) && e.tags?.includes(tag))
      const texts = await readMany(ctx.token, ctx.repo, ctx.base, undefined, candidates.map((e) => e.path), fetchFn)
      const files = await ensurePerson(ctx, named, fetchFn)
      const taken: ReturnType<typeof summary>[] = []
      for (const { path, text: before } of texts) {
        const old = readObject(before)
        if (!old || old.owner !== undefined) continue
        const result = setField(before, 'owner', named.sub, undefined)
        if (!result.ok) continue
        files.push({ path, content: result.text })
        const entry = candidates.find((e) => e.path === path)
        if (entry) taken.push(summary(entries, entry, old))
      }
      const claimed = taken.length
      if (claimed > 0) await commit(ctx, files, [], `${claimed === 1 ? 'Foto' : `${claimed} Fotos`} übernommen (${named.handle})`, fetchFn)
      // The index may still show the old state for a moment: the pictures that were taken over are told here, so the page has them at once.
      return answer({ claimed, pictures: taken })
    }

    if (route === '/photos/mine' && request.method === 'GET') {
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      // The file of the person (name, handle) follows the sign-in service as soon as the person opens their page.
      const person = await ensurePerson(ctx, named, fetchFn)
      if (person.length > 0) await commit(ctx, person, [], `Person ${named.handle}`, fetchFn)
      const mine = await picturesOf(ctx, named.sub, entries, fetchFn)
      return answer({
        handle: named.handle,
        pictures: mine.map(({ entry, data }) => summary(entries, entry, data)),
      })
    }

    // Pictures the person puts into their own stream: the files go to the bucket by signed URLs, then the entries are made (as in an album, but without one).
    if (route === '/photos/files' && request.method === 'POST') {
      if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
      return answer({ files: await planUpload(filesOf(await readBody(request)), storage, fetchFn) })
    }

    if (route === '/photos/pictures' && request.method === 'POST') {
      if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
      const data = await readBody(request)
      const given = Array.isArray(data.pictures) ? (data.pictures as Record<string, unknown>[]) : []
      if (given.length === 0 || given.length > MAX_PICTURES) throw new Refused(`Es müssen 1 bis ${MAX_PICTURES} Fotos sein.`)
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      if (entries.filter((e) => isPicture(e) && e.refs?.includes(named.sub)).length + given.length > MAX_PER_PERSON) throw new Refused('Du hast die Höchstzahl an Fotos erreicht.', 409)
      const prepared = given.map((p) => ({ p, file: readFile(p?.file) }))
      const planned = await planUpload(prepared.flatMap((x) => x.file.items), storage, fetchFn)
      if (planned.some((a) => !a.exists || ('conflict' in a && a.conflict))) throw new Refused('Eine Datei fehlt noch im Speicher.', 409)
      const files = await ensurePerson(ctx, named, fetchFn)
      const ids: string[] = []
      for (const { p, file } of prepared) {
        const id = newId()
        ids.push(id)
        const original = String(file.entry.original_name).replace(/\.[^.]+$/, '')
        const title = text(p.title, 120, 'Der Titel') ?? (text(original, 120, 'Der Dateiname') || 'Foto')
        files.push({
          path: entryPath('object', id),
          content: toYaml({ id, type: 'object:image', title, caption: text(p.caption, 2000, 'Die Beschreibung'), alt: text(p.alt, 500, 'Der Alternativtext'), license: DEFAULT_LICENSE, owner: named.sub, tags: [UPLOAD_TAG], files: [file.entry] }),
        })
      }
      await commit(ctx, files, [], `${ids.length === 1 ? 'Foto' : `${ids.length} Fotos`} (${named.handle})`, fetchFn)
      return answer({ ids }, 201)
    }

    const id = await pictureIdOf(route)
    if (id && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      const picture = (await picturesOf(ctx, named.sub, entries, fetchFn)).find((p) => p.entry.id === id)
      if (!picture) throw new Refused('Das Foto gibt es nicht.', 404)

      if (request.method === 'DELETE') {
        await commit(ctx, [], [picture.entry.path], `Foto entfernt (${named.handle})`, fetchFn)
        removed.set(`${ctx.repo}:${picture.entry.path}`, Date.now())
        return answer({ id })
      }

      const data = await readBody(request)
      let updated = picture.text
      const change = (field: string, value: unknown) => {
        const result = setField(updated, field, value, picture.data[field])
        if (!result.ok) throw new Refused('Das Foto wurde zwischenzeitlich geändert.', 409)
        updated = result.text
      }
      if ('title' in data) {
        const title = text(data.title, 120, 'Der Titel')
        if (!title) throw new Refused('Der Titel fehlt.')
        change('title', title)
      }
      if ('caption' in data) change('caption', text(data.caption, 2000, 'Die Beschreibung') ?? '')
      if ('alt' in data) change('alt', text(data.alt, 500, 'Der Alternativtext') ?? '')
      if ('license' in data) {
        if (typeof data.license !== 'string' || !LICENSES.includes(data.license)) throw new Refused('Die Lizenz ist ungültig.')
        change('license', data.license)
      }
      if (updated !== picture.text) await commit(ctx, [{ path: picture.entry.path, content: updated }], [], `Foto geändert (${named.handle})`, fetchFn)
      return answer({ id })
    }
  } catch (error) {
    return failure(error)
  }
  return answer({ error: 'Not found.' }, 404)
}
