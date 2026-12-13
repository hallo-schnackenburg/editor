// The pictures API for the people of the sign-in service (no GitHub account): they upload pictures, look at their own and change or
// remove them. Everything is for the person in the cookie `id_token` (id-token.ts) and for what lies in their own folder in the data.
//
//   POST   /photos/files            {files: [{path, mime, bytes}]}: which files are not in the bucket yet, with signed URLs (as /upload does)
//   POST   /photos/pictures         {album?, pictures: [{title?, caption?, alt?, file}]}: makes the entries (once the files are in the bucket)
//   GET    /photos/mine             the person's albums and pictures
//   PATCH  /photos/pictures/<id>    {title?, caption?, alt?, album?}  (album null: back to the personal folder)
//   DELETE /photos/pictures/<id>    removes the entry (the files stay in the bucket)
//   POST   /photos/albums           {name}: a new album in the personal folder
//
// The person, their personal folder and their entries are made at the first upload. The ids are fixed: the person is the id of the
// account, the folder is derived from it, so nothing has to be looked up to know them. Entries are committed straight to the base branch
// as the GitHub App (app-token.ts), after the same checks the editor makes; the person can only touch what lies in their own folder.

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
}

const MAX_PICTURES = 20
export const MAX_PICTURE_BYTES = 40 * 1024 ** 2
const MAX_LISTED = 300
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const ID = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/
const HEX64 = /^[0-9a-f]{64}$/
const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz'
const VARIANTS = { preview: 'preview-400', web: 'web-2000' } as const

const encoder = new TextEncoder()
const answer = (body: unknown, status = 200) => {
  const response = json(body, status)
  response.headers.set('cache-control', 'no-store')
  return response
}

/** An id that is fixed by the account's: the same for the same person and purpose, valid as an entry id. */
export async function derivedId(sub: string, purpose: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(`${purpose}:${sub}`)))
  return Array.from(hash.slice(0, 26), (b, i) => CROCKFORD[i === 0 ? b % 8 : b % 32]).join('')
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

// --- the person's place in the data ---
interface Mine {
  token: string
  repo: string
  base: string
  person: IdPerson & { handle: string }
  personId: string
  folderId: string
}

const kindOf = (entry: IndexEntry) => {
  const parts = splitType(entry.type)
  return { type: parts.type, subtype: parts.subtype ?? entry.subtype }
}

const isAlbum = (entry: IndexEntry) => kindOf(entry).type === 'folder' && kindOf(entry).subtype === 'album'
const isPicture = (entry: IndexEntry) => kindOf(entry).type === 'object'

/** The albums and pictures of the person: what lies in the personal folder, or in an album that lies in it. */
function owned(entries: IndexEntry[], folderId: string): { albums: IndexEntry[]; pictures: IndexEntry[] } {
  const albums = entries.filter((e) => isAlbum(e) && e.parent === folderId)
  const inAlbums = new Set(albums.map((a) => a.id))
  const pictures = entries.filter((e) => isPicture(e) && e.parent !== undefined && (e.parent === folderId || inAlbums.has(e.parent)))
  return { albums, pictures }
}

async function commit(mine: Mine, files: { path: string; content: string }[], removals: string[], message: string, fetchFn: typeof fetch): Promise<void> {
  for (const file of files) {
    const issues = checkBeforeSaving(file.path, file.content)
    if (issues.length > 0) throw new Refused(`${file.path} is not valid.`, 422, issues)
  }
  const repository = new Repo(mine.token, mine.repo, mine.base, fetchFn)
  for (let attempt = 0; ; attempt++) {
    try {
      await repository.save(mine.base, files, removals, message)
      return
    } catch (error) {
      // Somebody else was faster (another upload at the same moment): the branch is read again.
      const status = (error as { status?: number }).status
      if (attempt >= 2 || (status !== 409 && status !== 422)) throw error
    }
  }
}

