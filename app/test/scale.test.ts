import { expect, it } from 'vitest'
import { scaleDown, steps } from '../src/scale.js'

it('never shrinks a picture to less than half in one step', () => {
  for (const [w, h, tw, th] of [[4032, 3024, 2000, 1500], [2000, 1500, 400, 300], [12000, 9000, 400, 300], [3024, 4032, 300, 400], [8000, 500, 400, 25], [500, 400, 400, 320], [300, 200, 300, 200]]) {
    const way = steps(w, h, tw, th)
    expect(way.at(-1)).toEqual([tw, th])
    let [width, height] = [w, h]
    for (const [nextWidth, nextHeight] of way) {
      expect(width / nextWidth).toBeLessThanOrEqual(2.05)
      expect(height / nextHeight).toBeLessThanOrEqual(2.05)
      ;[width, height] = [nextWidth, nextHeight]
    }
  }
})

it('draws each step from the one before, in high quality', () => {
  const drawn: { from: number; to: number; quality?: string }[] = []
  const make = (width: number, height: number) => {
    const context = { imageSmoothingQuality: 'low', drawImage: (from: { width: number }, _x: number, _y: number, to: number) => drawn.push({ from: from.width, to, quality: context.imageSmoothingQuality }) }
    return { width, height, getContext: () => context } as never
  }
  expect(scaleDown({ width: 2000, height: 1500 } as never, 400, 300, make).width).toBe(400)
  expect(drawn).toEqual([{ from: 2000, to: 1000, quality: 'high' }, { from: 1000, to: 500, quality: 'high' }, { from: 500, to: 400, quality: 'high' }])
})
