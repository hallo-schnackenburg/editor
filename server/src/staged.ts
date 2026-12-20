// The files a person has put into the object store and that no object has taken (or has taken, shown in the pane until they are
// in the archive): a list per person, kept on the branch `staged-objects`, so that nothing in the bucket is left without a reference.
//
//   GET  /repo/staged     the list of the signed-in person
//   POST /repo/staged     {add?, remove?, assign?}: changes the list and returns it
//
// The branch has no history in common with the base branch (it can never become a submission), and holds one file per person,
// `<login>.json`. Changes are applied to what is there at the moment (two devices of one person do not overwrite each other).

import { assertSha256, checkFiles } from '@editor/core'
import { GitHubError, call } from '@editor/lib/github'
import { Refused, failure, headOf, json, readBlobs, readBody } from '@editor/lib/common'
import { readIndex } from '@editor/lib/index-read'
import { Repo } from '@editor/lib/repository'
import { STAGED_BRANCH, deletePicture, filesInUse } from '@editor/lib/store'
import { s3Config, type UploadEnv } from '@editor/lib/upload'
import type { GithubEnv } from '@editor/lib/github'
import type { Auth } from '@editor/lib/session'

/** What the camera wrote into a picture (the app reads it when the file is put in): kept with the file, so that pictures that belong together are still found after a reload. */
export interface StagedExif {
  taken?: string
  at?: string
  camera?: string
  serial?: string
  gps?: string
  pitch?: number
  yaw?: number
  height?: number
}

/** What the pane lists: the entry for `files` of an object, with the name the file had and when it was put in. */
export interface StagedItem {
  name: string
  added: string
  exif?: StagedExif
  /** The object (its id) that holds the file, once there is one. */
  object?: string
  entry: Record<string, unknown>
}

const MAX_ITEMS = 2000
const MAX_CHANGES = 100
const MIME = /^[a-z]+\/[a-z0-9.+-]+$/
const LOGIN = /^[A-Za-z0-9-]{1,39}$/
const OBJECT_ID = /^[0-9A-Za-z]{1,40}$/

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const fileOf = (login: string) => `${login}.json`

/** Only the known tags, each in its form; anything else (or anything odd) is left out, never repaired. */
export function exifOf(value: unknown): StagedExif | undefined {
  if (!isRecord(value)) return undefined
  const found: StagedExif = {}
  const text = (key: 'taken' | 'at' | 'camera' | 'serial' | 'gps', pattern: RegExp, max: number) => {
    const v = value[key]
    if (typeof v === 'string' && v.length <= max && pattern.test(v)) found[key] = v
  }
  text('taken', /^\d{4}-\d\d-\d\d$/, 10)
  text('at', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/, 19)
  text('camera', /^[^\u0000-\u001f]+$/, 120)
  text('serial', /^[^\u0000-\u001f]+$/, 64)
  text('gps', /^-?\d{1,3}(\.\d+)?, -?\d{1,3}(\.\d+)?$/, 40)
  for (const key of ['pitch', 'yaw', 'height'] as const) {
    const v = value[key]
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100_000) found[key] = v
  }
  return Object.keys(found).length > 0 ? found : undefined
}

function item(value: unknown): StagedItem {
  if (!isRecord(value) || !isRecord(value.entry)) throw new Refused('A staged file needs an entry.')
  const { entry } = value
  if (typeof entry.sha256 !== 'string') throw new Refused('A staged file needs a sha256.')
  try {
    assertSha256(entry.sha256)
  } catch {
    throw new Refused('A sha256 is not valid.')
  }
  if (typeof entry.path !== 'string' || typeof entry.mime !== 'string' || !MIME.test(entry.mime)) throw new Refused('The path or the type of a staged file is not valid.')
  if (typeof entry.bytes !== 'number' || !Number.isFinite(entry.bytes) || entry.bytes < 0) throw new Refused('The size of a staged file is not valid.')
  const issues = checkFiles({ files: [entry] })
  if (issues.length > 0) throw new Refused(`A staged file is not valid: ${issues[0].message}.`)
  if (typeof value.name !== 'string' || !value.name || value.name.length > 300) throw new Refused('A staged file needs its name.')
  const object = value.object
  if (object !== undefined && (typeof object !== 'string' || !OBJECT_ID.test(object))) throw new Refused('The object of a staged file is not valid.')
  const exif = exifOf(value.exif)
  return {
    name: value.name,
    added: typeof value.added === 'string' && !Number.isNaN(Date.parse(value.added)) ? value.added : new Date().toISOString(),
    ...(object ? { object } : {}),
    ...(exif ? { exif } : {}),
    entry,
  }
}

