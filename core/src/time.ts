// Moments in the time of the place (Europe/Berlin): a moment is stored as ISO with its offset (2026-12-09T20:15:00+01:00), so that it is
// unambiguous without calculating, and typed and shown as the local time of the place.

const ZONE = 'Europe/Berlin'

/** The offset of the zone at a moment, in minutes (60 in winter, 120 in summer). */
function offsetMinutes(at: Date): number {
  const part = new Intl.DateTimeFormat('en', { timeZone: ZONE, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const m = /GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(part)
  return m?.[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0
}

const pad = (n: number) => String(n).padStart(2, '0')
const offsetText = (minutes: number) => `${minutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`

/** The local time of a moment as `2026-12-09T20:15` (what an input of type datetime-local takes). */
function localParts(at: Date): string {
  const t = new Date(at.getTime() + offsetMinutes(at) * 60000)
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`
}

/** The moment as it is stored: local time and offset, to the minute (`2026-12-09T20:15:00+01:00`). */
export function berlinMoment(at: Date = new Date()): string {
  return `${localParts(at)}:00${offsetText(offsetMinutes(at))}`
}

/** A stored moment (or a day) as local time for an input: `2026-12-09T20:15`. A day is its beginning. Nothing for what is no moment. */
export function berlinLocal(stored: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}$/.test(stored)) return `${stored}T00:00`
  const at = new Date(stored)
  return Number.isNaN(at.getTime()) ? undefined : localParts(at)
}

/** What was typed as local time (`2026-12-09T20:15`) as a stored moment, with the offset that holds there then. Nothing for what is no time. */
export function fromBerlinLocal(local: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local)
  if (!m) return undefined
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]))
  // The offset at that wall time: found from the moment it would be with the offset of its own day, then once more from the result.
  const guess = offsetMinutes(new Date(wall))
  const offset = offsetMinutes(new Date(wall - guess * 60000))
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00${offsetText(offset)}`
}

/** A day (`2026-01-02`) as the stored moment of its beginning (`2026-01-02T00:00:00+01:00`). */
export function momentOfDay(day: string): string {
  return fromBerlinLocal(`${day}T00:00`) ?? day
}