/** The files of the person and of the personal folder, if they are not in the data yet. */
async function ensureHome(mine: Mine, fetchFn: typeof fetch): Promise<{ path: string; content: string }[]> {
  const files: { path: string; content: string }[] = []
  const personPath = entryPath('person', mine.personId)
  if (!(await readOne(mine.token, mine.repo, mine.base, undefined, personPath, fetchFn))) {
    files.push({ path: personPath, content: toYaml({ id: mine.personId, type: 'person', name: mine.person.handle, handle: mine.person.handle, profile: true }) })
  }
  const folderPath = entryPath('folder', mine.folderId)
  if (!(await readOne(mine.token, mine.repo, mine.base, undefined, folderPath, fetchFn))) {
    files.push({ path: folderPath, content: toYaml({ id: mine.folderId, type: 'folder:personal', of: 'object', name: mine.person.handle, owner: mine.personId }) })
  }
  return files
}

const originAllowed = (request: Request, env: PhotosEnv): boolean => {
  const origin = request.headers.get('origin')
  return !!origin && (env.PHOTOS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean).includes(origin)
}

async function pictureIdOf(route: string): Promise<string | null> {
  const id = /^\/photos\/pictures\/([^/]+)$/.exec(route)?.[1]
  return id && ID.test(id) ? id : null
}

