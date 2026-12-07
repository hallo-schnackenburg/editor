/** What the camera wrote into a JPEG: when the picture was taken, with what, and where. Nothing is made up: a missing tag is missing. */
export interface Exif {
  /** The day of the shot: 2026-01-05. */
  taken?: string
  /** Local time of the shot with the time of day, ISO without zone: 2026-01-05T13:34:25. */
  at?: string
  /** The serial number of the camera: it tells two cameras of the same model apart. */
  serial?: string
  /** Drones: the tilt of the camera in degrees (0 level, -90 straight down), where it looks (compass degrees, 0 north) and the height above the start in metres. */
  pitch?: number
  yaw?: number
  height?: number
  camera?: string
  /** Decimal degrees, "lat, lon". */
  gps?: string
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }

export async function readExif(file: Blob): Promise<Exif | undefined> {
  try {
    if (!/^image\/jpe?g$/.test(file.type)) return undefined
    const view = new DataView(await file.slice(0, 256 * 1024).arrayBuffer())
    if (view.getUint16(0) !== 0xffd8) return undefined
    const result: Exif = {}
    for (let at = 2; at + 4 < view.byteLength; ) {
      const marker = view.getUint16(at)
      const size = view.getUint16(at + 2)
      if (marker === 0xffe1) {
        if (view.getUint32(at + 4) === 0x45786966) Object.assign(result, parse(view, at + 10))
        else Object.assign(result, droneOf(view, at + 4, size - 2))
      }
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break
      at += 2 + size
    }
    return Object.keys(result).length > 0 ? result : undefined
  } catch {
    // unreadable: no data
  }
  return undefined
}

const XMP = 'http://ns.adobe.com/xap/1.0/'

/** What a drone writes into the XMP of its pictures: where the camera looks, and how high it flies. */
function droneOf(view: DataView, start: number, length: number): Exif | undefined {
  if (start + XMP.length > view.byteLength || length < XMP.length) return undefined
  let head = ''
  for (let i = 0; i < XMP.length; i++) head += String.fromCharCode(view.getUint8(start + i))
  if (head !== XMP) return undefined
  const end = Math.min(view.byteLength, start + Math.min(length, 65_000))
  let xmp = ''
  for (let i = start + XMP.length; i < end; i++) xmp += String.fromCharCode(view.getUint8(i))
  const number = (name: string): number | undefined => {
    const m = new RegExp(`drone-dji:${name}="([+-]?[0-9.]+)"`).exec(xmp)
    const value = m ? Number(m[1]) : NaN
    return Number.isFinite(value) ? value : undefined
  }
  const found: Exif = {}
  const pitch = number('GimbalPitchDegree')
  const yaw = number('GimbalYawDegree')
  const height = number('RelativeAltitude')
  if (pitch !== undefined) found.pitch = pitch
  if (yaw !== undefined) found.yaw = yaw
  if (height !== undefined) found.height = height
  return Object.keys(found).length > 0 ? found : undefined
}

function parse(view: DataView, start: number): Exif | undefined {
  const little = view.getUint16(start) === 0x4949
  const u16 = (o: number) => view.getUint16(start + o, little)
  const u32 = (o: number) => view.getUint32(start + o, little)
  const text = (o: number, n: number) => {
    let s = ''
    for (let i = 0; i < n; i++) {
      const c = view.getUint8(start + o + i)
      if (c === 0) break
      s += String.fromCharCode(c)
    }
    return s.trim()
  }
  const tags = (ifd: number) => {
    const found = new Map<number, { type: number; count: number; at: number }>()
    const count = u16(ifd)
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12
      const type = u16(e + 2)
      const n = u32(e + 4)
      found.set(u16(e), { type, count: n, at: (TYPE_SIZE[type] ?? 1) * n <= 4 ? e + 8 : u32(e + 8) })
    }
    return found
  }
  const rationals = (t: { at: number; count: number }) => Array.from({ length: t.count }, (_, i) => u32(t.at + i * 8) / (u32(t.at + i * 8 + 4) || 1))

  const main = tags(u32(4))
  const result: Exif = {}
  const exifPointer = main.get(0x8769)
  const exif = exifPointer ? tags(u32(exifPointer.at)) : undefined
  const stamp = exif?.get(0x9003) ?? exif?.get(0x9004) ?? main.get(0x0132)
  if (stamp) {
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(text(stamp.at, stamp.count))
    if (m && m[1] !== '0000') {
      result.taken = `${m[1]}-${m[2]}-${m[3]}`
      result.at = `${result.taken}T${m[4]}`
    }
  }
  const serial = exif?.get(0xa431)
  if (serial) {
    const body = text(serial.at, serial.count)
    if (body) result.serial = body
  }
  const make = main.get(0x010f)
  const model = main.get(0x0110)
  const camera = [make && text(make.at, make.count), model && text(model.at, model.count)].filter(Boolean)
  if (camera.length > 0) result.camera = camera[0] && camera[1]?.startsWith(camera[0]) ? camera[1] : camera.join(' ')
  const gpsPointer = main.get(0x8825)
  if (gpsPointer) {
    const gps = tags(u32(gpsPointer.at))
    const latRef = gps.get(1)
    const lat = gps.get(2)
    const lonRef = gps.get(3)
    const lon = gps.get(4)
    if (latRef && lat && lonRef && lon) {
      const deg = (t: typeof lat) => {
        const [d = 0, m = 0, s = 0] = rationals(t)
        return d + m / 60 + s / 3600
      }
      const la = deg(lat) * (text(latRef.at, 1) === 'S' ? -1 : 1)
      const lo = deg(lon) * (text(lonRef.at, 1) === 'W' ? -1 : 1)
      if (Number.isFinite(la) && Number.isFinite(lo) && (la !== 0 || lo !== 0)) result.gps = `${la.toFixed(5)}, ${lo.toFixed(5)}`
    }
  }
  return Object.keys(result).length > 0 ? result : undefined
}

/** The offset of Europe/Berlin (the archive's place) at a local time, as "+01:00". */
function berlinOffset(local: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(local)
  if (!m) return undefined
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number) as [number, number, number, number, number, number]
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' })
  const offsetAt = (ms: number): number => {
    const name = format.formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? ''
    const o = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name)
    return o && o[1] ? (o[1] === '-' ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3])) * 60_000 : 0
  }
  const wall = Date.UTC(y, mo - 1, d, h, mi, se)
  const offset = offsetAt(wall - offsetAt(wall))
  const minutes = Math.abs(offset) / 60_000
  return `${offset < 0 ? '-' : '+'}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** What goes into the `files` entry of an object: the time of the shot (local time of the archive's place) and the rest of what the camera wrote. */
export function exifFields(exif: Exif | undefined): { captured_at?: string; exif?: Record<string, unknown> } {
  if (!exif) return {}
  const result: { captured_at?: string; exif?: Record<string, unknown> } = {}
  const offset = exif.at ? berlinOffset(exif.at) : undefined
  if (exif.at && offset) result.captured_at = `${exif.at}${offset}`
  const group: Record<string, unknown> = {}
  const gps = exif.gps ? /^(-?[0-9.]+), (-?[0-9.]+)$/.exec(exif.gps) : null
  if (gps) group.gps = { lat: Number(gps[1]), lon: Number(gps[2]) }
  if (exif.camera) group.camera = exif.camera
  if (exif.serial) group.serial = exif.serial
  if (exif.pitch !== undefined) group.pitch = exif.pitch
  if (exif.yaw !== undefined) group.yaw = exif.yaw
  if (exif.height !== undefined) group.height = exif.height
  if (Object.keys(group).length > 0) result.exif = group
  return result
}