const shaOf = (value: unknown): string => {
  if (typeof value !== 'string') throw new Refused('A sha256 is missing.')
  try {
    assertSha256(value)
  } catch {
    throw new Refused('A sha256 is not valid.')
  }
  return value
}

/** The list as it is on the branch (nothing, if the person has none yet), and the commit it was read at. */
async function read(token: string, repo: string, login: string, fetchFn: typeof fetch): Promise<{ items: StagedItem[]; head: string | undefined }> {
  const head = await headOf(token, repo, STAGED_BRANCH, fetchFn)
  if (!head) return { items: [], head }
  const [blob] = await readBlobs(token, repo, [`${head}:${fileOf(login)}`], fetchFn)
  if (!blob) return { items: [], head }
  try {
    const data = JSON.parse(blob.text) as { files?: unknown }
    return { items: Array.isArray(data.files) ? (data.files as StagedItem[]) : [], head }
  } catch {
    return { items: [], head }
  }
}

/** What a change does to the list. */
export function applyChanges(items: StagedItem[], data: Record<string, unknown>): StagedItem[] {
  const add = Array.isArray(data.add) ? data.add : []
  const remove = Array.isArray(data.remove) ? data.remove : []
  const assign = Array.isArray(data.assign) ? data.assign : []
  if (add.length + remove.length + assign.length === 0) throw new Refused('There is nothing to change.')
  if (add.length + remove.length + assign.length > MAX_CHANGES) throw new Refused(`At most ${MAX_CHANGES} changes at once.`, 413)
  let list = [...items]
  for (const value of add) {
    const next = item(value)
    const at = list.findIndex((i) => i.entry.sha256 === next.entry.sha256)
    // A file that is there already stays (and keeps its object); a new try only fills in what the first one had not.
    if (at < 0) list.push(next)
    else {
      const exif = next.exif ?? list[at].exif
      list[at] = { ...next, ...(list[at].object ? { object: list[at].object } : {}), ...(exif ? { exif } : {}), added: list[at].added }
    }
  }
  for (const value of remove) {
    const sha = shaOf(value)
    list = list.filter((i) => i.entry.sha256 !== sha)
  }
  for (const value of assign) {
    if (!isRecord(value)) throw new Refused('An assignment needs a sha256 and an object.')
    const sha = shaOf(value.sha256)
    const object = value.object
    if (object !== null && (typeof object !== 'string' || !OBJECT_ID.test(object))) throw new Refused('The object of an assignment is not valid.')
    list = list.map((i) => {
      if (i.entry.sha256 !== sha) return i
      const { object: _was, ...rest } = i
      return object === null ? rest : { ...rest, object }
    })
  }
  if (list.length > MAX_ITEMS) throw new Refused(`At most ${MAX_ITEMS} files can be staged.`, 413)
  return list
}

/** How long a file may wait for the check whether an object has it already. */
const CHECK_MS = 3000

/** The files (their sha256) that main knows, with the title of the object that holds them. */
async function knownOnMain(token: string, repo: string, base: string, fetchFn: typeof fetch): Promise<Map<string, string>> {
  const known = new Map<string, string>()
  for (const entry of (await readIndex(token, repo, base, undefined, fetchFn, true)).entries) for (const sha of entry.files ?? []) known.set(sha, entry.title)
  return known
}

