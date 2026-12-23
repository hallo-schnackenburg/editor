// What leaves the object store: the files of a picture that nothing refers to any more. A file is named by its hash, so several entries can share one; it is
// deleted only when no entry on main, no open submission and no list of staged files has it. Whatever cannot be told for sure is not deleted.

import { indexEntry, isStoredPath } from '@editor/core'
import { fileDir, parseFilePath } from '@editor/core/paths'
import { call } from './github.js'
import { headOf, readBlobs } from './common.js'
import { entriesAt, readIndex, readStoredIndex } from './index-read.js'
import { presign, type S3Config } from './s3.js'

/** The branch with the files each person has put into the store and not used yet (server/src/staged.ts): one file per person, `<login>.json`. */
export const STAGED_BRANCH = 'staged-objects'

/** The most open submissions that are looked into; with more it cannot be told what is in use. */
export const MAX_OPEN = 12
/** A file may be in the store before anything refers to it (an entry that is not saved yet): it is left alone this long. */
export const GRACE_MS = 7 * 24 * 3600 * 1000
/** The most pictures one clean-up deletes: what is left is for the next one, and a mistake cannot empty the store. */
export const MAX_SWEPT = 100
/** The most requests a Worker may make in one run on the Free plan of Cloudflare (subrequests: fetch, and calls to the bucket and to GitHub). */
export const SUBREQUESTS = 50

interface OpenPull {
  headRefName: string
  headRefOid: string
  files: { totalCount: number; nodes: { path: string; changeType: string }[] }
}

/** The open pull requests of the base branch with their changed files (the first 100 of each). */
const PULLS_QUERY = `query($owner:String!,$name:String!,$base:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,baseRefName:$base,first:50){nodes{headRefName headRefOid files(first:100){totalCount nodes{path changeType}}}}}}`

export interface DataRepo {
  token: string
  repo: string
  base: string
}

/**
 * The files (their sha256) that something refers to. `login`: the person whose own staged list does not count; `without`: the path of an entry that was
 * removed a moment ago (GitHub may still show it). Throws if it cannot be told.
 */
export async function filesInUse({ token, repo, base }: DataRepo, fetchFn: typeof fetch, except: { login?: string; without?: string } = {}): Promise<Set<string>> {
  const used = new Set<string>()
  const take = (entries: { path: string; files?: string[]; broken?: true }[]) => {
    for (const entry of entries) {
      if (entry.path === except.without) continue
      if (entry.broken) throw new Error(`${entry.path} cannot be read, so its files are not known.`)
      for (const sha of entry.files ?? []) used.add(sha)
    }
  }
  const main = await readIndex(token, repo, base, undefined, fetchFn, true)
  take(main.entries)

  const head = await headOf(token, repo, STAGED_BRANCH, fetchFn)
  if (head) {
    const { tree } = await call<{ tree: { path: string; type: string }[] }>(fetchFn, token, 'GET', `/repos/${repo}/git/trees/${head}`)
    const lists = tree.filter((node) => node.type === 'blob' && node.path.endsWith('.json') && node.path !== `${except.login}.json`).map((node) => node.path)
    const blobs = await readBlobs(token, repo, lists.map((path) => `${head}:${path}`), fetchFn)
    blobs.forEach((blob, i) => {
      if (!blob) throw new Error(`The staged files ${lists[i]} cannot be read.`)
      for (const file of (JSON.parse(blob.text) as { files?: { entry?: { sha256?: unknown } }[] }).files ?? []) if (typeof file.entry?.sha256 === 'string') used.add(file.entry.sha256)
    })
  }

  // The open submissions and what they change, all in one request; a submission uses what main has and the entries it adds or changes.
  const [owner, name] = repo.split('/')
  const answer = await call<{ data?: { repository?: { pullRequests: { nodes: OpenPull[] } } }; errors?: { message: string }[] }>(fetchFn, token, 'POST', '/graphql', {
    query: PULLS_QUERY,
    variables: { owner, name, base },
  })
  if (answer.errors?.length || !answer.data?.repository) throw new Error(answer.errors?.[0]?.message ?? 'GitHub did not list the open submissions.')
  const open = answer.data.repository.pullRequests.nodes.filter((pull) => pull.headRefName !== STAGED_BRANCH)
  if (open.length > MAX_OPEN) throw new Error(`There are ${open.length} open submissions, too many to look into.`)
  const read: string[] = []
  for (const pull of open) {
    // More changes than one answer lists: that submission is compared on its own.
    if (pull.files.totalCount > pull.files.nodes.length) take(await entriesAt(token, repo, base, main, pull.headRefOid, fetchFn))
    else for (const file of pull.files.nodes) if (file.changeType !== 'DELETED' && isStoredPath(file.path)) read.push(`${pull.headRefOid}:${file.path}`)
  }
  const blobs = await readBlobs(token, repo, read, fetchFn)
  take(blobs.flatMap((blob, i) => (blob ? indexEntry({ path: read[i].slice(read[i].indexOf(':') + 1), text: blob.text }, blob.oid) ?? [] : [])))
  return used
}

