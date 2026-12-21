import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Activities, SHOW_AFTER, STAY } from '../src/activity.svelte.js'

// One place for all waiting (style/STYLE.md, "Warten"): the header lists a work once it takes a while, keeps it a moment, and keeps what failed.
describe('the activities', () => {
  let now = 0
  beforeEach(() => {
    now = 1_000_000
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())
  const make = () => new Activities(() => now)

  it('shows a work only once it has run for 2 s: a quick one never shows', () => {
    const busy = make()
    const handle = busy.start('Speichert')
    expect(busy.visible()).toEqual([])
    now += SHOW_AFTER - 1
    expect(busy.visible()).toEqual([])
    now += 1
    expect(busy.visible().map((a) => a.label)).toEqual(['Speichert'])
    handle.end()
  })

  it('keeps a work that was shown for a moment after it ended, so that it does not flicker', () => {
    const busy = make()
    const handle = busy.start('Übernimmt')
    now += SHOW_AFTER + 100
    handle.end()
    expect(busy.list).toHaveLength(1)
    vi.advanceTimersByTime(STAY - 100)
    expect(busy.list).toHaveLength(0)
  })

  it('drops a quick work at once', () => {
    const busy = make()
    busy.start('Speichert').end()
    expect(busy.list).toHaveLength(0)
  })

  it('goes through its steps', () => {
    const busy = make()
    const handle = busy.start('Übernimmt', { steps: ['Zusammenführen', 'Hauptfassung laden'] })
    expect(busy.list[0]!.step).toBe(0)
    handle.step('Hauptfassung laden')
    expect(busy.list[0]!.step).toBe(1)
  })

  it('keeps what failed, shown at once, until it is closed or done again', async () => {
    const busy = make()
    const retry = vi.fn()
    await expect(busy.run('Schlägt vor', async () => Promise.reject(new Error('Kein Netz')), { retry })).rejects.toThrow('Kein Netz')
    expect(busy.visible()).toMatchObject([{ label: 'Schlägt vor', error: 'Kein Netz' }])
    vi.advanceTimersByTime(60_000)
    expect(busy.list).toHaveLength(1)
    busy.again(busy.list[0]!.id)
    expect(retry).toHaveBeenCalledOnce()
    expect(busy.list).toHaveLength(0)
  })

  it('leaves no trace of a quiet failure (signed out, say)', async () => {
    const busy = make()
    await expect(busy.run('Liest', async () => Promise.reject(new Error('weg')), { quiet: () => true })).rejects.toThrow()
    expect(busy.list).toHaveLength(0)
  })
})
