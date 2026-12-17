// The entries of the data repository: reading them, saving one, removing one, always as the signed-in person.
//
//   GET    /repo/index[?branch=submission/…]     one line per entry instead of the entries (index-read.ts): as of the newest commit of the base branch,
//                                            plus what that submission's branch changes
//   GET    /repo/bundle                      the texts of all entries in one gzip file (made by CI next to the index), for the first start of the editor
//   POST   /repo/read                        {paths, branch?}: the texts and shas of several entries at once (as GET /repo/entry gives one)
//   GET    /repo/entry?path=…[&branch=…]     the text and sha of one entry (of the submission's branch if it has it, else of the base branch)
//   PUT    /repo/entry                       saves one entry as a commit on a submission's branch
//   DELETE /repo/entry                       removes one entry the same way
//   POST   /repo/commit                      {branch, name, message, writes: [{path, text}], removals: [path], head?, pull?}: several entries in ONE commit
//                                            (with the head commit and the pull request the app knows, the branch and the pull request are not looked up first)
//                                            (a renaming rewrites the entries that mention the name: the branch must never be half renamed)
//
// A submission is a branch `submission/<login>/<slug>` with a pull request (submissions.ts). The first save makes the branch from the
// base branch and opens the pull request as a draft, with the name the person gave the submission as its title.
// Nothing invalid is written: an entry has to pass the checks of core (schema, path, files, text) first.

import { checkPath, isSubmissionBranch, readObject, settleHandle, validateEntryYaml, type Issue } from '@editor/core'
import { ENTRY_PATH, Refused, ensureBranch, failure, headOf, json, readBody, refPath } from './common.js'
import { call } from './github.js'
import { Repo } from './repository.js'
import type { GithubEnv } from './github.js'
import { readBundle, readIndex, readMany, readOne } from './index-read.js'
import { pullFor } from './submissions.js'
import type { Auth } from './session.js'

type Env = GithubEnv

/** The most entries one request reads. */
const MAX_READ = 300

/** The most entries one commit holds (a renaming with everything below it and every reference to it). */
const MAX_COMMIT = 300

const message = (given: unknown, fallback: string) => (typeof given === 'string' && given.trim() ? given.trim().slice(0, 200) : fallback)

function entryPath(value: unknown): string {
  if (typeof value !== 'string' || !ENTRY_PATH.test(value)) throw new Refused('Not the path of an entry (entities/…, contents/… or objects/…, ending in .yaml).')
  return value
}

function branchOf(value: unknown): string {
  if (!isSubmissionBranch(value)) throw new Refused('Not the branch of a submission (submission/<login>/<name>).')
  return value
}

/**
 * Checks what would be written. A submission may hold unfinished entries (a name missing, a reference to nothing): that is for the
 * person to see when handing in, and for the automatic check to hold back at the merge. What is refused here: text that is not
 * YAML (the form could not open it any more), and a file that is not where its id and type say (entities/, contents/ or objects/, by the last two characters of the id).
 */
export function checkBeforeSaving(path: string, text: string): Issue[] {
  const object = readObject(text)
  if (!object) return validateEntryYaml(text)
  return checkPath(path, object)
}

/**
 * The persons among the files that are written: a handle that the stored version has stays, and a person with a public profile gets one made of the
 * name (see `settleHandle`). What the handles of the others are is read only when one is needed.
 */
export async function settlePersons(files: { path: string; text: string }[], session: Auth, repo: string, base: string, branch: string, fetchFn: typeof fetch): Promise<{ path: string; text: string }[]> {
  if (!files.some((f) => readObject(f.text)?.type === 'person')) return files
  let taken: Set<string> | undefined
  const takenHandles = async (): Promise<Set<string>> => {
    if (taken) return taken
    const { entries } = await readIndex(session.access, repo, base, undefined, fetchFn)
    const texts = await readMany(session.access, repo, base, undefined, entries.filter((e) => e.type === 'person').map((e) => e.path), fetchFn)
    taken = new Set(texts.flatMap((t) => (typeof readObject(t.text)?.handle === 'string' ? [String(readObject(t.text)!.handle)] : [])))
    for (const f of files) {
      const handle = readObject(f.text)?.handle
      if (typeof handle === 'string') taken.add(handle)
    }
    return taken
  }
  const settled: { path: string; text: string }[] = []
  for (const file of files) {
    if (readObject(file.text)?.type !== 'person') {
      settled.push(file)
      continue
    }
    const before = (await readOne(session.access, repo, base, branch, file.path, fetchFn))?.text
    const wants = readObject(file.text)?.profile === true && !readObject(file.text)?.handle && !(before && readObject(before)?.handle)
    const text = settleHandle(file.text, { before, taken: wants ? await takenHandles() : new Set() })
    const made = readObject(text)?.handle
    if (taken && typeof made === 'string') taken.add(made)
    settled.push({ path: file.path, text })
  }
  return settled
}

