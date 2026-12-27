// The files of an object at the top of its form: how they are laid out, and what moves among them.
import type { FileEntry } from './prepare.js'
import { isAccompanying, movedFile } from './logic.js'

/** Up to this many files stand side by side; from more on the chosen one stands big beside small ones of all. */
export const FEW = 3
/** The small pages take this many rows; the rest is behind "+n", so that the head of the form keeps its height. */
export const ROWS = 2

export type Layout = 'none' | 'one' | 'few' | 'many'
export const layoutOf = (count: number): Layout => (count === 0 ? 'none' : count === 1 ? 'one' : count <= FEW ? 'few' : 'many')

/** The places of the pages that are shown when `slots` small ones fit: all of them, or the first ones and the chosen one, with one slot left for "+n". */
export function visible(count: number, slots: number, chosen: number): number[] {
  const all = Array.from({ length: count }, (_, i) => i)
  if (count <= slots) return all
  const room = Math.max(1, slots - 1)
  return chosen < room ? all.slice(0, room) : [...all.slice(0, room - 1), chosen]
}

/** What a file is called among the others: "Seite 3 von 24", "Datei 2 von 3"; nothing when it is the only one. */
export function placeName(files: readonly FileEntry[], sha: unknown, numbered: boolean): string {
  const file = files.find((f) => f.sha256 === sha)
  if (!file || files.length < 2) return ''
  if (isAccompanying(file)) return 'Vorschau'
  const own = files.filter((f) => !isAccompanying(f))
  return own.length < 2 ? '' : `${numbered ? 'Seite' : 'Datei'} ${own.indexOf(file) + 1} von ${own.length}`
}

/** The files after `sha` was dropped before or after `target`. */
export function dropped(files: FileEntry[], sha: string, target: string, after: boolean, numbered: boolean): FileEntry[] {
  const from = files.findIndex((f) => f.sha256 === sha)
  const at = files.findIndex((f) => f.sha256 === target)
  if (from < 0 || at < 0 || from === at) return files
  const to = at + (after ? 1 : 0) - (from < at ? 1 : 0)
  return to === from ? files : movedFile(files, sha, to - from, numbered)
}

/** The files with another one in the place of `sha` (its role and its number stay; what was written on the old one goes with it). */
export function replaced(files: FileEntry[], sha: string, file: FileEntry): { files: FileEntry[] } | { problem: string } {
  if (files.some((f) => f.sha256 === file.sha256)) return { problem: 'Diese Datei gehört schon dazu.' }
  return { files: files.map((f) => (f.sha256 === sha ? { ...file, role: f.role, ...(f.num === undefined ? {} : { num: f.num }) } : f)) }
}

/** Files that come together are taken in the order of their names ("scan_2" before "scan_10"). */
export const byName = <T extends { name: string }>(files: Iterable<T>): T[] => [...files].sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }))

/** What reading so many pages costs, in words: 5 to 10 cents a page. */
export function readingCost(pages: number): string {
  const dollars = (cents: number) => (cents / 100).toLocaleString('de', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `Das kostet etwa ${dollars(pages * 5)} bis ${dollars(pages * 10)} $.`
}
