import { describe, expect, it } from 'vitest'
import { berlinLocal, berlinMoment, fromBerlinLocal, momentOfDay } from '../src/index.js'

describe('moments in Berlin', () => {
  it('are written with the offset that holds then', () => {
    expect(berlinMoment(new Date('2026-12-09T19:15:42Z'))).toBe('2026-12-09T20:15:00+01:00')
    expect(berlinMoment(new Date('2026-07-01T10:00:00Z'))).toBe('2026-07-01T12:00:00+02:00')
  })

  it('are typed and shown as local time', () => {
    expect(berlinLocal('2026-12-09T20:15:00+01:00')).toBe('2026-12-09T20:15')
    expect(berlinLocal('2026-07-01T12:00:00+02:00')).toBe('2026-07-01T12:00')
    expect(berlinLocal('2026-07-01')).toBe('2026-07-01T00:00')
    expect(berlinLocal('gestern')).toBeUndefined()
    expect(fromBerlinLocal('2026-12-09T20:15')).toBe('2026-12-09T20:15:00+01:00')
    expect(fromBerlinLocal('2026-07-01T12:00')).toBe('2026-07-01T12:00:00+02:00')
    expect(fromBerlinLocal('')).toBeUndefined()
  })

  it('follow the change of the clocks', () => {
    expect(fromBerlinLocal('2026-03-28T23:30')).toBe('2026-03-28T23:30:00+01:00')
    expect(fromBerlinLocal('2026-03-29T12:00')).toBe('2026-03-29T12:00:00+02:00')
    expect(fromBerlinLocal('2026-10-25T12:00')).toBe('2026-10-25T12:00:00+01:00')
    expect(momentOfDay('2026-03-29')).toBe('2026-03-29T00:00:00+01:00')
  })
})
