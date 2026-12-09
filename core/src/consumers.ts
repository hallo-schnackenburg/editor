// Which clients have to be built again: those that read an artifact that is not the same as it was. The artifacts job
// (.github/workflows/validate.yml) asks this after it made the artifacts, before it replaces the branch `artifacts`; the list of clients
// is consumers.yaml in the editor repository.

import { parse } from 'yaml'

export interface Consumer {
  repo: string
  workflow: string
  reads: string[]
}

/** The clients of the text of consumers.yaml; entries without a repo, a workflow or something they read are left out. */
export function parseConsumers(text: string): Consumer[] {
  const data: unknown = parse(text)
  const list = typeof data === 'object' && data !== null ? (data as { consumers?: unknown }).consumers : undefined
  if (!Array.isArray(list)) return []
  return list.flatMap((c: unknown) => {
    if (typeof c !== 'object' || c === null) return []
    const { repo, workflow, reads } = c as Record<string, unknown>
    const files = Array.isArray(reads) ? reads.filter((r): r is string => typeof r === 'string') : []
    return typeof repo === 'string' && typeof workflow === 'string' && files.length > 0 ? [{ repo, workflow, reads: files }] : []
  })
}

/** An artifact as it counts for a change: JSON without the time it was made and the commit it was made from (new every time); any other file as it is. */
function comparable(text: string): string {
  try {
    const data: unknown = JSON.parse(text)
    if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
      const { generated: _generated, commit: _commit, ...rest } = data as Record<string, unknown>
      return JSON.stringify(rest)
    }
    return JSON.stringify(data)
  } catch {
    return text
  }
}

/**
 * The clients that read an artifact that differs between `previous` and `current` (file name to text). An artifact that is not there before
 * (the first run) counts as changed; one that is not there now, too, so that the client sees that it is gone.
 */
export function changedConsumers(consumers: Consumer[], previous: ReadonlyMap<string, string>, current: ReadonlyMap<string, string>): Consumer[] {
  const same = (file: string) => {
    const before = previous.get(file)
    const now = current.get(file)
    return before !== undefined && now !== undefined && comparable(before) === comparable(now)
  }
  return consumers.filter((c) => c.reads.some((file) => !same(file)))
}
