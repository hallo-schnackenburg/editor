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
//   `batch`: a secret of the browser, of which only a hash stays in the data (`uploaded.batch`).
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

import { hubOf, type HubNamespace } from '@editor/lib/hub'
import { PEOPLE_FOLDER_ID, entryPath, isPersonAlbum, newId, parseFilePath, personAlbumId, readObject, setField, splitType, variantPath, originalPath, type EntryType } from '@editor/core'
import type { IndexEntry } from '@editor/core'
import { installationToken, type AppEnv } from '@editor/lib/app-token'
import { Refused, failure, json, readBody } from '@editor/lib/common'
import { readIdPerson, type IdEnv, type IdPerson } from './id-token.js'
import { readIndex, readMany, readOne } from '@editor/lib/index-read'
import { Repo } from '@editor/lib/repository'
import { checkBeforeSaving } from '@editor/lib/checks'
import { toYaml, type Value } from '@editor/lib/yaml'
import { CODE_LENGTH, LINK, linkCode, linkSlug, type AlbumLinkEnv } from '@editor/lib/album-link'
import type { GithubEnv } from '@editor/lib/github'
import { deletePicture, filesInUse } from '@editor/lib/store'
import { planUpload, s3Config, type UploadEnv, type UploadItem } from '@editor/lib/upload'

export interface PhotosEnv extends IdEnv, AppEnv, GithubEnv, UploadEnv, AlbumLinkEnv {
  /** The sign-in service as a service binding: its keys are asked there, not over the network (a Worker gets a 522 from a Pages address of the same account). */
  ID?: { fetch(request: Request): Promise<Response> }
  /** The hub of the editor's Worker, which tells the open editors that the database changed (the webhook of GitHub does the same, but does not reach a Worker that runs locally). */
  HUB?: HubNamespace
}

export const MAX_PICTURES = 20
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

/** A picture as the page describes it; the files of a person (`owner`) lie in their own folder. */
function readFile(raw: unknown, owner?: string): PictureFile {
  const f = (raw ?? {}) as Record<string, unknown>
  const mime = typeof f.mime === 'string' && f.mime in EXTENSIONS ? f.mime : undefined
  if (!mime) throw new Refused('Nur JPEG, PNG und WebP.')
  if (typeof f.sha256 !== 'string' || !HEX64.test(f.sha256)) throw new Refused('Die Prüfsumme ist ungültig.')
  const sha256 = f.sha256
  const bytes = integer(f.bytes, 1, MAX_PICTURE_BYTES, 'Die Größe')
  const path = originalPath(sha256, EXTENSIONS[mime], owner)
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
    const vpath = variantPath(sha256, VARIANTS[kind], v.sha256, 'jpg', owner)
    variants.push({ kind, path: vpath, sha256: v.sha256, mime: 'image/jpeg', bytes: vbytes, width: integer(v.width, 1, 100_000, 'Die Breite'), height: integer(v.height, 1, 100_000, 'Die Höhe'), generator: { name: 'browser-canvas', version: '2' } })
    items.push({ path: vpath, mime: 'image/jpeg', bytes: vbytes })
  }
  if (variants.length > 0) entry.variants = variants
  return { entry, items }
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

/** What stays in the data of the secret of a browser (`uploaded.batch`): its hash. */
const batchHash = async (batch: string): Promise<string> => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(batch)))).slice(0, 32)
/** A secret of a browser as the page sends it: its hash, or nothing. */
const batchOf = async (batch: unknown): Promise<string | undefined> => (typeof batch === 'string' && /^[0-9a-f]{32,128}$/.test(batch) ? batchHash(batch) : undefined)
/** `uploaded` of a picture: set on every picture that came in on the photo site; only those may be changed by their owner there (a lender is the owner of an archive picture too). */
const uploadedOf = (data: Record<string, unknown> | undefined): { at?: unknown; link?: unknown; batch?: unknown } | undefined =>
  typeof data?.uploaded === 'object' && data.uploaded !== null && !Array.isArray(data.uploaded) ? (data.uploaded as Record<string, unknown>) : undefined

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

