// One-time migration of a data repository: the title of an office was the `note` of the relation (`kind: office`), now it is its `name`
// (`note` is the free remark again). Only the key changes, in the text itself; everything else in a file stays as it is.
//
//   npm run migrate-relation-name -- <data repository> [--write]
//
// Without `--write` nothing is changed: the run says how many files it would change. The run can be repeated.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (n.startsWith('.') || n === 'node_modules' ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : [])

/** The text with the `note` of every relation of the kind office written as `name` (an item that has a `name` already is left alone). */
export function renameOfficeNote(text: string): string {
  const lines = text.split('\n')
  const indent = (line: string) => line.length - line.trimStart().length
  for (let i = 0; i < lines.length; i++) {
    const start = /^(\s*)- /.exec(lines[i]!)
    if (!start) continue
    const base = start[1]!.length
    let end = i + 1
    while (end < lines.length && (lines[end]!.trim() === '' || indent(lines[end]!) > base)) end++
    const item = lines.slice(i, end).map((l, k) => (k === 0 ? l.replace(/^(\s*)- /, '$1  ') : l))
    const key = (name: string) => item.findIndex((l) => new RegExp(`^\\s+${name}:`).test(l))
    if (!item.some((l) => /^\s+kind:\s*office\s*$/.test(l)) || key('name') !== -1) continue
    const at = key('note')
    if (at === -1) continue
    lines[i + at] = lines[i + at]!.replace(/^(\s*)(- )?note:/, (_m, space: string, dash?: string) => `${space}${dash ?? ''}name:`)
  }
  return lines.join('\n')
}

if (process.argv[1]?.endsWith('migrate-relation-name.ts')) {
  const [root, flag] = process.argv.slice(2)
  if (!root || (flag !== undefined && flag !== '--write')) {
    console.error('Usage: npm run migrate-relation-name -- <data repository> [--write]')
    process.exit(1)
  }
  const write = flag === '--write'
  let seen = 0
  let changed = 0
  for (const dir of ['entities']) {
    for (const path of walk(join(root, dir)).filter((p) => p.endsWith('.yaml'))) {
      seen++
      const text = readFileSync(path, 'utf8')
      const next = renameOfficeNote(text)
      if (next === text) continue
      changed++
      if (write) writeFileSync(path, next)
      else if (changed <= 3) console.log(`would change ${relative(root, path)}`)
    }
  }
  console.log(`${seen} entries, ${changed} ${write ? 'changed' : 'to change (run again with --write)'}.`)
}
