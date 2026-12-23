import type { Region } from '@editor/core'
import { describe, expect, it } from 'vitest'
import { beside, circle, inOrder, markAt, rowName, rowsOf, shifted } from '../src/marks.js'

const shown = { w: 800, h: 400 }
const at = (x: number, y: number, h = 0.1): Region => ({ x, y, w: h / 2, h })
const who = (name: string, x: number, y: number, h?: number) => ({ name, at: at(x, y, h) })
const names = (rows: { name: string }[][]) => rows.map((r) => r.map((p) => p.name).join(''))

describe('a mark in a picture', () => {
  it('is a circle as it is seen, whatever the shape of the picture', () => {
    const r = circle(0.5, 0.5, 80, shown)
    expect([r.w * shown.w, r.h * shown.h]).toEqual([80, 80])
  })
  it('stays inside the picture and never gets too small to take hold of', () => {
    expect(circle(0, 1, 80, shown)).toEqual({ x: 0.05, y: 0.9, w: 0.1, h: 0.2 })
    expect(circle(0.5, 0.5, -30, shown).w * shown.w).toBeCloseTo(14)
    expect(shifted(at(0.5, 0.5), 9999, -9999, shown)).toEqual({ x: 0.975, y: 0.05, w: 0.05, h: 0.1 })
  })
  it('is as big as the last one', () => {
    expect(markAt(0.3, 0.4, shown, at(0.8, 0.8, 0.2))).toEqual({ x: 0.3, y: 0.4, w: 0.1, h: 0.2 })
    expect(markAt(0.3, 0.4, shown).w * shown.w).toBe(64)
  })
})

describe('the rows of a group', () => {
  it('are read from the back to the front, each from the left', () => {
    const people = [who('f', 0.7, 0.62), who('b', 0.5, 0.31), who('d', 0.2, 0.6), who('a', 0.2, 0.3), who('e', 0.45, 0.61), who('c', 0.8, 0.29)]
    expect(names(rowsOf(people).rows)).toEqual(['abc', 'def'])
    expect(inOrder(people).map((p) => p.name).join('')).toBe('abcdef')
  })
  it('may rise from one side to the other', () => {
    const slanted = ['a', 'b', 'c', 'd', 'e'].map((n, i) => who(n, 0.1 + i * 0.2, 0.5 - i * 0.05))
    const front = ['f', 'g', 'h', 'i', 'j'].map((n, i) => who(n, 0.12 + i * 0.2, 0.68 - i * 0.05))
    expect(names(rowsOf([...front, ...slanted]).rows)).toEqual(['abcde', 'fghij'])
  })
  it('leave out who has no place, and those come last', () => {
    const loose = { name: 'x', at: undefined }
    expect(rowsOf([loose, who('a', 0.1, 0.1)])).toMatchObject({ rows: [[{ name: 'a' }]], loose: [{ name: 'x' }] })
    expect(inOrder([loose, who('a', 0.1, 0.1)]).map((p) => p.name)).toEqual(['a', 'x'])
  })
  it('have a name that says which one it is', () => {
    expect([0].map((n) => rowName(n, 1))).toEqual(['Von links'])
    expect([0, 1].map((n) => rowName(n, 2))).toEqual(['Hintere Reihe, von links', 'Vordere Reihe, von links'])
    expect(rowName(1, 3)).toBe('Mittlere Reihe, von links')
    expect(rowName(1, 4)).toBe('2. Reihe von hinten, von links')
  })
})

describe('the field for the name', () => {
  const panel = { w: 264, h: 270 }
  it('lies in the window and not on the face, wherever the face is', () => {
    for (const stage of [{ w: 1100, h: 800 }, { w: 640, h: 700 }]) {
      for (let x = 0; x <= stage.w - 60; x += 40) for (let y = 0; y <= stage.h - 60; y += 40) {
        const p = beside({ left: x, top: y, width: 60, height: 60 }, panel, stage)
        expect(p.left >= 0 && p.top >= 0 && p.left + panel.w <= stage.w && p.top + panel.h <= stage.h, `${x} ${y}`).toBe(true)
        const covers = p.left < x + 60 && p.left + panel.w > x && p.top < y + 60 && p.top + panel.h > y
        expect(covers, `${x} ${y}`).toBe(false)
      }
    }
  })
  it('stays in a small window too', () => {
    expect(beside({ left: 100, top: 180, width: 60, height: 60 }, panel, { w: 390, h: 400 })).toEqual({ left: 8, top: 122 })
  })
})