const contentsUrl = (repo: string, path: string) => `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`

/**
 * What a save needs of the submission before it commits: that it is not finished, that there is a name if the pull request has to
 * be opened, and the branch. Returns what to do after the commit.
 */
async function prepare(data: Record<string, unknown>, session: Auth, repo: string, base: string, fetchFn: typeof fetch, makeBranch = true) {
  const branch = branchOf(data.branch)
  // The app says which commit of the branch it saw and which pull request it belongs to: nothing is asked for before the commit. If the
  // branch moved since, the commit notices (the branch is read again then); a closed pull request is known to the app from its own list.
  if (!makeBranch && typeof data.head === 'string' && /^[\w./-]{7,200}$/.test(data.head) && !data.head.includes('..') && typeof data.pull === 'number' && Number.isInteger(data.pull) && data.pull > 0) {
    return { branch, name: typeof data.name === 'string' ? data.name.trim().slice(0, 200) : '', pull: data.pull, head: data.head as string | undefined, fresh: false }
  }
  const head = await headOf(session.access, repo, branch, fetchFn)
  const exists = !!head
  const latest = exists ? await pullFor(session.access, repo, branch, fetchFn) : undefined
  if (latest && latest.state !== 'open') throw new Refused('Diese Fassung ist schon abgeschlossen. Lege eine neue an.', 409)
  const name = typeof data.name === 'string' ? data.name.trim().slice(0, 200) : ''
  if (!latest && !name) throw new Refused('The name of the submission is missing.')
  if (!exists && makeBranch) await ensureBranch(session.access, repo, base, branch, fetchFn)
  return { branch, name, pull: latest?.number, head, fresh: !exists }
}

/** Opens the pull request after the first commit. A submission that does not differ from the base (yet) has none: the next save tries again. */
async function afterCommit(prepared: Awaited<ReturnType<typeof prepare>>, repository: Repo): Promise<number | undefined> {
  if (prepared.pull !== undefined) return prepared.pull
  return (await repository.draft(prepared.branch, prepared.name, '', prepared.fresh))?.number
}

