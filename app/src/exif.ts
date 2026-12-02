/** What the camera wrote into a JPEG: when the picture was taken, with what, and where. Nothing is made up: a missing tag is missing. */
export interface Exif {
  /** Local time of the shot, ISO without zone: 2026-01-05T13:34:25. */
  taken?: string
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
    for (let at = 2; at + 4 < view.byteLength; ) {
      const marker = view.getUint16(at)
      const size = view.getUint16(at + 2)
      if (marker === 0xffe1 && view.getUint32(at + 4) === 0x45786966) return parse(view, at + 10)
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return undefined
      at += 2 + size
    }
  } catch {
    // unreadable: no data
  }
  return undefined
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
    if (m && m[1] !== '0000') result.taken = `${m[1]}-${m[2]}-${m[3]}`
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