const unescape = (text: string) => text.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** The keys below a prefix, when each was written and how big it is. */
export async function listStore(config: S3Config, prefix: string, fetchFn: typeof fetch): Promise<{ key: string; written: number; bytes: number }[]> {
  const found: { key: string; written: number; bytes: number }[] = []
  for (let next: string | undefined = ''; next !== undefined; ) {
    const query: Record<string, string> = { 'list-type': '2', prefix, ...(next ? { 'continuation-token': next } : {}) }
    const response = await fetchFn(await presign(config, { method: 'GET', key: '', expires: 60, query }))
    if (!response.ok) throw new Error(`The bucket answered ${response.status} to a list.`)
    const xml = await response.text()
    for (const [, item] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = /<Key>([\s\S]*?)<\/Key>/.exec(item)?.[1]
      if (key) found.push({ key: unescape(key), written: Date.parse(/<LastModified>(.*?)<\/LastModified>/.exec(item)?.[1] ?? ''), bytes: Number(/<Size>(\d+)<\/Size>/.exec(item)?.[1] ?? NaN) })
    }
    const more = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1]
    next = more ? unescape(more) : undefined
  }
  return found
}

async function remove(config: S3Config, keys: string[], fetchFn: typeof fetch): Promise<void> {
  if (config.keep) return
  for (const key of keys) {
    const response = await fetchFn(await presign(config, { method: 'DELETE', key, expires: 300 }), { method: 'DELETE' })
    await response.body?.cancel()
    if (!response.ok && response.status !== 404) throw new Error(`The bucket answered ${response.status} to a deletion.`)
  }
}

/** Deletes a picture for good: the original and everything derived from it, in the folder of its owner or in the shared one. */
export async function deletePicture(config: S3Config, sha256: string, fetchFn: typeof fetch, owner?: string): Promise<void> {
  // Listed, not taken from the entry: a variant of an earlier time goes too.
  await remove(config, (await listStore(config, `${fileDir(sha256, owner)}/`, fetchFn)).map((file) => file.key), fetchFn)
}

export interface Swept {
  /** The pictures (their sha256) that were deleted, or with `dry` would be. */
  deleted: string[]
  /** How many are left for the next time. */
  left: number
  /** How many pictures the store held. */
  total: number
}

/**
 * The clean-up: deletes the pictures of the store that nothing refers to and that are older than GRACE_MS. Throws, with nothing deleted, if it cannot be told
 * what is in use. `requests`: how many it may make; it deletes only as many pictures as fit, the rest is for the next time.
 */
export async function sweepStore(config: S3Config, data: DataRepo, given: typeof fetch, { now = Date.now(), dry = false, requests = Infinity } = {}): Promise<Swept> {
  let made = 0
  const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) => (made++, given(input, init))) as typeof fetch
  // The store first: what is put in and used while this runs is not on the list.
  const pictures = new Map<string, { keys: string[]; written: number }>()
  for (const { key, written } of await listStore(config, 'files/', fetchFn)) {
    const sha = parseFilePath(key)?.sha256
    if (!sha) continue // nothing the projects have put there
    const picture = pictures.get(sha) ?? { keys: [], written: 0 }
    picture.keys.push(key)
    // A time that cannot be read counts as now.
    picture.written = Math.max(picture.written, Number.isNaN(written) ? now : written)
    pictures.set(sha, picture)
  }
  // The index that CI made of a whole checkout is asked too: an entry that GitHub left out of an answer is still in there.
  const stored = await readStoredIndex(data.token, data.repo, fetchFn)
  if (!stored) throw new Error('There is no index made by CI.')
  const used = await filesInUse(data, fetchFn)
  for (const entry of stored.entries) for (const sha of entry.files ?? []) used.add(sha)

  const unused = [...pictures].filter(([sha, picture]) => !used.has(sha) && now - picture.written > GRACE_MS).sort(([, a], [, b]) => a.written - b.written)
  const deleted: string[] = []
  for (const [sha, picture] of unused.slice(0, MAX_SWEPT)) {
    if (made + picture.keys.length > requests) break
    try {
      if (!dry) await remove(config, picture.keys, fetchFn)
    } catch (error) {
      // A Worker may make only so many requests in one run: what was deleted is deleted, the rest is for the next time.
      if (deleted.length === 0) throw error
      break
    }
    deleted.push(sha)
  }
  return { deleted, left: unused.length - deleted.length, total: pictures.size }
}
