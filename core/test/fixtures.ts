import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from 'yaml'

const ROOT = new URL('./fixtures/examples/', import.meta.url).pathname

/** Every example entry: its path as it would be in the repository, its text and the parsed data. */
export function examples(): { path: string; text: string; data: Record<string, any> }[] {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]))
  return walk(ROOT).sort().map((file) => {
    const text = readFileSync(file, 'utf8')
    return { path: relative(ROOT, file), text, data: parse(text) }
  })
}

/** The ids of the examples by the names the tests use. */
export const EX = {
  'erika-mustermann': '01kb4z8m3q7xv2n5r6t9c0ep3k',
  'feuerwehr-schnackenburg': '01kb4z8m3q7xv2n5r6t9c0fw4m',
  osterfeuer: '01kb4z8m3q7xv2n5r6t9c0ev5r',
  'elbdeich-festplatz': '01kb4z8m3q7xv2n5r6t9c0pq6a',
  feuerwehrhaus: '01kb4z8m3q7xv2n5r6t9c0pq7b',
  'osterfeuer-tradition': '01kb4z8m3q7xv2n5r6t9c0ct8c',
  traditionen: '01kb4z8m3q7xv2n5r6t9c0tp9a',
} as const

export const example = (name: string) => {
  const id = (EX as Record<string, string>)[name] ?? name
  return examples().find((e) => e.data.id === id)!.data
}

/** A valid id (ULID) made from a short name, the same one every time: for tests that need ids with names. The last two characters differ for names that differ in their last two letters. */
export function uid(name: string): string {
  const alphabet = '0123456789abcdefghjkmnpqrstvwxyz'
  let h = 2166136261
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  let rest = ''
  for (let i = 0; i < 12; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
    rest += alphabet[h % 32]
  }
  const tail = name.slice(-2).toLowerCase().replace(/[^0-9a-hjkmnp-tv-z]/g, 'z').padStart(2, 'z')
  return '01kb4z8m3q7xv2n5r6' + rest.slice(0, 6) + 'z'.repeat(0) + tail.slice(0, 2).padStart(2, 'z')
}
