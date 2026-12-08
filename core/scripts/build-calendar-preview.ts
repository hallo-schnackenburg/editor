// The preview of a pull request: `npm run build-calendar-preview -- <repository with the changes> <repository of the base branch> <output directory> [today]`.
// Writes index.html (what the changes do to the dates, then all dates) and _headers (not for search engines) when the dates differ, and prints
// `changed=true` or `changed=false` (CI appends it to $GITHUB_OUTPUT). See core/src/calendar-page.ts, templates/validate.yml.

import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { buildCalendar } from '../src/calendar.js'
import { diffCalendar } from '../src/calendar-diff.js'
import { renderCalendarPage } from '../src/calendar-page.js'
import type { RepoFile } from '../src/repo.js'

const [head = '.', base, output, given] = process.argv.slice(2)
if (!base || !output) {
  console.error('usage: build-calendar-preview <repository with the changes> <repository of the base branch> <output directory> [today]')
  process.exit(2)
}

const today = given ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

function filesOf(root: string): RepoFile[] {
  try {
    return walk(join(root, 'entities')).map((file) => ({ path: relative(root, file).split('\\').join('/'), text: readFileSync(file, 'utf8') }))
  } catch {
    return []
  }
}

const was = buildCalendar(filesOf(base), today)
const now = buildCalendar(filesOf(head), today)
const changes = diffCalendar(was, now)
const changed = changes.length > 0
if (changed) {
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, 'index.html'), renderCalendarPage(now, today, { title: 'Kalender: Vorschau', changes }))
  writeFileSync(join(output, '_headers'), '/*\n  X-Robots-Tag: noindex, nofollow\n')
}
console.log(`changed=${changed} (${changes.length} dates)`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\nsummary=${changes.length}\n`)
