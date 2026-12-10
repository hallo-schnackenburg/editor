// One-time migration of a data repository: the `license` of an object was the credit line shown with the picture (©Name, Foto: Name),
// now it is `credit`, and `license` is the choice of what others may do with it. Only the key of that line changes, in the text itself;
// everything else in a file stays as it is. A `license` that is one of the new values is left alone.
//
//   npm run migrate-license-credit -- <data repository> [--write]
//
// Without `--write` nothing is changed: the run says how many files it would change. The run can be repeated.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (n.startsWith('.') || n === 'node_modules' ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : [])

const LICENSES = ['all_rights', 'commune', 'cc_by', 'cc_by_sa', 'cc_by_nc', 'cc0']

/** The text of an object with its `license` line as `credit` (unless it is a value of the choice, or there is a `credit` already). */
export function migrateCredit(text: string): string {
  if (/^credit:/m.test(text)) return text
  return text.replace(/^license:([ \t]*)(.*)$/m, (line, space: string, value: string) => (LICENSES.includes(value.trim().replace(/^['"]|['"]$/g, '')) ? line : `credit:${space}${value}`))
}

if (process.argv[1]?.endsWith('migrate-license-credit.ts')) {
  const [root, flag] = process.argv.slice(2)
  if (!root || (flag !== undefined && flag !== '--write')) {
    console.error('Usage: npm run migrate-license-credit -- <data repository> [--write]')
    process.exit(1)
  }
  const write = flag === '--write'
  let seen = 0
  let changed = 0
  for (const path of walk(join(root, 'objects')).filter((p) => p.endsWith('.yaml'))) {
    seen++
    const text = readFileSync(path, 'utf8')
    const next = migrateCredit(text)
    if (next === text) continue
    changed++
    if (write) writeFileSync(path, next)
    else if (changed <= 3) console.log(`would change ${relative(root, path)}`)
  }
  console.log(`${seen} entries, ${changed} ${write ? 'changed' : 'to change (run again with --write)'}.`)
}
