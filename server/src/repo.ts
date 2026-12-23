// The entries of the data repository: reading them and saving them (one commit for everything written and removed), always as the signed-in person.
//
//   GET    /repo/index[?branch=submission/…]     one line per entry instead of the entries (index-read.ts): as of the newest commit of the base branch,
//                                            plus what that submission's branch changes
//   GET    /repo/bundle                      the texts of all entries in one gzip file (made by CI next to the index), for the first start of the editor
//   POST   /repo/read                        {paths, branch?}: the texts and shas of several entries at once (of the submission's branch where it has them, else of the base branch)
//   POST   /repo/commit                      {branch, name, message, writes: [{path, text}], removals: [path], head?, pull?}: several entries in ONE commit
//                                            (with the head commit and the pull request the app knows, the branch and the pull request are not looked up first)
//                                            (from: the commit of the base branch a new submission starts at, instead of its newest)
//                                            (direct: true, saw: {path: sha or null}: into the base branch itself, see direct.ts)
//                                            (a renaming rewrites the entries that mention the name: the branch must never be half renamed)
//
// A submission is a branch `submission/<login>/<slug>` with a pull request (submissions.ts). The first save makes the branch from the
// base branch and opens the pull request as a draft, with the name the person gave the submission as its title.
// Nothing invalid is written: an entry has to pass the checks of core (schema, path, files, text) first.

import { isSubmissionBranch, readObject, settleAccount } from '@editor/core'
import { ENTRY_PATH, Refused, failure, headOf, json, readBody } from '@editor/lib/common'
import { Repo } from '@editor/lib/repository'
import type { GithubEnv } from '@editor/lib/github'
import { readBundle, readIndex, readMany } from '@editor/lib/index-read'
import { checkBeforeSaving } from '@editor/lib/checks'
import { saveDirect } from './direct.js'
import { pullFor } from './submissions.js'
import type { Auth } from '@editor/lib/session'

type Env = GithubEnv

/** The most entries one request reads. */
const MAX_READ = 300

/** The most entries one commit holds (a renaming with everything below it and every reference to it). */
const MAX_COMMIT = 300
/** The entries come with what is written on their files: a book of minutes has some hundred pages. */
const MAX_COMMIT_BODY = 2_000_000

const message = (given: unknown, fallback: string) => (typeof given === 'string' && given.trim() ? given.trim().slice(0, 200) : fallback)

function entryPath(value: unknown): string {
  if (typeof value !== 'string' || !ENTRY_PATH.test(value)) throw new Refused('Not the path of an entry (entities/…, contents/… or objects/…, ending in .yaml).')
  return value
}

/** A commit the app names (none: nothing, or nothing that looks like one). */
const commitOf = (value: unknown) => (typeof value === 'string' && /^[\w-]{7,64}$/.test(value) ? value : undefined)

function branchOf(value: unknown): string {
  if (!isSubmissionBranch(value)) throw new Refused('Not the branch of a submission (submission/<login>/<name>).')
  return value
}

/** The accounts among the files that are written: name and handle stay as the stored version has them (see `settleAccount`); the editor makes none. */
export async function settleAccounts(files: { path: string; text: string }[], session: Auth, repo: string, base: string, branch: string | undefined, fetchFn: typeof fetch): Promise<{ path: string; text: string }[]> {
  // The stored versions of all accounts at once (a few requests of 100, not one per account).
  const accounts = files.filter((file) => readObject(file.text)?.type === 'account')
  const stored = new Map((await readMany(session.access, repo, base, branch, accounts.map((file) => file.path), fetchFn)).map((found) => [found.path, found.text]))
  return files.map((file) => (accounts.includes(file) ? { path: file.path, text: settleAccount(file.text, { before: stored.get(file.path) }) } : file))
}

/**
 * What a save needs of the submission before it commits: that it is not finished, that there is a name if the pull request has to
 * be opened, and the branch. Returns what to do after the commit.
 */
async function prepare(data: Record<string, unknown>, session: Auth, repo: string, fetchFn: typeof fetch) {
  const branch = branchOf(data.branch)
  // The app says which commit of the branch it saw and which pull request it belongs to: nothing is asked for before the commit. If the
  // branch moved since, the commit notices (the branch is read again then); a closed pull request is known to the app from its own list.
  if (typeof data.head === 'string' && /^[\w./-]{7,200}$/.test(data.head) && !data.head.includes('..') && typeof data.pull === 'number' && Number.isInteger(data.pull) && data.pull > 0) {
    return { branch, name: typeof data.name === 'string' ? data.name.trim().slice(0, 200) : '', pull: data.pull, head: data.head as string | undefined, fresh: false }
  }
  const head = await headOf(session.access, repo, branch, fetchFn)
  const exists = !!head
  const latest = exists ? await pullFor(session.access, repo, branch, fetchFn) : undefined
  if (latest && latest.state !== 'open') throw new Refused('Diese Fassung ist schon abgeschlossen. Lege eine neue an.', 409)
  const name = typeof data.name === 'string' ? data.name.trim().slice(0, 200) : ''
  if (!latest && !name) throw new Refused('The name of the submission is missing.')
  return { branch, name, pull: latest?.number, head, fresh: !exists }
}

/** Opens the pull request after the first commit. A submission that does not differ from the base (yet) has none: the next save tries again. */
async function afterCommit(prepared: Awaited<ReturnType<typeof prepare>>, repository: Repo): Promise<number | undefined> {
  if (prepared.pull !== undefined) return prepared.pull
  return (await repository.draft(prepared.branch, prepared.name, '', prepared.fresh))?.number
}

export async function handleRepo(request: Request, route: string, session: Auth, env: Env, fetchFn: typeof fetch): Promise<Response | null> {
  if (route !== '/repo/index' && route !== '/repo/bundle' && route !== '/repo/read' && route !== '/repo/commit') return null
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
      return json({ entries: await readMany(session.access, repo, base, branch, paths, fetchFn, true) })
    }

    if (route === '/repo/commit' && request.method === 'POST') {
      const data = await readBody(request, MAX_COMMIT_BODY)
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
      if (data.direct === true) {
        const settled = await settleAccounts(files, session, repo, base, undefined, fetchFn)
        const commit = await saveDirect(session.access, repo, base, { files: settled, removals: gone, message: message(data.message, `Update ${files.length + gone.length} entries`), saw: data.saw }, fetchFn)
        return json({ ...(commit ? { commit } : {}), branch: null })
      }
      const prepared = await prepare(data, session, repo, fetchFn)
      const repository = new Repo(session.access, repo, base, fetchFn)
      const settled = await settleAccounts(files, session, repo, base, prepared.branch, fetchFn)
      // One commit; the branch is made from the base if it is not there yet. Nothing differs (everything written is there already): no commit.
      const commit = await repository.save(prepared.branch, settled.map((f) => ({ path: f.path, content: f.text })), gone, message(data.message, `Update ${files.length + gone.length} entries`), undefined, { head: prepared.head }, { from: commitOf(data.from) })
      return json({ ...(commit ? { commit } : {}), branch: prepared.branch, pull: await afterCommit(prepared, repository) })
    }

  } catch (error) {
    return failure(error)
  }
  return json({ error: 'Method not allowed.' }, 405)
}
