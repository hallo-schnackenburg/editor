// Checks the entries of a data repository: `npm run validate-repo -- <directory of the repository>`.
// The automatic check of a submission runs this (templates/validate.yml). Problems are printed as GitHub annotations
// (`::error file=…::message`), which GitHub shows at the file; the exit code is 1 if there are any errors. What is only
// incomplete or inconsistent between entries (no group yet, a reference into the void, an id twice, ...) is printed as `::warning` and
// does not fail the check.
//
// With `--changed <file>` (a list of paths, one per line: what a pull request changes) only errors in those files fail the check: a file
// that is broken for itself and was not touched is somebody else's problem and must not stop a change that has nothing to do with it.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { blobSha } from '../src/blob-sha.js'
import { validateRepo, type RepoFile } from '../src/repo.js'

const args = process.argv.slice(2)
const changedAt = args.indexOf('--changed')
const changed = changedAt >= 0 ? new Set(readFileSync(args[changedAt + 1], 'utf8').split('\n').map((line) => line.trim()).filter(Boolean)) : undefined
if (changedAt >= 0) args.splice(changedAt, 2)
const root = args[0] ?? '.'

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const files: RepoFile[] = ['entities', 'contents', 'objects', 'folders', 'accounts'].flatMap((top) => {
  try {
    return walk(join(root, top)).map((file) => ({ path: relative(root, file).split('\\').join('/'), text: readFileSync(file, 'utf8') }))
  } catch {
    return [] // a repository without objects (yet)
  }
})

const problems = validateRepo(files, blobSha)
const all = problems.flatMap(({ path, issues }) => issues.map((issue) => ({ path, issue })))
const fails = ({ path, issue }: { path: string; issue: { warning?: true } }) => !issue.warning && (!changed || changed.has(path))
for (const x of all) console.log(`::${fails(x) ? 'error' : 'warning'} file=${x.path},title=Contents::${x.issue.path === '/' ? '' : `${x.issue.path}: `}${x.issue.message}`)
const errors = all.filter(fails).length
const warnings = all.length - errors
console.log(errors === 0 ? `${files.length} files checked, no errors${warnings ? `, ${warnings} problem(s) to resolve` : ''}.` : `${errors} error(s), ${warnings} problem(s) to resolve, in ${problems.length} of ${files.length} entries.`)
process.exit(errors === 0 ? 0 : 1)
