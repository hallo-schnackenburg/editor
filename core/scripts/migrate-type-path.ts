// One-time migration of a data repository to the type path: `type: object` with `kind: image` and `subtype: photo` becomes
// `type: object:image:photo` (a place `place:locality:village`, a folder `folder:album`). Everything else in a file stays as it is.
//
//   npm run migrate-type-path -- <data repository> [--write]
//
// Without `--write` nothing is changed: the run says how many files it would change. A file that is in the path form already is left alone,
// so the run can be repeated.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { foldText } from '../src/index.js'

const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (n.startsWith('.') || n === 'node_modules' ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : [])

const [root, flag] = process.argv.slice(2)
if (!root || (flag !== undefined && flag !== '--write')) {
  console.error('Usage: npm run migrate-type-path -- <data repository> [--write]')
  process.exit(1)
}
const write = flag === '--write'

let seen = 0
let changed = 0
for (const dir of ['entities', 'contents', 'objects', 'folders']) {
  for (const path of walk(join(root, dir)).filter((p) => p.endsWith('.yaml'))) {
    seen++
    const text = readFileSync(path, 'utf8')
    const next = foldText(text)
    if (next === text) continue
    changed++
    if (write) writeFileSync(path, next)
    else if (changed <= 3) console.log(`would change ${relative(root, path)}`)
  }
}
console.log(`${seen} entries, ${changed} ${write ? 'changed' : 'to change (run again with --write)'}.`)
