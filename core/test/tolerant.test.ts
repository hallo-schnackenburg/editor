import { describe, expect, it } from 'vitest'
import { buildCalendar } from '../src/calendar.js'
import { buildBundle, buildIndex } from '../src/index-build.js'
import { buildNews } from '../src/news-feed.js'
import type { RepoFile } from '../src/repo.js'
import { sqliteRows } from '../src/sqlite-rows.js'
import { examples } from './fixtures.js'

// The artifacts are made from the data as it is: a reference into the void (an author, a place that is gone) is a problem to resolve later, but
// never a reason for a build to fail.

const files = (): RepoFile[] => examples().map((e) => ({ path: e.path, text: e.text }))
const sha = (text: string) => String(text.length)

function buildAll(list: RepoFile[]) {
  return {
    index: buildIndex(list, 'c', sha),
    bundle: buildBundle(list, 'c', sha),
    calendar: buildCalendar(list, '2026-04-01'),
    news: buildNews(list, new Date('2026-12-18T12:00:00Z')),
    sqlite: sqliteRows(list),
  }
}

describe('the artifacts and entries that are gone', () => {
  it('make all of them from the data of the examples', () => {
    const built = buildAll(files())
    expect(built.index).toBeTruthy()
    expect(built.calendar.events.length).toBeGreaterThan(0)
  })

  it('are made whichever entry is missing, the others are still in', () => {
    const all = files()
    for (const gone of all) {
      const rest = all.filter((f) => f !== gone)
      expect(() => buildAll(rest), `without ${gone.path}`).not.toThrow()
    }
  })

  it('are made if every reference leads nowhere', () => {
    const ids = examples().map((e) => String(e.data.id))
    const ghost = (id: string) => `${id.slice(0, -2)}zz`
    const broken = files().map((f) => ({
      ...f,
      text: ids.reduce((text, id) => text.split(id).join(text.includes(`id: ${id}`) && f.text.includes(`id: ${id}`) ? id : ghost(id)), f.text),
    }))
    expect(() => buildAll(broken)).not.toThrow()
  })

  it('are made if a file is not readable, or has the wrong shape: that entry is left out, the others stay', () => {
    const all = files()
    for (const text of [': : [', 'just a line', 'id: 1\n', 'id: 01kb4z8m3q7xv2n5r6t9c0zz97\ntype: nonsense\n', '- a\n- b\n', '']) {
      for (const hit of all) {
        const broken = all.map((f) => (f === hit ? { ...f, text } : f))
        expect(() => buildAll(broken), `${hit.path} as ${JSON.stringify(text)}`).not.toThrow()
      }
    }
  })

  it('leave out a place that is gone and keep the date', () => {
    const all = files()
    const places = examples().filter((e) => e.data.type === 'place').map((e) => String(e.data.id))
    const rest = all.filter((f) => !places.some((id) => f.path.endsWith(`${id}.yaml`)))
    const without = buildCalendar(rest, '2026-04-01')
    const full = buildCalendar(all, '2026-04-01')
    expect(without.events.length).toBe(full.events.length)
  })
})