/** Deletes the files of the items from the store, unless something still refers to them. Returns how many items are gone; what stays is found by the clean-up (api/src/index.ts). */
async function purge(items: StagedItem[], env: UploadEnv, token: string, repo: string, base: string, login: string, fetchFn: typeof fetch): Promise<number> {
  const config = s3Config(env)
  if (!config) return 0
  let gone = 0
  try {
    const used = await filesInUse({ token, repo, base }, fetchFn, { login })
    for (const item of items) {
      const sha = item.entry.sha256 as string
      if (item.object || used.has(sha)) continue
      await deletePicture(config, sha, fetchFn)
      gone++
    }
  } catch (error) {
    console.warn(`staged files: not deleted from the store: ${(error as Error).message}`)
  }
  return gone
}

export async function handleStaged(request: Request, route: string, session: Auth, env: GithubEnv & UploadEnv & { DATA_REPO?: string; BASE_BRANCH?: string }, fetchFn: typeof fetch): Promise<Response | null> {
  if (route !== '/repo/staged') return null
  const repo = env.DATA_REPO
  if (!repo) return json({ error: 'The server has no DATA_REPO.' }, 500)
  if (!LOGIN.test(session.login)) return json({ error: 'The login is not valid.' }, 400)
  try {
    if (request.method === 'GET') return json({ files: (await read(session.access, repo, session.login, fetchFn)).items })
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
    const body = await readBody(request)
    const base = env.BASE_BRANCH ?? 'main'
    const repository = new Repo(session.access, repo, base, fetchFn)
    // A file that is in an object on main already is not put on the list.
    const duplicates: Record<string, string> = {}
    let data = body
    if (Array.isArray(body.add) && body.add.length > 0) {
      try {
        // The check must not hold up the list: with no answer in a few seconds the file is put on it.
        const known = await Promise.race([knownOnMain(session.access, repo, base, fetchFn), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('slow')), CHECK_MS))])
        const add = body.add.filter((value) => {
          const sha = isRecord(value) && isRecord(value.entry) ? value.entry.sha256 : undefined
          const title = typeof sha === 'string' ? known.get(sha) : undefined
          if (title !== undefined) duplicates[sha as string] = title
          return title === undefined
        })
        data = { ...body, add }
      } catch {
        // the index cannot be read: the file is put on the list
      }
    }
    // `release`: off the list without touching the store (an object has the file now); `remove`: off the list and out of the store.
    const released = Array.isArray(body.release) ? body.release : []
    const removed = Array.isArray(body.remove) ? body.remove : []
    data = { ...data, remove: [...removed, ...released] }
    for (let attempt = 0; ; attempt++) {
      const { items, head } = await read(session.access, repo, session.login, fetchFn)
      const empty = (['add', 'remove', 'assign'] as const).every((key) => !Array.isArray(data[key]) || (data[key] as unknown[]).length === 0)
      if (empty && Object.keys(duplicates).length > 0) return json({ files: items, duplicates })
      const next = applyChanges(items, data)
      const text = `${JSON.stringify({ files: next }, null, 2)}\n`
      try {
        await repository.save(STAGED_BRANCH, [{ path: fileOf(session.login), content: text }], [], 'Update staged files', head, undefined, { orphan: true })
        const gone = items.filter((i) => removed.includes(i.entry.sha256) && !next.some((n) => n.entry.sha256 === i.entry.sha256))
        const deleted = gone.length > 0 ? await purge(gone, env, session.access, repo, base, session.login, fetchFn) : 0
        return json({ files: next, duplicates, deleted })
      } catch (error) {
        // The branch moved meanwhile (another device, or the first save of two): the change is applied to the newer list.
        if (!(error instanceof GitHubError) || error.status !== 409 || attempt >= 2) throw error
      }
    }
  } catch (error) {
    return failure(error)
  }
}
