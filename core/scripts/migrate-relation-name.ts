// One-time migration of a data repository: the title of an office was the `note` of the relation (`kind: office`), now it is its `name`
// (`note` is the free remark again), and the kinds mayor, deputy_mayor, chair, board_member, fire_chief and pastor are offices with the title as
// `name`; the `published` (a day) of a content is its `published_at` (a moment). Only those lines change, in the text itself; everything else in a file stays as it is.
//
//   npm run migrate-relation-name -- <data repository> [--write]
//
// Without `--write` nothing is changed: the run says how many files it would change. The run can be repeated.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { momentOfDay } from '../src/index.js'

const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (n.startsWith('.') || n === 'node_modules' ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : [])

/** The kinds that are an office now, with their title for a person of a gender (neutral, female, male). */
const TITLES: Record<string, [string, string, string]> = {
  mayor: ['Bürgermeister:in', 'Bürgermeisterin', 'Bürgermeister'],
  deputy_mayor: ['Stellvertretende:r Bürgermeister:in', 'Stellvertretende Bürgermeisterin', 'Stellvertretender Bürgermeister'],
  chair: ['Vorsitzende:r', 'Vorsitzende', 'Vorsitzender'],
  board_member: ['Vorstandsmitglied', 'Vorstandsmitglied', 'Vorstandsmitglied'],
  fire_chief: ['Ortsbrandmeister:in', 'Ortsbrandmeisterin', 'Ortsbrandmeister'],
  pastor: ['Pfarrer:in', 'Pfarrerin', 'Pfarrer'],
}

/**
 * The text with the relations of the old kinds (mayor, deputy_mayor, chair, board_member, fire_chief, pastor) as offices (the title as `name`,
 * in the form of the gender of the person), and the `note` of an office, which was its title, as `name`. An item that has a `name` already is left alone.
 */
export function migrateOffices(text: string): string {
  const gender = /^gender:\s*(female|male)\s*$/m.exec(text)?.[1]
  const lines = text.split('\n')
  const indent = (line: string) => line.length - line.trimStart().length
  for (let i = 0; i < lines.length; i++) {
    const start = /^(\s*)- /.exec(lines[i]!)
    if (!start) continue
    const base = start[1]!.length
    let end = i + 1
    while (end < lines.length && (lines[end]!.trim() === '' || indent(lines[end]!) > base)) end++
    const at = (name: string) => {
      for (let k = i; k < end; k++) if (new RegExp(`^\\s*(- )?${name}:`).test(lines[k]!)) return k
      return -1
    }
    const kindAt = at('kind')
    if (kindAt === -1 || at('name') !== -1) continue
    const kind = /kind:\s*([a-z_]+)\s*$/.exec(lines[kindAt]!)?.[1]
    if (kind === 'office') {
      const noteAt = at('note')
      if (noteAt !== -1) lines[noteAt] = lines[noteAt]!.replace(/^(\s*)(- )?note:/, (_m, space: string, dash?: string) => `${space}${dash ?? ''}name:`)
    } else if (kind && TITLES[kind]) {
      const title = TITLES[kind]![gender === 'female' ? 1 : gender === 'male' ? 2 : 0]
      const keep = /^(\s*)(- )?kind:/.exec(lines[kindAt]!)!
      // The name goes below the kind, level with the other keys of the item.
      const key = ' '.repeat(keep[1]!.length + (keep[2] ? 2 : 0))
      lines[kindAt] = lines[kindAt]!.replace(/kind:\s*[a-z_]+\s*$/, 'kind: office')
      lines.splice(kindAt + 1, 0, `${key}name: ${title}`)
      end++
    }
  }
  return lines.join('\n')
}

/** The `published` of a content (a day) as `published_at` (the beginning of that day, with its offset in Berlin). */
export function migratePublished(text: string): string {
  return text.replace(/^published:[ \t]*['"]?(\d{4}-\d{2}-\d{2})['"]?[ \t]*$/m, (_m, day: string) => `published_at: ${momentOfDay(day)}`)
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
  for (const dir of ['entities', 'contents']) {
    for (const path of walk(join(root, dir)).filter((p) => p.endsWith('.yaml'))) {
      seen++
      const text = readFileSync(path, 'utf8')
      const next = migratePublished(migrateOffices(text))
      if (next === text) continue
      changed++
      if (write) writeFileSync(path, next)
      else if (changed <= 3) console.log(`would change ${relative(root, path)}`)
    }
  }
  console.log(`${seen} entries, ${changed} ${write ? 'changed' : 'to change (run again with --write)'}.`)
}
