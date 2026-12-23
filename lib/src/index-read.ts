// The index of the data repository for the editor (see core/src/index-build.ts): CI keeps one on the branch `artifacts`; what is newer
// than it is added here, so the answer is never behind the base branch. A submission is the index of the base branch plus what its
// branch changes. Without an index (CI has not run yet) or with too many changes, everything is read and indexed once.

import { buildIndex, indexEntry, isStoredPath, type IndexEntry, type RepoIndex } from '@editor/core'
import { Refused, readBlobs, readEntries, readOids, readWhole } from './common.js'
import { GitHubError, call, raw } from './github.js'
import { Repo, type ChangedFile } from './repository.js'

export const ARTIFACTS_BRANCH = 'artifacts'
const INDEX_FILE = 'index.json'
const BUNDLE_FILE = 'entries.ndjson.gz'

export interface IndexAnswer {
  /** The commit of the base branch the entries are as of. */
  commit: string
  /** The commit the entries of a submission are as of (the base commit for the base branch). */
  head: string
  entries: IndexEntry[]
}

/** Where the index stands: the heads of the base branch and of a submission branch, and the blob of the index CI made. */
interface State {
  base?: string
  branch?: string
  file?: string
}

/** Where the index stands, in one GraphQL request: the head of the base branch, the head of a submission branch (if one is asked for and it is there), and the blob of the index CI made (if there is one). */
async function stateOf(token: string, repo: string, base: string, branch: string | undefined, fetchFn: typeof fetch): Promise<State> {
  const [owner, name] = repo.split('/')
  const query =
    'query($owner:String!,$name:String!,$r0:String!,$r1:String!,$e0:String!){repository(owner:$owner,name:$name){' +
    'r0:ref(qualifiedName:$r0){target{oid}} r1:ref(qualifiedName:$r1){target{oid}} f0:object(expression:$e0){oid}}}'
  const variables = { owner, name, r0: `refs/heads/${base}`, r1: `refs/heads/${branch ?? base}`, e0: `${ARTIFACTS_BRANCH}:${INDEX_FILE}` }
  const data = await call<{ data?: { repository?: Record<string, { target?: { oid: string }; oid?: string } | null> }; errors?: { message: string }[] }>(fetchFn, token, 'POST', '/graphql', { query, variables })
  const found = data.data?.repository
  if (data.errors?.length || !found) throw new GitHubError(data.errors?.[0]?.message ?? 'GitHub could not tell where the branches stand.', 502)
  return { base: found.r0?.target?.oid, branch: branch === undefined ? undefined : found.r1?.target?.oid, file: found.f0?.oid }
}

/** The sha of a file on the branch `artifacts`, or null if there is none (one GraphQL request). */
async function indexFile(token: string, repo: string, name: string, fetchFn: typeof fetch): Promise<string | null> {
  const [blob] = await readOids(token, repo, [`${ARTIFACTS_BRANCH}:${name}`], fetchFn)
  return blob ?? null
}

/** The bundle of the texts of all entries that CI made (gzip, passed on as it is), or null if there is none (yet). */
export async function readBundle(token: string, repo: string, fetchFn: typeof fetch): Promise<Response | null> {
  const sha = await indexFile(token, repo, BUNDLE_FILE, fetchFn)
  if (!sha) return null
  const upstream = await raw(fetchFn, token, `/repos/${repo}/git/blobs/${sha}`)
  return new Response(upstream.body, { headers: { 'content-type': 'application/gzip', 'cache-control': 'private, no-store' } })
}

/** The last index read per repository, by the sha of its blob (which names its content, so it is never stale): the download and parse are saved while CI has not made a new one. The access was checked by the request for the sha. */
const parsed = new Map<string, { sha: string; index: RepoIndex }>()

/** For tests: the fake GitHub names blobs by length, not by content. */
export const forgetIndexes = () => {
  parsed.clear()
  computed.clear()
  ofSubmission.clear()
}

/** What was read and indexed here the last time, per repository: the start for the next request while CI has no usable index (none yet, or of another version), so that not everything is read again. */
const computed = new Map<string, { commit: string; entries: IndexEntry[] }>()

/** The entries of a submission's branch, by base commit and head commit. */
const ofSubmission = new Map<string, IndexEntry[]>()

/** The index CI made, or null if there is none (yet) or it is not one we can read. `blob` is the sha of its blob if the caller has it (null: there is none). */
export async function readStoredIndex(token: string, repo: string, fetchFn: typeof fetch, blob?: string | null): Promise<RepoIndex | null> {
  const sha = blob === undefined ? await indexFile(token, repo, INDEX_FILE, fetchFn) : blob
  if (!sha) return null
  const known = parsed.get(repo)
  if (known?.sha === sha) return known.index
  // The blob API (not the contents API) because the index may be larger than the contents API delivers; as it is (raw), parsed by the runtime:
  // no base64 to decode, which cost most of the time of a request.
  try {
    const data = (await (await raw(fetchFn, token, `/repos/${repo}/git/blobs/${sha}`)).json()) as Partial<RepoIndex>
    if (data.version !== 4 || typeof data.commit !== 'string' || !Array.isArray(data.entries)) return null
    parsed.set(repo, { sha, index: data as RepoIndex })
    return data as RepoIndex
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return null
  }
}