export async function handleRepo(request: Request, route: string, session: Auth, env: Env, fetchFn: typeof fetch): Promise<Response | null> {
  if (route !== '/repo/index' && route !== '/repo/bundle' && route !== '/repo/read' && route !== '/repo/entry' && route !== '/repo/commit') return null
  const repo = env.DATA_REPO
  const base = env.BASE_BRANCH ?? 'main'
  if (!repo) return json({ error: 'The server has no DATA_REPO.' }, 500)

  try {
    if (route === '/repo/index' && request.method === 'GET') {
      const given = new URL(request.url).searchParams.get('branch')
      const branch = given === null ? undefined : branchOf(given)
      const { exists, ...index } = await readIndex(session.access, repo, base, branch, fetchFn)
      return json({ base, branch: branch ?? null, exists, ...index })
    }

    if (route === '/repo/bundle' && request.method === 'GET') {
      return (await readBundle(session.access, repo, fetchFn)) ?? json({ error: 'There is no bundle (yet).' }, 404)
    }

    if (route === '/repo/read' && request.method === 'POST') {
      const data = await readBody(request)
      const paths = Array.isArray(data.paths) ? data.paths.map(entryPath) : []
      if (paths.length === 0) throw new Refused('There is nothing to read.')
      if (paths.length > MAX_READ) throw new Refused(`At most ${MAX_READ} entries can be read at once.`, 413)
      const branch = data.branch === undefined || data.branch === null ? undefined : branchOf(data.branch)
      return json({ entries: await readMany(session.access, repo, base, branch, paths, fetchFn) })
    }

    if (route === '/repo/entry' && request.method === 'GET') {
      const params = new URL(request.url).searchParams
      const path = entryPath(params.get('path'))
      const given = params.get('branch')
      const entry = await readOne(session.access, repo, base, given === null ? undefined : branchOf(given), path, fetchFn)
      return entry ? json(entry) : json({ error: 'There is no such entry.' }, 404)
    }

    if (route === '/repo/entry' && request.method === 'PUT') {
      const data = await readBody(request)
      const path = entryPath(data.path)
      if (typeof data.text !== 'string') throw new Refused('The text of the entry is missing.')
      const issues = checkBeforeSaving(path, data.text)
      if (issues.length > 0) throw new Refused('The entry is not valid.', 422, issues)
      const prepared = await prepare(data, session, repo, base, fetchFn)
      const [settled] = await settlePersons([{ path, text: data.text }], session, repo, base, prepared.branch, fetchFn)
      const saved = await call<{ content: { sha: string }; commit: { sha: string } }>(fetchFn, session.access, 'PUT', contentsUrl(repo, path), {
        message: message(data.message, `${typeof data.sha === 'string' ? 'Update' : 'Add'} ${path}`),
        content: btoa(String.fromCharCode(...new TextEncoder().encode(settled.text))),
        branch: prepared.branch,
        ...(typeof data.sha === 'string' ? { sha: data.sha } : {}),
      })
      return json({ path, sha: saved.content.sha, commit: saved.commit.sha, branch: prepared.branch, pull: await afterCommit(prepared, new Repo(session.access, repo, base, fetchFn)) })
    }

    if (route === '/repo/commit' && request.method === 'POST') {
      const data = await readBody(request)
      const writes = Array.isArray(data.writes) ? data.writes : []
      const removals = Array.isArray(data.removals) ? data.removals : []
      if (writes.length + removals.length === 0) throw new Refused('There is nothing to commit.')
      if (writes.length + removals.length > MAX_COMMIT) throw new Refused(`A commit can hold ${MAX_COMMIT} entries at most.`, 413)
      const files = writes.map((w: unknown) => {
        const { path, text } = (w ?? {}) as { path?: unknown; text?: unknown }
        const checked = entryPath(path)
        if (typeof text !== 'string') throw new Refused(`The text of ${checked} is missing.`)
        const issues = checkBeforeSaving(checked, text)
        if (issues.length > 0) throw new Refused(`${checked} is not valid.`, 422, issues)
        return { path: checked, text }
      })
      const gone = removals.map(entryPath)
      if (new Set([...files.map((f) => f.path), ...gone]).size !== files.length + gone.length) throw new Refused('A path is there twice.')
      const prepared = await prepare(data, session, repo, base, fetchFn, false)
      const repository = new Repo(session.access, repo, base, fetchFn)
      const settled = await settlePersons(files, session, repo, base, prepared.branch, fetchFn)
      // One commit; the branch is made from the base if it is not there yet. Nothing differs (everything written is there already): no commit.
      const commit = await repository.save(prepared.branch, settled.map((f) => ({ path: f.path, content: f.text })), gone, message(data.message, `Update ${files.length + gone.length} entries`), undefined, { head: prepared.head })
      return json({ ...(commit ? { commit } : {}), branch: prepared.branch, pull: await afterCommit(prepared, repository) })
    }

    if (route === '/repo/entry' && request.method === 'DELETE') {
      const data = await readBody(request)
      const path = entryPath(data.path)
      if (typeof data.sha !== 'string') throw new Refused('The sha of the entry to remove is missing.')
      const prepared = await prepare(data, session, repo, base, fetchFn)
      const removed = await call<{ commit: { sha: string } }>(fetchFn, session.access, 'DELETE', contentsUrl(repo, path), {
        message: message(data.message, `Remove ${path}`),
        sha: data.sha,
        branch: prepared.branch,
      })
      return json({ path, commit: removed.commit.sha, branch: prepared.branch, pull: await afterCommit(prepared, new Repo(session.access, repo, base, fetchFn)) })
    }
  } catch (error) {
    return failure(error)
  }
  return json({ error: 'Method not allowed.' }, 405)
}
