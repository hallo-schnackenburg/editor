import { describe, expect, it } from 'vitest'
import { exifFields, readExif } from '../src/exif.js'

// A small JPEG head with the tags a camera writes (made here, so no real picture is needed).
type Tag = { tag: number; type: 2 | 3 | 4 | 5; data: number[]; count: number } | { tag: number; pointer: 'exif' | 'gps' }
const ascii = (tag: number, s: string): Tag => ({ tag, type: 2, data: [...new TextEncoder().encode(s), 0], count: s.length + 1 })
const short = (tag: number, n: number): Tag => ({ tag, type: 3, data: [n & 255, n >> 8], count: 1 })
const rationals = (tag: number, values: number[]): Tag => ({ tag, type: 5, count: values.length, data: values.flatMap((v) => [v, 0, 0, 0, 1, 0, 0, 0]) })
const sorted = (tags: Tag[]) => [...tags].sort((a, b) => a.tag - b.tag)

function tiff(main: Tag[], exif: Tag[], gps: Tag[]): number[] {
  const ifds = { main: sorted([...main, ...(exif.length ? [{ tag: 0x8769, pointer: 'exif' as const }] : []), ...(gps.length ? [{ tag: 0x8825, pointer: 'gps' as const }] : [])]), exif: sorted(exif), gps: sorted(gps) }
  const size = (list: Tag[]) => (list.length ? 2 + list.length * 12 + 4 : 0)
  const at = { main: 8, exif: 8 + size(ifds.main), gps: 8 + size(ifds.main) + size(ifds.exif) }
  let dataAt = at.gps + size(ifds.gps)
  const out: number[] = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]
  const data: number[] = []
  const long = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24]
  const write = (list: Tag[]) => {
    if (list.length === 0) return
    out.push(list.length & 255, list.length >> 8)
    for (const t of list) {
      if ('pointer' in t) out.push(t.tag & 255, t.tag >> 8, 4, 0, ...long(1), ...long(at[t.pointer]))
      else {
        out.push(t.tag & 255, t.tag >> 8, t.type, 0, ...long(t.count))
        if (t.data.length <= 4) out.push(...t.data, ...Array(4 - t.data.length).fill(0))
        else {
          out.push(...long(dataAt + data.length))
          data.push(...t.data)
        }
      }
    }
    out.push(0, 0, 0, 0)
  }
  write(ifds.main)
  write(ifds.exif)
  write(ifds.gps)
  return [...out, ...data]
}

const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]
const exifSegment = (body: number[]) => segment(0xe1, [...new TextEncoder().encode('Exif'), 0, 0, ...body])
const xmpSegment = (xml: string) => segment(0xe1, [...new TextEncoder().encode('http://ns.adobe.com/xap/1.0/'), 0, ...new TextEncoder().encode(xml)])
const jpeg = (...segments: number[][]) => new File([new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0, 2])], 'x.jpg', { type: 'image/jpeg' })

describe('readExif', () => {
  it('reads the time of day, the day, the camera and its serial number', async () => {
    const file = jpeg(exifSegment(tiff([ascii(0x010f, 'Canon'), ascii(0x0110, 'Canon EOS 750D')], [ascii(0x9003, '2026:11:28 17:36:50'), ascii(0xa431, '103032007716')], [])))
    expect(await readExif(file)).toEqual({ taken: '2026-11-28', at: '2026-11-28T17:36:50', serial: '103032007716', camera: 'Canon EOS 750D' })
  })

  it('reads where it was taken', async () => {
    const gps = [ascii(1, 'N'), rationals(2, [53, 2, 18]), ascii(3, 'E'), rationals(4, [11, 33, 45])]
    const found = await readExif(jpeg(exifSegment(tiff([ascii(0x010f, 'DJI'), ascii(0x0110, 'FC9313')], [ascii(0x9003, '2026:01:05 14:21:36')], gps))))
    expect(found?.gps).toBe('53.03833, 11.56250')
    expect(found?.camera).toBe('DJI FC9313')
  })

  it('reads where a drone looks and how high it flies', async () => {
    const xml = '<x:xmpmeta><rdf:Description drone-dji:GimbalYawDegree="+169.20" drone-dji:GimbalPitchDegree="-87.30" drone-dji:RelativeAltitude="+98.800"/></x:xmpmeta>'
    const found = await readExif(jpeg(exifSegment(tiff([ascii(0x010f, 'DJI')], [ascii(0x9003, '2026:01:05 14:23:05')], [])), xmpSegment(xml)))
    expect(found).toMatchObject({ at: '2026-01-05T14:23:05', pitch: -87.3, yaw: 169.2, height: 98.8 })
  })

  it('finds nothing where the camera wrote nothing, and does not make anything up', async () => {
    expect(await readExif(jpeg(xmpSegment('<x:xmpmeta><rdf:Description xmp:Rating="0"/></x:xmpmeta>')))).toBeUndefined()
    expect(await readExif(jpeg(exifSegment(tiff([ascii(0x010f, 'Canon')], [ascii(0x9003, '0000:00:00 00:00:00')], []))))).toEqual({ camera: 'Canon' })
    expect(await readExif(new File([new Uint8Array([1, 2, 3])], 'a.jpg', { type: 'image/jpeg' }))).toBeUndefined()
    expect(await readExif(new File(['x'], 'a.png', { type: 'image/png' }))).toBeUndefined()
  })
})

describe('exifFields', () => {
  it('gives nothing without data', () => {
    expect(exifFields(undefined)).toEqual({})
    expect(exifFields({})).toEqual({})
  })

  it('writes the time of the shot with the offset of Berlin on that date', () => {
    expect(exifFields({ at: '2026-01-05T13:34:25' }).captured_at).toBe('2026-01-05T13:34:25+01:00')
    expect(exifFields({ at: '2026-07-05T13:34:25' }).captured_at).toBe('2026-07-05T13:34:25+02:00')
    // around the change to summer time (2026-03-29, 02:00 -> 03:00) and back (2026-10-25, 03:00 -> 02:00)
    expect(exifFields({ at: '2026-03-29T01:59:59' }).captured_at).toBe('2026-03-29T01:59:59+01:00')
    expect(exifFields({ at: '2026-03-29T03:00:00' }).captured_at).toBe('2026-03-29T03:00:00+02:00')
    expect(exifFields({ at: '2026-10-25T01:59:59' }).captured_at).toBe('2026-10-25T01:59:59+02:00')
    expect(exifFields({ at: '2026-10-25T03:00:00' }).captured_at).toBe('2026-10-25T03:00:00+01:00')
  })

  it('groups what else the camera wrote and leaves out what is missing', () => {
    expect(exifFields({ taken: '2026-01-05', at: '2026-01-05T13:34:25', camera: 'DJI Mini 3', serial: 'X1', gps: '53.04812, 11.55123', pitch: -90, yaw: 12.5, height: 80.2 })).toEqual({
      captured_at: '2026-01-05T13:34:25+01:00',
      exif: { gps: { lat: 53.04812, lon: 11.55123 }, camera: 'DJI Mini 3', serial: 'X1', pitch: -90, yaw: 12.5, height: 80.2 },
    })
    expect(exifFields({ gps: '-12.5, -3.25' })).toEqual({ exif: { gps: { lat: -12.5, lon: -3.25 } } })
    expect(exifFields({ at: '2026-01-05T13:34:25' })).toEqual({ captured_at: '2026-01-05T13:34:25+01:00' })
  })
})