/** The entries with the changed files applied; the texts of the files that are there are read at `ref`. */
async function applied(token: string, repo: string, entries: IndexEntry[], files: ChangedFile[], ref: string, fetchFn: typeof fetch): Promise<IndexEntry[]> {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]))
  const read: string[] = []
  for (const file of files) {
    if (file.previous_filename) byPath.delete(file.previous_filename)
    if (!isStoredPath(file.filename)) continue
    if (file.status === 'removed') byPath.delete(file.filename)
    else read.push(file.filename)
  }
  const blobs = await readBlobs(token, repo, read.map((path) => `${ref}:${path}`), fetchFn)
  read.forEach((path, i) => {
    const entry = blobs[i] ? indexEntry({ path, text: blobs[i]!.text }, blobs[i]!.oid) : undefined
    if (entry) byPath.set(path, entry)
    else byPath.delete(path)
  })
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** Everything read and indexed: the way if there is no index to continue from. */
async function indexed(token: string, repo: string, commit: string, fetchFn: typeof fetch): Promise<IndexEntry[]> {
  const entries = await readEntries(token, repo, commit, fetchFn)
  const shas = new Map(entries.map((e) => [e.text, e.sha]))
  return buildIndex(entries.map((e) => ({ path: e.path, text: e.text })), commit, (text) => shas.get(text) ?? '').entries
}

/** The index of the base branch as of its newest commit. */
/** An index of an older version (before `parent` and the folders) is not continued from: everything is read then. */
// Every request computes it itself: a Worker must not wait for a promise of another request (Cloudflare drops it when that request has ended,
// and every later request of the isolate would wait for it in vain). What was computed is kept (`computed`): that is a value, not a promise.
const baseIndex = computeBaseIndex

async function computeBaseIndex(token: string, repo: string, base: string, state: State, fetchFn: typeof fetch): Promise<{ commit: string; entries: IndexEntry[] }> {
  const head = state.base
  if (!head) throw new Refused(`The base branch "${base}" does not exist (is the repository empty?).`, 409)
  const kept = computed.get(repo)
  const stored = await readStoredIndex(token, repo, fetchFn, state.file ?? null)
  // From the newer of the two: the stored index if it is at the head, else what this isolate made (from a stored one or later): while CI lags
  // behind (minutes after a merge) that is already at the head, and nothing is worked out again.
  const start = stored?.commit === head ? stored : (kept ?? stored)
  if (start) {
    const since = start.commit === head ? { head, files: [] } : await new Repo(token, repo, base, fetchFn).changes(start.commit, head)
    if (since) {
      const result = { commit: since.head, entries: await applied(token, repo, start.entries, since.files, since.head, fetchFn) }
      computed.set(repo, result)
      return result
    }
  }
  const result = { commit: head, entries: await indexed(token, repo, head, fetchFn) }
  computed.set(repo, result)
  return result
}

/** The index of the base branch, or (with `branch`) of the base branch with the changes of that submission. A branch that is not there (yet) is the base. */
export async function readIndex(token: string, repo: string, base: string, branch: string | undefined, fetchFn: typeof fetch, files = false): Promise<IndexAnswer & { exists: boolean }> {
  const state = await stateOf(token, repo, base, branch, fetchFn)
  const main = await baseIndex(token, repo, base, state, fetchFn)
  const head = state.branch
  if (!head) return { ...main, head: main.commit, exists: false }
  return { commit: main.commit, head, entries: await entriesAt(token, repo, base, main, head, fetchFn), exists: true }
}

/** The entries of the head commit of a submission, made of the index of the base branch. */
export async function entriesAt(token: string, repo: string, base: string, main: { commit: string; entries: IndexEntry[] }, head: string, fetchFn: typeof fetch): Promise<IndexEntry[]> {
  // Commits never change: what was made of this pair of commits is still right (kept for a few, the newest).
  const key = `${repo}:${main.commit}:${head}`
  let entries = ofSubmission.get(key)
  if (!entries) {
    const found = await new Repo(token, repo, base, fetchFn).compare(main.commit, head)
    entries = found ? await applied(token, repo, main.entries, found.files, head, fetchFn) : await indexed(token, repo, head, fetchFn)
    ofSubmission.set(key, entries)
    for (const old of [...ofSubmission.keys()].slice(0, Math.max(0, ofSubmission.size - 6))) ofSubmission.delete(old)
  }
  return entries
}

/** Many entries at once (a few requests of 100): from the submission's branch where it has the file, else from the base branch. What is not there is left out. `whole`: with what is written on their files. */
export async function readMany(token: string, repo: string, base: string, branch: string | undefined, paths: string[], fetchFn: typeof fetch, whole = false): Promise<{ path: string; sha: string; text: string }[]> {
  const found = new Map<string, { path: string; sha: string; text: string }>()
  for (const ref of branch ? [branch, base] : [base]) {
    const missing = paths.filter((p) => !found.has(p))
    if (missing.length === 0) break
    const blobs = await (whole ? readWhole : readBlobs)(token, repo, missing.map((p) => `${ref}:${p}`), fetchFn)
    missing.forEach((path, i) => {
      const blob = blobs[i]
      if (blob) found.set(path, { path, sha: blob.oid, text: blob.text })
    })
  }
  return paths.flatMap((p) => found.get(p) ?? [])
}

/** One entry's text and sha: from the submission's branch if it has the file, else from the base branch. */
export async function readOne(token: string, repo: string, base: string, branch: string | undefined, path: string, fetchFn: typeof fetch): Promise<{ path: string; sha: string; text: string } | null> {
  for (const ref of branch ? [branch, base] : [base]) {
    const [blob] = await readBlobs(token, repo, [`${ref}:${path}`], fetchFn)
    if (blob) return { path, sha: blob.oid, text: blob.text }
  }
  return null
}