/** The entry of the account: made when there is none (the pictures they uploaded refer to it); its name and handle follow the sign-in service. Nothing else of the profile goes into the data, and no Worker ever writes a person: those belong to the team. */
async function ensureAccount(ctx: Context, person: IdPerson & { handle: string }, entries: IndexEntry[], fetchFn: typeof fetch): Promise<{ path: string; content: string }[]> {
  const path = entryPath('account', person.sub)
  const name = person.name ?? person.handle
  const existing = await readOne(ctx.token, ctx.repo, ctx.base, undefined, path, fetchFn)
  const files = await freedHandle(ctx, person, entries, fetchFn)
  if (!existing) return [...files, { path, content: toYaml({ id: person.sub, type: 'account', name, handle: person.handle }) }]
  // What is out of date: the handle (the address of the page), and the name as the sign-in service has it.
  const data = readObject(existing.text)
  let text = existing.text
  if (data?.handle !== person.handle) {
    const result = setField(text, 'handle', person.handle, data?.handle)
    if (result.ok) text = result.text
  }
  if (person.name && data?.name !== person.name) {
    const result = setField(text, 'name', person.name, data?.name)
    if (result.ok) text = result.text
  }
  return text === existing.text ? files : [...files, { path, content: text }]
}

/** The handle belongs to one account, and the sign-in service says to whom: another one who still has it in the data (an account that is gone, or has a new handle) loses it. */
async function freedHandle(ctx: Context, person: IdPerson & { handle: string }, entries: IndexEntry[], fetchFn: typeof fetch): Promise<{ path: string; content: string }[]> {
  const old = entries.find((e) => e.handle === person.handle && e.id !== person.sub)
  if (!old) return []
  const stored = await readOne(ctx.token, ctx.repo, ctx.base, undefined, old.path, fetchFn)
  const result = stored && setField(stored.text, 'handle', undefined, person.handle)
  return result?.ok ? [{ path: old.path, content: result.text }] : []
}

/** The name of the folder the folder "Personen" is made in when it is missing (a folder of objects at the top level), and its own name. */
const ALBUMS_NAME = 'Alben'
const PEOPLE_NAME = 'Personen'

/**
 * The album of a person's stream (Alben › Personen › <name>): its id, and the files that make what is missing of it. "Personen" and the album have
 * fixed ids (core/src/people.ts), so they are found after they have been renamed or moved; "Alben" is looked for by name only when "Personen" is made.
 */
async function ensureStream(ctx: Context, person: IdPerson & { handle: string }, entries: IndexEntry[], fetchFn: typeof fetch): Promise<{ id: string; files: { path: string; content: string }[] }> {
  const id = personAlbumId(person.sub)
  const files: { path: string; content: string }[] = []
  if (await readOne(ctx.token, ctx.repo, ctx.base, undefined, entryPath('folder', id), fetchFn)) return { id, files }

  if (!(await readOne(ctx.token, ctx.repo, ctx.base, undefined, entryPath('folder', PEOPLE_FOLDER_ID), fetchFn))) {
    let albums = entries.find((e) => e.type === 'folder' && !e.subtype && e.of === 'object' && !e.parent && e.title === ALBUMS_NAME)?.id
    if (!albums) {
      albums = newId()
      files.push({ path: entryPath('folder', albums), content: toYaml({ id: albums, type: 'folder', of: 'object', name: ALBUMS_NAME }) })
    }
    files.push({ path: entryPath('folder', PEOPLE_FOLDER_ID), content: toYaml({ id: PEOPLE_FOLDER_ID, type: 'folder', parent: albums, of: 'object', name: PEOPLE_NAME }) })
  }
  files.push({ path: entryPath('folder', id), content: toYaml({ id, type: 'folder:album', parent: PEOPLE_FOLDER_ID, of: 'object', name: person.name ?? person.handle }) })
  return { id, files }
}

