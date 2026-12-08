// Writes the calendar of a data repository: `npm run build-calendar -- <directory of the repository> <output directory> [today, 2026-12-08]`.
// CI runs this on every push to the base branch and every night (templates/validate.yml): calendar.json is kept on the branch `artifacts`
// with the index. See core/src/calendar.ts.

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { buildCalendar } from '../src/calendar.js'
import type { RepoFile } from '../src/repo.js'

const [root = '.', output, given] = process.argv.slice(2)
if (!output) {
  console.error('usage: build-calendar <directory of the repository> <output directory> [today]')
  process.exit(2)
}

/** Today in Berlin: the calendar starts and ends by it, whatever time zone the runner has. */
const today = given ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const files: RepoFile[] = (() => {
  try {
    return walk(join(root, 'entities')).map((file) => ({ path: relative(root, file).split('\\').join('/'), text: readFileSync(file, 'utf8') }))
  } catch {
    return []
  }
})()

const calendar = buildCalendar(files, today)
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'calendar.json'), JSON.stringify(calendar))
console.log(`calendar.json: ${calendar.events.length} dates from ${calendar.from} to ${calendar.to} written to ${output}`)
