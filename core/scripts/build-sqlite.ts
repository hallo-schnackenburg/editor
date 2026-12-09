// Writes the SQLite database of a data repository: `npm run build-sqlite -- <directory of the repository> <output directory> [commit]`.
// CI runs this with the index (templates/validate.yml): entries.sqlite is kept on the branch `artifacts`, for clients that ask questions of the
// whole archive (the archive browser). See core/src/sqlite-rows.ts and scripts/sqlite-write.ts.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { sqliteRows } from '../src/sqlite-rows.js'
import type { RepoFile } from '../src/repo.js'
import { writeSqlite } from './sqlite-write.js'

const [root = '.', output, commit = ''] = process.argv.slice(2)
if (!output) {
  console.error('usage: build-sqlite <directory of the repository> <output directory> [commit]')
  process.exit(2)
}

if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`build-sqlite: ${root} is not a directory (the path is relative to the current directory, which is core/ under npm run)`)
  process.exit(1)
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const files: RepoFile[] = ['entities', 'contents', 'objects', 'folders'].flatMap((top) => {
  try {
    return walk(join(root, top)).map((file) => ({ path: relative(root, file).split('\\').join('/'), text: readFileSync(file, 'utf8') }))
  } catch {
    return []
  }
})

const rows = sqliteRows(files)
if (rows.entries.length === 0) {
  console.error(`build-sqlite: no entries found in ${root}`)
  process.exit(1)
}
mkdirSync(output, { recursive: true })
const target = join(output, 'entries.sqlite')
writeSqlite(target, rows, { commit, generated: new Date().toISOString() })
console.log(`entries.sqlite: ${rows.entries.length} entries, ${rows.refs.length} references, ${rows.search.length} in the search, written to ${output} (${statSync(target).size} bytes)`)
