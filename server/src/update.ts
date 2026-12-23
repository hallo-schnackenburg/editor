// Brings a submission up to date with the base branch: the base branch is merged into the submission's branch as a commit with two parents,
// the entries that both sides changed merged by field (core/src/yaml/merge-tree.ts). GitHub's own merge works on lines and takes a reformatted
// file over a deleted reference. With conflicts nothing is written: they are returned, and the call is made again with the answers.
//
//   POST /repo/submissions/<n>/update   {answers?: {"<path>#<field>": "mine" | "theirs"}}
//     -> {state: 'current'}                                   the branch has everything the base branch has
//     -> {state: 'conflicts', conflicts: [...]}               a decision is needed, nothing was changed
//     -> {state: 'updated', head, merged, cleaned}            the branch is at the new commit

import { ENTRY_PATH, TEXT_PATH, mergeTrees, splitEntry, type Choice, type TreeConflict } from '@editor/core'
import { Refused, readWhole } from '@editor/lib/common'
import { GitHubError, call } from '@editor/lib/github'
import { Repo, diffTrees, type ChangedFile } from '@editor/lib/repository'

export type Updated = { state: 'current' } | { state: 'conflicts'; conflicts: TreeConflict[] } | { state: 'updated'; head: string; merged: number; cleaned: number }

/**
 * The files of the branch that the merge would lose: in the branch, not in the tree that is made (the base branch with the changes on top),
 * and not deleted on purpose (by the base branch since the common ancestor, or by the merge itself). There should be none; if there are, the
 * merge is not written.
 */
export function lostFiles(o: { head: Map<string, string>; common: Map<string, string>; main: Map<string, string>; tree: { path: string; sha?: null }[]; removed: Set<string> }): string[] {
  const result = new Set(o.main.keys())
  for (const node of o.tree) {
    if (node.sha === null) result.delete(node.path)
    else result.add(node.path)
  }
  return [...o.head.keys()].filter((path) => !result.has(path) && !(o.common.has(path) && !o.main.has(path)) && !o.removed.has(path)).sort()
}

const parse = (value: unknown): Record<string, Choice> => {
  const answers: Record<string, Choice> = {}
  if (typeof value === 'object' && value !== null) for (const [key, choice] of Object.entries(value)) if (choice === 'mine' || choice === 'theirs') answers[key] = choice
  return answers
}
export { parse as answersOf }

export async function updateSubmission(token: string, repo: string, branch: string, head: string, baseBranch: string, answers: Record<string, Choice>, fetchFn: typeof fetch): Promise<Updated> {
  const main = (await call<{ object: { sha: string } }>(fetchFn, token, 'GET', `/repos/${repo}/git/ref/heads/${baseBranch}`)).object.sha
  const relation = await call<{ merge_base_commit: { sha: string }; ahead_by: number }>(fetchFn, token, 'GET', `/repos/${repo}/compare/${head}...${main}?per_page=1`)
  // The base branch is not ahead of the branch: nothing to bring.
  if (relation.ahead_by === 0) return { state: 'current' }
  const common = relation.merge_base_commit.sha
  // The trees of the three commits, whole: the compare API lists at most 300 files, and what it leaves out would be lost in the merge.
  const git = new Repo(token, repo, baseBranch, fetchFn)
  const [commonTree, headTree, mainTree] = await Promise.all([git.treeOf(common), git.treeOf(head), git.treeOf(main)])
  const mineSide = { files: diffTrees(commonTree, headTree) }
  const theirsFiles = diffTrees(commonTree, mainTree)

  const paths = (files: ChangedFile[]) => files.flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])])
  const entries = [...new Set([...paths(theirsFiles), ...paths(mineSide.files)])].filter((p) => ENTRY_PATH.test(p)).sort()
  const blobs = await readWhole(token, repo, [...entries.map((p) => `${common}:${p}`), ...entries.map((p) => `${head}:${p}`), ...entries.map((p) => `${main}:${p}`)], fetchFn)
  const texts = (offset: number): Record<string, string | undefined> => Object.fromEntries(entries.map((p, i) => [p, blobs[offset * entries.length + i]?.text]))
  const [base, mine, theirs] = [texts(0), texts(1), texts(2)]

  const merged = mergeTrees({ base, mine, theirs }, answers)
  if (merged.conflicts.length > 0) return { state: 'conflicts', conflicts: merged.conflicts }

  // The tree of the base branch, with what the branch has on top where that differs: the entries as merged, and the other files the branch changed.
  const writes = new Map(merged.writes.map((w) => [w.path, w.text]))
  const removed = new Set(merged.removals)
  /** Texts of the branch that the merged entries do not have any more. */
  const dropped = new Set<string>()
  const tree: Record<string, unknown>[] = []
  for (const path of entries) {
    const text = writes.has(path) ? writes.get(path) : removed.has(path) ? undefined : mine[path]
    // What is written on its files is in files of its own: the ones it no longer has go with it.
    const now = text === undefined ? undefined : await splitEntry(path, text)
    for (const file of mine[path] === undefined ? [] : (await splitEntry(path, mine[path]!)).files) if (!now?.files.some((f) => f.path === file.path)) dropped.add(file.path)
    if (text === theirs[path]) continue
    const was = theirs[path] === undefined ? [] : (await splitEntry(path, theirs[path]!)).files
    tree.push(now === undefined ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content: now.text })
    for (const file of now?.files ?? []) tree.push({ path: file.path, mode: '100644', type: 'blob', content: file.text })
    for (const file of was) if (!now?.files.some((f) => f.path === file.path)) tree.push({ path: file.path, mode: '100644', type: 'blob', sha: null })
  }
  const theirNames = new Set(paths(theirsFiles))
  for (const f of mineSide.files) {
    if (ENTRY_PATH.test(f.filename) || TEXT_PATH.test(f.filename) || theirNames.has(f.filename)) continue
    tree.push({ path: f.filename, mode: '100644', type: 'blob', sha: f.status === 'removed' ? null : f.sha })
  }
  const lost = lostFiles({ head: headTree, common: commonTree, main: mainTree, tree: tree as { path: string; sha?: null }[], removed: new Set([...removed, ...dropped]) })
  if (lost.length > 0) throw new Refused(`Der Abgleich würde ${lost.length} Dateien der Fassung verlieren (zum Beispiel ${lost[0]}). Es wurde nichts geändert.`, 409)
  const commitOfMain = await call<{ tree: { sha: string } }>(fetchFn, token, 'GET', `/repos/${repo}/git/commits/${main}`)
  const made = await call<{ sha: string }>(fetchFn, token, 'POST', `/repos/${repo}/git/trees`, { base_tree: commitOfMain.tree.sha, tree })
  const commit = await call<{ sha: string }>(fetchFn, token, 'POST', `/repos/${repo}/git/commits`, { message: `Stand von ${baseBranch} übernommen`, tree: made.sha, parents: [head, main] })
  try {
    await call(fetchFn, token, 'PATCH', `/repos/${repo}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`, { sha: commit.sha })
  } catch (error) {
    if (error instanceof GitHubError && (error.status === 422 || error.status === 409)) throw new GitHubError('Der Branch hat sich geändert.', 409)
    throw error
  }
  return { state: 'updated', head: commit.sha, merged: writes.size + removed.size, cleaned: merged.cleaned }
}
