// The check of a whole data repository, as the automatic check of a submission runs it: every entry for itself (shape, path,
// files, texts), and the entries among each other (every reference leads to an entry of an allowed type, no id twice).
//
// Two kinds of problems: what is wrong with an entry itself (not readable, wrong shape, wrong path) is an error and fails the check; what is
// wrong between entries (a reference into the void, a duplicate, a relation that does not match) is only a warning ("Problem"): the clients
// get along with it, and it is cleaned up piece by piece instead of blocking everybody else's changes. A handle that two accounts have is an error: their
// pages would lie at one address.

import { adviseObject, checkRefs, type Lookup } from './consistency.js'
import { checkParents } from './groups.js'
import { advisePlace, checkParent, checkSubtype } from './places.js'
import { adviseRelations } from './relations.js'
import { checkDuplicates, checkHandles } from './unique.js'
import { checkEvent } from './recurrence.js'
import { ENTRY_PATH, checkPath } from './paths.js'
import { joinRepo } from './transcript-files.js'
import type { Issue } from './types.js'
import { readObject } from './yaml/read.js'
import { validateEntryYaml } from './yaml/validate.js'

export interface RepoFile {
  path: string
  text: string
}

export interface RepoProblem {
  path: string
  issues: Issue[]
}

/** Where entries may be kept; a file there that is not an entry file is a mistake. Everything else in the repository is not our business. */
const OURS = /^(?:entities|contents|objects|folders|accounts)\//

/** The problems of the files of a repository, by file; none if all is well. Issues marked `warning` are incomplete or inconsistent, not unusable. `shaOf`: the texts of the files are compared with what their entries say. */
export function validateRepo(stored: RepoFile[], shaOf?: (text: string) => string): RepoProblem[] {
  const problems = new Map<string, Issue[]>()
  const add = (path: string, issue: Issue) => problems.set(path, [...(problems.get(path) ?? []), issue])
  const soft = (path: string, issue: Issue) => add(path, { ...issue, warning: true })

  const { files, strays, changed } = joinRepo(stored, shaOf)
  for (const path of strays) soft(path, { path: '/', message: 'no file of an entry has this text' })
  for (const path of changed) add(path, { path: '/', message: 'the text is not the one its entry was saved with (digest)' })

  const entries: { path: string; data: Record<string, unknown> }[] = []
  /** Entries that are broken still exist for the references to them: the others are not to be blamed for that. */
  const broken: { path: string; data: Record<string, unknown> }[] = []
  for (const file of files) {
    if (!OURS.test(file.path)) continue
    if (!ENTRY_PATH.test(file.path)) {
      add(file.path, { path: '/', message: 'not the path of an entry: <class>/<second last character of the id>/<last character>/<id>.yaml' })
      continue
    }
    const issues = validateEntryYaml(file.text)
    const data = readObject(file.text)
    if (issues.length > 0 || !data) {
      for (const issue of issues) add(file.path, issue)
      if (data && typeof data.id === 'string' && typeof data.type === 'string') broken.push({ path: file.path, data })
      continue
    }
    for (const issue of checkPath(file.path, data)) add(file.path, issue)
    entries.push({ path: file.path, data })
  }

  const index = new Map<string, { type: string; path: string; data?: Record<string, unknown> }>()
  for (const { path, data } of broken) if (!index.has(String(data.id))) index.set(String(data.id), { type: String(data.type), path })
  for (const { path, data } of entries) {
    const id = String(data.id)
    const known = index.get(id)
    if (known) soft(path, { path: '/id', message: `id "${id}" is also used by ${known.path}` })
    else index.set(id, { type: String(data.type), path, data })
  }
  const lookup: Lookup = (id) => index.get(id)
  for (const { path, data } of entries) {
    for (const issue of [...checkSubtype(data), ...checkEvent(data)]) add(path, issue)
    for (const issue of [...checkRefs(data, lookup), ...checkParent(data, lookup), ...checkParents(data, lookup), ...adviseObject(data), ...advisePlace(data, lookup), ...adviseRelations(data, (id) => index.get(id))]) soft(path, issue)
  }

  for (const [path, issues] of checkHandles(entries)) for (const issue of issues) add(path, issue)
  for (const [path, issues] of checkDuplicates(entries)) for (const issue of issues) soft(path, issue)

  return [...problems].map(([path, issues]) => ({ path, issues })).sort((a, b) => a.path.localeCompare(b.path))
}