const originAllowed = (request: Request, env: PhotosEnv): boolean => {
  const origin = request.headers.get('origin')
  return !!origin && (env.PHOTOS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean).includes(origin)
}

async function pictureIdOf(route: string): Promise<string | null> {
  const id = /^\/photos\/pictures\/([^/]+)$/.exec(route)?.[1]
  return id && ID.test(id) ? id : null
}

/** The files to sign: in the folder of the person who is signed in, or in the shared one when nobody is. */
const filesOf = (body: Record<string, unknown>, owner?: string) => {
  const files = Array.isArray(body.files) ? body.files : []
  if (files.length === 0 || files.length > 3) throw new Refused('Ungültige Dateiliste.')
  return files.map((f: Record<string, unknown>) => {
    const mime = typeof f?.mime === 'string' && f.mime in EXTENSIONS ? f.mime : undefined
    const parsed = typeof f?.path === 'string' ? parseFilePath(f.path) : null
    if (!mime || !parsed || parsed.owner !== owner) throw new Refused('Ungültige Datei.')
    return { path: f.path as string, mime, bytes: integer(f.bytes, 1, MAX_PICTURE_BYTES, 'Die Größe') }
  })
}

/** Pictures a person removed a moment ago: the index and the blobs of GitHub may still show them for a few seconds, and then they are not listed. */
const removed = new Map<string, number>()
const REMOVED_FOR = 5 * 60 * 1000
const wasRemoved = (repo: string, path: string, now = Date.now()): boolean => {
  for (const [key, at] of removed) if (now - at > REMOVED_FOR) removed.delete(key)
  return removed.has(`${repo}:${path}`)
}

/**
 * The texts of pictures read here, by the git sha of their file (which names the content, so an entry is never stale): a person who opens their page again
 * costs no reading and no parsing for the pictures that did not change. At most READ_KEPT, the oldest go first.
 */
const read = new Map<string, { text: string; data: Record<string, unknown> | undefined }>()
const READ_KEPT = 1000
export const forgetPictures = () => read.clear()

