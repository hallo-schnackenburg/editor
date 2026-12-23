// The ids and paths of the examples of core's tests (core/test/fixtures/examples), by the names the tests use.
import { entryPath } from '@editor/core'
import { makeEntry, type Entry } from '../src/logic.js'

export const ID = {
  erika: '01kb4z8m3q7xv2n5r6t9c0ep3k',
  feuerwehr: '01kb4z8m3q7xv2n5r6t9c0fw4m',
  osterfeuer: '01kb4z8m3q7xv2n5r6t9c0ev5r',
  festplatz: '01kb4z8m3q7xv2n5r6t9c0pq6a',
  feuerwehrhaus: '01kb4z8m3q7xv2n5r6t9c0pq7b',
  tradition: '01kb4z8m3q7xv2n5r6t9c0ct8c',
  traditionen: '01kb4z8m3q7xv2n5r6t9c0tp9a',
} as const

export const PATH = {
  erika: entryPath('person', ID.erika),
  feuerwehr: entryPath('organization', ID.feuerwehr),
  osterfeuer: entryPath('event', ID.osterfeuer),
  festplatz: entryPath('place', ID.festplatz),
  feuerwehrhaus: entryPath('place', ID.feuerwehrhaus),
  tradition: entryPath('content', ID.tradition),
  traditionen: entryPath('folder', ID.traditionen),
} as const

/** A valid id (ULID) made from a short name, the same one every time (tests that need ids with names). */
export function uid(name: string): string {
  const alphabet = '0123456789abcdefghjkmnpqrstvwxyz'
  let h = 2166136261
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  let rest = ''
  for (let i = 0; i < 24; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
    rest += alphabet[h % 32]
  }
  return `01${rest}`.slice(0, 26)
}

/** An entry as it would be read from the repository: id made from `name`, file by `entryPath`, `fields` as YAML lines. */
export function mk(type: Parameters<typeof entryPath>[0], name: string, fields: string, parent?: string): Entry {
  const id = uid(name)
  const lines = `id: ${id}\ntype: ${type}\n${fields}${parent ? (type === 'place' ? `parent:\n  - value: ${parent}\n` : `parent: ${parent}\n`) : ''}`
  return makeEntry(entryPath(type, id), lines, 'sha')
}
