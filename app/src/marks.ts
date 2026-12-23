// The faces marked in a picture: where a mark is, in which row somebody stands, and where the field for the name goes. A place in the picture is
// the middle and the size as parts of the width and the height of the picture (Region), so it holds for every size the picture is shown in.

import type { Region, Value } from '@editor/core'
import type { Size } from './zoom.js'

const round = (n: number) => Math.round(n * 10000) / 10000
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

/** The smallest mark, in pixels of the picture as it is shown. */
const SMALLEST = 14

/** The region kept inside the picture, with few digits. */
function kept({ x, y, w, h }: Region): Region {
  const [width, height] = [clamp(w, 0, 1), clamp(h, 0, 1)]
  return { x: round(clamp(x, width / 2, 1 - width / 2)), y: round(clamp(y, height / 2, 1 - height / 2)), w: round(width), h: round(height) }
}

/** A circle of `size` pixels around a point of the picture (0 to 1), in a picture that is shown `shown` big. */
export const circle = (x: number, y: number, size: number, shown: Size): Region => {
  const d = clamp(size, SMALLEST, Math.min(shown.w, shown.h))
  return kept({ x, y, w: d / shown.w, h: d / shown.h })
}

/** A new mark is as big as the last one: in one picture the faces are alike. */
export const markAt = (x: number, y: number, shown: Size, last?: Region, size = 64): Region => (last ? kept({ ...last, x, y }) : circle(x, y, size, shown))

/** A mark moved by pixels. */
export const shifted = (at: Region, dx: number, dy: number, shown: Size): Region => kept({ ...at, x: at.x + dx / shown.w, y: at.y + dy / shown.h })

/**
 * The people in the order one reads them out: row by row from the back (the top), each from the left. Somebody belongs to the row when the middle
 * of the face is less than two thirds of a face away from the one beside it: a row may rise or fall a little. Those without a place come last (`loose`).
 */
export function rowsOf<T extends Pick<Value, 'at'>>(people: readonly T[]): { rows: T[][]; loose: T[] } {
  const placed = people.filter((p) => p.at)
  const rows: T[][] = []
  for (const one of [...placed].sort((a, b) => a.at!.x - b.at!.x)) {
    // From left to right: the row whose last face is nearest in height takes the next one.
    const near = rows
      .map((row) => ({ row, off: Math.abs(row.at(-1)!.at!.y - one.at!.y) }))
      .filter(({ row, off }) => off < (Math.max(row.at(-1)!.at!.h, one.at!.h) * 2) / 3)
      .sort((a, b) => a.off - b.off)[0]
    if (near) near.row.push(one)
    else rows.push([one])
  }
  const height = (row: T[]) => row.reduce((sum, p) => sum + p.at!.y, 0) / row.length
  return { rows: rows.sort((a, b) => height(a) - height(b)), loose: people.filter((p) => !p.at) }
}

/** The same people, in that order. */
export const inOrder = <T extends Pick<Value, 'at'>>(people: readonly T[]): T[] => {
  const { rows, loose } = rowsOf(people)
  return [...rows.flat(), ...loose]
}

/** What a row is called: `n` of `count`, counted from the back. */
export function rowName(n: number, count: number): string {
  if (count === 1) return 'Von links'
  const name = n === 0 ? 'Hintere Reihe' : n === count - 1 ? 'Vordere Reihe' : count === 3 ? 'Mittlere Reihe' : `${n + 1}. Reihe von hinten`
  return `${name}, von links`
}

/** What tells a mark from the others while the picture is open: its place, or who it is. */
export const markKey = (v: Value): string => (v.at ? `${v.at.x} ${v.at.y}` : `${v.value} ${v.label ?? ''}`)

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Where a panel goes beside a mark, inside of the window and not on the face: below it, else right, left or above; if there is no room at all, at the edge. */
export function beside(mark: Box, panel: Size, stage: Size, gap = 8): { left: number; top: number } {
  const x = clamp(mark.left + mark.width / 2 - panel.w / 2, gap, Math.max(gap, stage.w - panel.w - gap))
  const y = clamp(mark.top, gap, Math.max(gap, stage.h - panel.h - gap))
  const right = mark.left + mark.width + gap
  const left = mark.left - gap - panel.w
  const below = mark.top + mark.height + gap
  const above = mark.top - gap - panel.h
  if (below + panel.h + gap <= stage.h) return { left: x, top: Math.max(gap, below) }
  if (right + panel.w + gap <= stage.w) return { left: Math.max(gap, right), top: y }
  if (left >= gap) return { left, top: y }
  if (above >= gap) return { left: x, top: above }
  return { left: x, top: Math.max(gap, stage.h - panel.h - gap) }
}