/** The pictures of a person: what lists them in `refs` (the index), checked in the file (`owner`, and `uploaded`: a lender is the owner of an archive picture too). */
async function picturesOf(ctx: Context, sub: string, entries: IndexEntry[], fetchFn: typeof fetch): Promise<{ entry: IndexEntry; text: string; data: Record<string, unknown> }[]> {
  const candidates = entries.filter((e) => isPicture(e) && e.refs?.includes(sub) && !wasRemoved(ctx.repo, e.path)).slice(0, MAX_LISTED)
  const missing = candidates.filter((e) => !read.has(e.sha))
  const texts = await readMany(ctx.token, ctx.repo, ctx.base, undefined, missing.map((e) => e.path), fetchFn)
  const bySha = new Map(candidates.flatMap((e) => (read.has(e.sha) ? [[e.sha, read.get(e.sha)!] as const] : [])))
  for (const { sha, text } of texts) {
    const known = { text, data: readObject(text) }
    bySha.set(sha, known)
    read.delete(sha)
    read.set(sha, known)
  }
  for (const old of [...read.keys()].slice(0, Math.max(0, read.size - READ_KEPT))) read.delete(old)
  const found: { entry: IndexEntry; text: string; data: Record<string, unknown> }[] = []
  for (const entry of candidates) {
    const { text, data } = bySha.get(entry.sha) ?? {}
    if (text && data && data.owner === sub && uploadedOf(data)) found.push({ entry, text, data })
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
/** The content (sha256) of the main file of a picture. */
const contentOf = (data: Record<string, unknown>): string | undefined => {
  const sha = (Array.isArray(data.files) ? (data.files as Record<string, unknown>[]) : [])[0]?.sha256
  return typeof sha === 'string' ? sha : undefined
}

/** A person puts every picture up once: one that is among their own pictures already (or twice in the same lot) is refused. */
async function refuseTwice(ctx: Context, sub: string, entries: IndexEntry[], prepared: { file: PictureFile }[], fetchFn: typeof fetch): Promise<void> {
  const own = new Set((await picturesOf(ctx, sub, entries, fetchFn)).map(({ data }) => contentOf(data)))
  for (const { file } of prepared) {
    const sha = String(file.entry.sha256)
    if (own.has(sha)) throw new Refused(`„${file.entry.original_name}“: schon hochgeladen.`, 409)
    own.add(sha)
  }
}

const summary = (byId: Map<string, IndexEntry>, entry: IndexEntry, data: Record<string, unknown>) => ({
  id: entry.id,
  sha256: contentOf(data),
  title: typeof data.title === 'string' && data.title ? data.title : entry.title,
  caption: typeof data.caption === 'string' ? data.caption : undefined,
  alt: typeof data.alt === 'string' ? data.alt : undefined,
  license: typeof data.license === 'string' ? data.license : undefined,
  // The album the picture was uploaded to; the person's own stream album is no album of the photo site.
  album: ((parent) => (parent && !isPersonAlbum(parent) ? parent.title : undefined))(entry.parent ? byId.get(entry.parent) : undefined),
  preview: previewOf(data),
  web: webOf(data),
  ...sizeOf(data),
})

/**
 * The files of a picture whose entry was removed leave the store for good, unless something else uses them. The removal itself is done by then: a failure here
 * is only logged, and the clean-up at night (index.ts) finds what stayed.
 */
async function forgetFiles(ctx: Context, env: PhotosEnv, path: string, data: Record<string, unknown>, fetchFn: typeof fetch): Promise<void> {
  const storage = s3Config(env)
  const shas = (Array.isArray(data.files) ? (data.files as Record<string, unknown>[]) : []).flatMap((f) => (typeof f?.sha256 === 'string' ? [f.sha256] : []))
  if (!storage || shas.length === 0) return
  // The files of a person lie in their own folder: nothing else uses them, they go at once.
  const owner = typeof data.owner === 'string' ? data.owner : undefined
  const paths = (Array.isArray(data.files) ? (data.files as Record<string, unknown>[]) : []).map((f) => (typeof f?.path === 'string' ? parseFilePath(f.path) : null))
  if (owner && paths.length > 0 && paths.every((p) => p?.owner === owner)) {
    try {
      for (const sha of shas) await deletePicture(storage, sha, fetchFn, owner)
    } catch (error) {
      console.warn(`removed picture ${path}: its files are still in the store: ${(error as Error).message}`)
    }
    return
  }
  try {
    const used = await filesInUse(ctx, fetchFn, { without: path })
    for (const sha of shas) if (!used.has(sha)) await deletePicture(storage, sha, fetchFn)
  } catch (error) {
    console.warn(`removed picture ${path}: its files are still in the store: ${(error as Error).message}`)
  }
}

/** `later` takes what may go on after the answer (waitUntil of the Worker). */
export async function handlePhotos(request: Request, route: string, env: PhotosEnv, fetchFn: typeof fetch, later: (work: Promise<void>) => void): Promise<Response | null> {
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
        const batch = await batchOf(data.batch)
        const candidates = entries
          .filter((e) => isPicture(e) && e.parent === album.id && !wasRemoved(ctx.repo, e.path) && ((batch && e.batch === batch) || (named && e.refs?.includes(named.sub))))
          .sort((x, y) => (x.id < y.id ? 1 : -1))
          .slice(0, MAX_LISTED)
        const texts = new Map((await readMany(ctx.token, ctx.repo, ctx.base, undefined, candidates.map((e) => e.path), fetchFn)).map((t) => [t.path, t.text]))
        const pictures = candidates.flatMap((entry) => {
          const data = texts.has(entry.path) ? readObject(texts.get(entry.path)!) : undefined
          const uploaded = uploadedOf(data)
          const own = (batch !== undefined && uploaded?.batch === batch) || (!!named && data?.owner === named.sub)
          return data && own && uploaded ? [{ id: entry.id, preview: previewOf(data), web: webOf(data), ...sizeOf(data) }] : []
        })
        return answer({ pictures })
      }

      // A picture that went up by mistake: whoever put it there (this browser or this person) can take it out again.
      if (route === '/photos/album/remove') {
        const target = typeof data.id === 'string' && ID.test(data.id) ? entries.find((e) => e.id === data.id && isPicture(e) && e.parent === album.id) : undefined
        const batch = await batchOf(data.batch)
        const found = target && !wasRemoved(ctx.repo, target.path) ? (await readMany(ctx.token, ctx.repo, ctx.base, undefined, [target.path], fetchFn))[0] : undefined
        const object = found ? readObject(found.text) : undefined
        const uploaded = uploadedOf(object)
        const own = (batch !== undefined && uploaded?.batch === batch) || (!!named && object?.owner === named.sub)
        if (!target || !object || !own || !uploaded) throw new Refused('Das Foto gibt es nicht.', 404)
        await commit(ctx, [], [target.path], `Foto entfernt in „${album.name}“`, fetchFn)
        removed.set(`${ctx.repo}:${target.path}`, Date.now())
        later(forgetFiles(ctx, env, target.path, object, fetchFn))
        return answer({ id: target.id })
      }

      if (route === '/photos/album/files') {
        if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
        return answer({ files: await planUpload(filesOf(data, named?.sub), storage, fetchFn) })
      }

      if (route === '/photos/album/pictures') {
        if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
        const given = Array.isArray(data.pictures) ? (data.pictures as Record<string, unknown>[]) : []
        if (given.length === 0 || given.length > MAX_PICTURES) throw new Refused(`Es müssen 1 bis ${MAX_PICTURES} Fotos sein.`)
        if (entries.filter((e) => isPicture(e) && e.parent === album.id).length + given.length > MAX_PER_ALBUM) throw new Refused('Das Album ist voll.', 409)
        if (!named && !(typeof data.batch === 'string' && /^[0-9a-f]{32,128}$/.test(data.batch))) throw new Refused('Die Kennung des Uploads fehlt.')

        const prepared = given.map((p) => ({ p, file: readFile(p?.file, named?.sub) }))
        if (named) await refuseTwice(ctx, named.sub, entries, prepared, fetchFn)
        // Every file has to be in the bucket already: an entry never points at nothing.
        const planned = await planUpload(prepared.flatMap((x) => x.file.items), storage, fetchFn)
        if (planned.some((a) => !a.exists || ('conflict' in a && a.conflict))) throw new Refused('Eine Datei fehlt noch im Speicher.', 409)

        const files = named ? await ensureAccount(ctx, named, entries, fetchFn) : []
        const uploaded = { at: berlinDay(new Date()), link: album.version, ...(named ? {} : { batch: await batchHash(data.batch as string) }) }
        const ids: string[] = []
        for (const { p, file } of prepared) {
          const id = newId()
          ids.push(id)
          const original = String(file.entry.original_name).replace(/\.[^.]+$/, '')
          const title = text(p.title, 120, 'Der Titel') ?? (text(original, 120, 'Der Dateiname') || 'Foto')
          files.push({
            path: entryPath('object', id),
            content: toYaml({ id, type: 'object:image', title, caption: text(p.caption, 2000, 'Die Beschreibung'), alt: text(p.alt, 500, 'Der Alternativtext'), license: DEFAULT_LICENSE, parent: album.id, owner: named?.sub, uploaded, files: [file.entry] }),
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
      const batch = await batchHash(data.batch)
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      const candidates = entries.filter((e) => isPicture(e) && e.batch === batch)
      const texts = await readMany(ctx.token, ctx.repo, ctx.base, undefined, candidates.map((e) => e.path), fetchFn)
      const files = await ensureAccount(ctx, named, entries, fetchFn)
      const taken: ReturnType<typeof summary>[] = []
      const byId = new Map(entries.map((e) => [e.id, e]))
      for (const { path, text: before } of texts) {
        const old = readObject(before)
        if (!old || old.owner !== undefined) continue
        const result = setField(before, 'owner', named.sub, undefined)
        if (!result.ok) continue
        files.push({ path, content: result.text })
        const entry = candidates.find((e) => e.path === path)
        if (entry) taken.push(summary(byId, entry, old))
      }
      const claimed = taken.length
      if (claimed > 0) await commit(ctx, files, [], `${claimed === 1 ? 'Foto' : `${claimed} Fotos`} übernommen (${named.handle})`, fetchFn)
      // The index may still show the old state for a moment: the pictures that were taken over are told here, so the page has them at once.
      return answer({ claimed, pictures: taken })
    }

    if (route === '/photos/mine' && request.method === 'GET') {
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      // The entry of the account (name, handle) follows the sign-in service as soon as the person opens their page.
      const account = await ensureAccount(ctx, named, entries, fetchFn)
      if (account.length > 0) await commit(ctx, account, [], `Konto ${named.handle}`, fetchFn)
      const mine = await picturesOf(ctx, named.sub, entries, fetchFn)
      const byId = new Map(entries.map((e) => [e.id, e]))
      return answer({
        handle: named.handle,
        pictures: mine.map(({ entry, data }) => summary(byId, entry, data)),
      })
    }

    // Pictures the person puts into their own stream: the files go to the bucket by signed URLs, then the entries are made (as in an album, but without one).
    if (route === '/photos/files' && request.method === 'POST') {
      if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
      return answer({ files: await planUpload(filesOf(await readBody(request), named.sub), storage, fetchFn) })
    }

    if (route === '/photos/pictures' && request.method === 'POST') {
      if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
      const data = await readBody(request)
      const given = Array.isArray(data.pictures) ? (data.pictures as Record<string, unknown>[]) : []
      if (given.length === 0 || given.length > MAX_PICTURES) throw new Refused(`Es müssen 1 bis ${MAX_PICTURES} Fotos sein.`)
      const { entries } = await readIndex(ctx.token, ctx.repo, ctx.base, undefined, fetchFn)
      if (entries.filter((e) => isPicture(e) && e.refs?.includes(named.sub)).length + given.length > MAX_PER_PERSON) throw new Refused('Du hast die Höchstzahl an Fotos erreicht.', 409)
      const prepared = given.map((p) => ({ p, file: readFile(p?.file, named.sub) }))
      await refuseTwice(ctx, named.sub, entries, prepared, fetchFn)
      const planned = await planUpload(prepared.flatMap((x) => x.file.items), storage, fetchFn)
      if (planned.some((a) => !a.exists || ('conflict' in a && a.conflict))) throw new Refused('Eine Datei fehlt noch im Speicher.', 409)
      const files = await ensureAccount(ctx, named, entries, fetchFn)
      const stream = await ensureStream(ctx, named, entries, fetchFn)
      files.push(...stream.files)
      const ids: string[] = []
      for (const { p, file } of prepared) {
        const id = newId()
        ids.push(id)
        const original = String(file.entry.original_name).replace(/\.[^.]+$/, '')
        const title = text(p.title, 120, 'Der Titel') ?? (text(original, 120, 'Der Dateiname') || 'Foto')
        files.push({
          path: entryPath('object', id),
          content: toYaml({ id, type: 'object:image', title, caption: text(p.caption, 2000, 'Die Beschreibung'), alt: text(p.alt, 500, 'Der Alternativtext'), license: DEFAULT_LICENSE, parent: stream.id, owner: named.sub, uploaded: { at: berlinDay(new Date()) }, files: [file.entry] }),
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
        later(forgetFiles(ctx, env, picture.entry.path, picture.data, fetchFn))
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
