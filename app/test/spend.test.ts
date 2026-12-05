import { describe, expect, it } from 'vitest'
import { dollars, Spend } from '../src/spend.svelte.js'

const memory = () => {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data }
}
const day = (iso: string) => () => new Date(iso)

describe('what the helper costs', () => {
  it('starts with Sonnet and keeps the choice', () => {
    const storage = memory()
    const spend = new Spend(storage, day('2026-12-06T10:00:00Z'))
    expect(spend.model).toBe('sonnet')
    spend.choose('opus')
    expect(new Spend(storage, day('2026-12-06T10:00:00Z')).model).toBe('opus')
  })

  it('adds up this session and this month, and starts a new month at zero', () => {
    const storage = memory()
    const spend = new Spend(storage, day('2026-12-06T10:00:00Z'))
    spend.add(0.25)
    spend.add(0.5)
    spend.add(undefined)
    spend.add(-1)
    expect(spend.session).toBeCloseTo(0.75)
    expect(new Spend(storage, day('2026-12-20T10:00:00Z')).month).toBeCloseTo(0.75)
    const january = new Spend(storage, day('2027-01-02T10:00:00Z'))
    expect(january.month).toBe(0)
    january.add(0.1)
    expect(january.month).toBeCloseTo(0.1)
  })

  it('writes small amounts so that they read well', () => {
    expect(dollars(0)).toBe('0,00 $')
    expect(dollars(0.004)).toBe('< 0,01 $')
    expect(dollars(3.1)).toBe('3,10 $')
  })
})
