// Saving straight into the base branch, without a submission (the switch "Direkt" at the Hauptfassung in the editor). Nobody looks at it first, so
// what an acceptance checks is checked here: the entries are valid, and nothing that is removed is still referred to. The editor says which version
// of each entry it saw (`saw`): if somebody changed one since, nothing is written (412), and the editor makes a submission of it instead.

import { splitEntry, validateRepo } from '@editor/core'
import { Refused, headOf } from '@editor/lib/common'
import { GitHubError } from '@editor/lib/github'
import { readIndex, readMany } from '@editor/lib/index-read'
import { Repo } from '@editor/lib/repository'

export interface Direct {
  files: { path: string; text: string }[]
  removals: string[]
  message: string
  /** The version (sha) of each path the editor saw; null: it was not there. */
  saw: unknown
}

/** How often it is tried when somebody else moves the branch in the same moment (an upload, say). */
const ATTEMPTS = 3

/** Which version the editor saw, by path; every path has to be named. */
function versionsOf(saw: unknown, paths: string[]): Map<string, string | null> {
  const given = (typeof saw === 'object' && saw !== null ? saw : {}) as Record<string, unknown>
  return new Map(
    paths.map((path) => {
      const sha = Object.hasOwn(given, path) ? given[path] : undefined
      if (sha !== null && typeof sha !== 'string') throw new Refused(`The version of ${path} is missing.`)
      return [path, sha]
    }),
  )
}

/** Returns the commit, or null if everything is there already. */
export async function saveDirect(token: string, repo: string, base: string, { files, removals, message, saw }: Direct, fetchFn: typeof fetch): Promise<string | null> {
  const paths = [...files.map((f) => f.path), ...removals]
  const versions = versionsOf(saw, paths)
  const broken = validateRepo(files).flatMap((r) => r.issues.filter((i) => !i.warning).map((issue) => ({ path: r.path, issue })))
  if (broken.length > 0) throw new Refused(`Der Eintrag ist nicht vollständig: ${broken[0]!.path}: ${broken[0]!.issue.message}`, 422, broken.map((b) => b.issue))

  // As they are stored: compared with what is there.
  const texts = new Map(await Promise.all(files.map(async (f) => [f.path, (await splitEntry(f.path, f.text)).text] as const)))
  for (let attempt = 1; ; attempt++) {
    const head = await headOf(token, repo, base, fetchFn)
    if (!head) throw new Refused(`The base branch "${base}" does not exist.`, 409)
    // Read at the commit that is built on: if the branch moves after this, the save below notices.
    const stored = new Map((await readMany(token, repo, head, undefined, paths, fetchFn)).map((e) => [e.path, e]))
    // What is there already just as it is to be written (a save whose answer got lost) is no change of somebody else.
    const changed = paths.filter((path) => (stored.get(path)?.sha ?? null) !== versions.get(path) && stored.get(path)?.text !== texts.get(path))
    if (changed.length > 0) throw new Refused('Der Eintrag wurde inzwischen geändert.', 412)
    if (removals.length > 0) {
      const { entries } = await readIndex(token, repo, base, undefined, fetchFn)
      const touched = new Set(paths)
      const removed = new Set(removals)
      for (const gone of entries.filter((e) => removed.has(e.path))) {
        const user = entries.find((e) => !touched.has(e.path) && e.refs?.includes(gone.id))
        if (user) throw new Refused(`„${gone.title}“ lässt sich nicht löschen: „${user.title}“ verweist darauf.`, 422)
      }
    }
    try {
      return await new Repo(token, repo, base, fetchFn).save(base, files.map((f) => ({ path: f.path, content: f.text })), removals, message, head, { head })
    } catch (error) {
      if (!(error instanceof GitHubError && error.status === 409) || attempt >= ATTEMPTS) throw error
    }
  }
}