export async function handlePhotos(request: Request, route: string, env: PhotosEnv, fetchFn: typeof fetch): Promise<Response | null> {
  if (!route.startsWith('/photos/')) return null
  const repo = env.DATA_REPO
  if (!repo) return answer({ error: 'The server has no DATA_REPO.' }, 500)

  // A page of another site (also another subdomain: the cookie goes to all of them) must not be able to act for the person.
  if (!['GET', 'HEAD'].includes(request.method) && !originAllowed(request, env)) return answer({ error: 'Wrong origin.' }, 403)

  const person = await readIdPerson(request, env, fetchFn)
  if (!person) return answer({ error: 'Nicht angemeldet.' }, 401)
  if (!person.handle) return answer({ error: 'Kein Name gewählt.' }, 403)
  if (!ID.test(person.sub)) return answer({ error: 'Ungültiges Konto.' }, 403)

  try {
    const mine: Mine = {
      token: await installationToken(env, fetchFn),
      repo,
      base: env.BASE_BRANCH ?? 'main',
      person: { ...person, handle: person.handle },
      personId: person.sub,
      folderId: await derivedId(person.sub, 'personal'),
    }
    const storage = s3Config(env)

    if (route === '/photos/files' && request.method === 'POST') {
      if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
      const data = await readBody(request)
      const files = Array.isArray(data.files) ? data.files : []
      if (files.length === 0 || files.length > 3) throw new Refused('Ungültige Dateiliste.')
      const items = files.map((f: Record<string, unknown>) => {
        const mime = typeof f?.mime === 'string' && f.mime in EXTENSIONS ? f.mime : undefined
        if (!mime || typeof f.path !== 'string' || !parseFilePath(f.path)) throw new Refused('Ungültige Datei.')
        return { path: f.path, mime, bytes: integer(f.bytes, 1, MAX_PICTURE_BYTES, 'Die Größe') }
      })
      return answer({ files: await planUpload(items, storage, fetchFn) })
    }

    if (route === '/photos/mine' && request.method === 'GET') {
      const { entries } = await readIndex(mine.token, mine.repo, mine.base, undefined, fetchFn)
      const { albums, pictures } = owned(entries, mine.folderId)
      const listed = pictures.slice(0, MAX_LISTED)
      const texts = await readMany(mine.token, mine.repo, mine.base, undefined, listed.map((p) => p.path), fetchFn)
      const byPath = new Map(texts.map((t) => [t.path, readObject(t.text)]))
      return answer({
        handle: mine.person.handle,
        albums: albums.map((a) => ({ id: a.id, name: a.title })),
        pictures: listed.map((p) => {
          const data = byPath.get(p.path) ?? {}
          const files = Array.isArray(data.files) ? (data.files as Record<string, unknown>[]) : []
          const main = files.find((f) => f.role === 'main') ?? files[0]
          const variants = Array.isArray(main?.variants) ? (main.variants as Record<string, unknown>[]) : []
          const small = variants.find((v) => v.kind === 'preview') ?? variants.find((v) => v.kind === 'web')
          return {
            id: p.id,
            title: p.title,
            caption: typeof data.caption === 'string' ? data.caption : undefined,
            alt: typeof data.alt === 'string' ? data.alt : undefined,
            album: p.parent === mine.folderId ? null : p.parent,
            preview: (small?.path ?? main?.path) as string | undefined,
          }
        }),
      })
    }

    if (route === '/photos/albums' && request.method === 'POST') {
      const data = await readBody(request)
      const name = text(data.name, 120, 'Der Name')
      if (!name) throw new Refused('Der Name fehlt.')
      const id = newId()
      const files = [...(await ensureHome(mine, fetchFn)), { path: entryPath('folder', id), content: toYaml({ id, type: 'folder:album', of: 'object', name, parent: mine.folderId }) }]
      await commit(mine, files, [], `Album „${name}“ von ${mine.person.handle}`, fetchFn)
      return answer({ id, name }, 201)
    }

    if (route === '/photos/pictures' && request.method === 'POST') {
      if (!storage) return answer({ error: 'Der Server hat keine Speicher-Einstellungen.' }, 500)
      const data = await readBody(request)
      const given = Array.isArray(data.pictures) ? (data.pictures as Record<string, unknown>[]) : []
      if (given.length === 0 || given.length > MAX_PICTURES) throw new Refused(`Es müssen 1 bis ${MAX_PICTURES} Fotos sein.`)

      let parent = mine.folderId
      if (data.album !== undefined && data.album !== null) {
        const album = typeof data.album === 'string' && ID.test(data.album) ? data.album : undefined
        const { entries } = await readIndex(mine.token, mine.repo, mine.base, undefined, fetchFn)
        if (!album || !owned(entries, mine.folderId).albums.some((a) => a.id === album)) throw new Refused('Das Album gibt es nicht.', 404)
        parent = album
      }

      const prepared = given.map((p) => ({ p, file: readFile(p?.file) }))
      // Every file has to be in the bucket already: an entry never points at nothing.
      const items = prepared.flatMap((x) => x.file.items)
      const planned = await planUpload(items, storage, fetchFn)
      if (planned.some((a) => !a.exists || ('conflict' in a && a.conflict))) throw new Refused('Eine Datei fehlt noch im Speicher.', 409)

      const files = await ensureHome(mine, fetchFn)
      const ids: string[] = []
      for (const { p, file } of prepared) {
        const id = newId()
        ids.push(id)
        const original = String(file.entry.original_name).replace(/\.[^.]+$/, '')
        const title = text(p.title, 120, 'Der Titel') ?? (text(original, 120, 'Der Dateiname') || 'Foto')
        files.push({
          path: entryPath('object', id),
          content: toYaml({ id, type: 'object:image', title, caption: text(p.caption, 2000, 'Die Beschreibung'), alt: text(p.alt, 500, 'Der Alternativtext'), parent, files: [file.entry] }),
        })
      }
      await commit(mine, files, [], `${ids.length === 1 ? 'Foto' : `${ids.length} Fotos`} von ${mine.person.handle}`, fetchFn)
      return answer({ ids }, 201)
    }

    const id = await pictureIdOf(route)
    if (id && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const { entries } = await readIndex(mine.token, mine.repo, mine.base, undefined, fetchFn)
      const { albums, pictures } = owned(entries, mine.folderId)
      const picture = pictures.find((p) => p.id === id)
      if (!picture) throw new Refused('Das Foto gibt es nicht.', 404)

      if (request.method === 'DELETE') {
        await commit(mine, [], [picture.path], `Foto entfernt (${mine.person.handle})`, fetchFn)
        return answer({ id })
      }

      const data = await readBody(request)
      const current = await readOne(mine.token, mine.repo, mine.base, undefined, picture.path, fetchFn)
      if (!current) throw new Refused('Das Foto gibt es nicht.', 404)
      const before = readObject(current.text) ?? {}
      let updated = current.text
      const change = (field: string, value: unknown) => {
        const result = setField(updated, field, value, before[field])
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
      if ('album' in data) {
        const target = data.album === null ? mine.folderId : typeof data.album === 'string' && albums.some((a) => a.id === data.album) ? data.album : undefined
        if (!target) throw new Refused('Das Album gibt es nicht.', 404)
        change('parent', target)
      }
      if (updated !== current.text) await commit(mine, [{ path: picture.path, content: updated }], [], `Foto geändert (${mine.person.handle})`, fetchFn)
      return answer({ id })
    }
  } catch (error) {
    return failure(error)
  }
  return answer({ error: 'Not found.' }, 404)
}
