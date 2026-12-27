// Pure helpers for naming pictures: what the contents say about a picture, and a small copy of it for the model.

import { scaleDown } from './scale.js'
import { MODEL, currentValues, valuesIn } from '@editor/core'
import { folderIndex, idOf, isFolder, namesOf, parentIdOf, titleOf, typeOf, type Entry } from './logic.js'
import type { Candidate } from './agent.js'

export interface Context {
  title: string
  topic: string
  /** Its summary (or teaser), or else the beginning of its text. */
  summary: string
  text: string
}

/** The texts of a content (every role), as markdown. */
const textsOf = (e: Entry): string[] => (e.data?.text && typeof e.data.text === 'object' ? Object.values(e.data.text as Record<string, unknown>).filter((t): t is string => typeof t === 'string') : [])

/** What a content says of itself in short: its summary or teaser, or else the beginning of its text. */
export function summaryOf(e: Entry): string {
  const texts = e.data?.text && typeof e.data.text === 'object' ? (e.data.text as Record<string, unknown>) : {}
  const pick = (k: string) => (typeof texts[k] === 'string' ? (texts[k] as string).trim() : '')
  const clean = (s: string) => s.replace(/!\[[^\]]*\]\(object:[0-9a-z]+\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_>`]/g, '').replace(/\s+/g, ' ').trim()
  return clean(pick('summary') || pick('teaser') || pick('body') || textsOf(e).join(' ')).slice(0, 600)
}

/**
 * What the contents that show the picture say about it: for each, its title and topic, the nearest heading above and the lines around
 * the place where the picture is shown (its own caption is part of that line). At most five contents.
 */
/** The name of the folder a content is in, or none. */
export const topicNameOf = (content: Entry, all: readonly Entry[]): string => {
  const folder = all.find((e) => isFolder(e) && idOf(e) === parentIdOf(content))
  return folder ? titleOf(folder) : ''
}

export function imageContexts(id: string, contents: Entry[], all: readonly Entry[] = contents): Context[] {
  const mark = `(object:${id})`
  const found: Context[] = []
  for (const e of contents) {
    if (typeOf(e) !== 'content') continue
    const topic = topicNameOf(e, all)
    let shown = false
    for (const body of textsOf(e)) {
      const lines = body.split('\n')
      const at = lines.findIndex((l) => l.includes(mark))
      if (at < 0) continue
      const heading = [...lines.slice(0, at)].reverse().find((l) => l.startsWith('#'))
      const around = lines.slice(Math.max(0, at - 3), at + 4).filter((l) => l.trim()).join('\n')
      const text = [heading, around].filter(Boolean).join('\n').replace(/\(object:[0-9a-z]+\)/g, '(Bild)').slice(0, 1200)
      found.push({ title: titleOf(e), topic, summary: summaryOf(e), text })
      shown = true
      break
    }
    // The picture is listed with the content but not shown in its text: the title and the topic are still something.
    if (!shown) found.push({ title: titleOf(e), topic, summary: summaryOf(e), text: '' })
  }
  return found.slice(0, 5)
}

/** The tags that exist: what the helper may use before it makes a new one. */
export function knownTags(entries: Entry[]): string[] {
  const count = new Map<string, number>()
  for (const e of entries) for (const t of Array.isArray(e.data?.tags) ? e.data.tags : []) if (typeof t === 'string') count.set(t, (count.get(t) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de')).map(([t]) => t).slice(0, 400)
}

/** Whether the helper can look at an object: a picture, or a document whose first page is one (a scan). */
const isPicture = (e: Entry): boolean => {
  if (typeOf(e) !== 'object') return false
  if (e.data?.kind === 'image') return true
  const files = e.data?.files
  return e.data?.kind === 'document' && (e.unloaded || (Array.isArray(files) && String((files[0] as { mime?: unknown } | undefined)?.mime ?? '').startsWith('image/')))
}

/** The pictures (also scanned documents) of a folder, and of the folders below it. */
export function imagesBelow(entries: Entry[], group: Entry, members: Map<string, Entry[]>): Entry[] {
  const seen = new Set<string>()
  const out: Entry[] = []
  const walk = (g: Entry) => {
    if (seen.has(idOf(g))) return
    seen.add(idOf(g))
    for (const m of members.get(idOf(g)) ?? []) {
      if (isFolder(m)) walk(m)
      else if (isPicture(m)) out.push(m)
    }
  }
  void entries
  walk(group)
  return out
}

/** The contents of a folder and of the folders below it. */
export const contentPathsIn = (entries: Entry[], folder: string): string[] => {
  const inside = new Set([folder])
  for (let grew = true; grew; ) {
    grew = false
    for (const e of entries) if (!inside.has(idOf(e)) && isFolder(e) && inside.has(parentIdOf(e) ?? '')) (inside.add(idOf(e)), (grew = true))
  }
  return entries.filter((e) => typeOf(e) === 'content' && inside.has(parentIdOf(e) ?? '')).map((e) => e.path)
}

/** The pictures the helper works on: the picture itself, or the pictures of the folder and of the folders below it. */
export function imagePathsOf(entry: Entry, entries: Entry[]): string[] {
  if (typeOf(entry) === 'content') return [entry.path]
  if (isFolder(entry)) return entry.data?.of === 'object' ? imagesBelow(entries, entry, folderIndex(entries, 'object').members).map((e) => e.path) : []
  return isPicture(entry) ? [entry.path] : []
}

/** The kinds of places a picture can show as one thing (a street or a town is where it is, not what it shows). */
const SHOWN_PLACES = ['building', 'crossing']

/** What a picture could show: the buildings, bridges and ferries, and the things. */
export const showable = (entries: readonly Entry[]): Entry[] => entries.filter((e) => typeOf(e) === 'thing' || (typeOf(e) === 'place' && SHOWN_PLACES.includes(String(e.data?.kind))))

type Spot = { lat: number; lon: number }
const isSpot = (x: unknown): x is Spot => typeof x === 'object' && x !== null && typeof (x as Spot).lat === 'number' && typeof (x as Spot).lon === 'number'

/** The distance of two spots in metres (exact enough within a town). */
export function metresBetween(a: Spot, b: Spot): number {
  const rad = Math.PI / 180
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad)
  const y = (b.lat - a.lat) * rad
  return Math.round(Math.hypot(x, y) * 6_371_000)
}

/** Where the picture was taken, as its file tells. */
export const spotOf = (picture: Entry): Spot | undefined => {
  const files = Array.isArray(picture.data?.files) ? (picture.data.files as { exif?: { gps?: unknown } }[]) : []
  return files.map((f) => f?.exif?.gps).find(isSpot)
}

/** What the helper is told of the entries a picture could show (`showable`, loaded), with their distance when the picture says where it was taken. */
export function candidatesOf(targets: readonly Entry[], all: readonly Entry[], spot?: Spot): Candidate[] {
  const byId = new Map(all.map((e) => [idOf(e), e]))
  return targets.map((e) => {
    const text = (field: string) => (typeof e.data?.[field] === 'string' ? (e.data[field] as string).trim() : '')
    const where = [...currentValues(e.data, 'parent'), ...currentValues(e.data, 'place')].flatMap((v) => byId.get(v.value) ?? [])
    const names = namesOf(e).filter((n) => n !== titleOf(e))
    const kinds = (MODEL.types.place.fields.kind as unknown as { options: Record<string, string> }).options
    return {
      id: idOf(e),
      name: titleOf(e),
      ...(names.length > 0 ? { names } : {}),
      kind: typeOf(e) === 'place' ? (kinds[String(e.data?.kind)] ?? '') : MODEL.types.thing.label,
      place: text('address') || where.map(titleOf).join(', ') || undefined,
      description: text('description').slice(0, 300) || undefined,
      context: text('ai_context').slice(0, 600) || undefined,
      metres: spot && isSpot(e.data?.location) ? metresBetween(spot, e.data.location) : undefined,
    }
  })
}

/**
 * The pictures to compare with: ones that a person has looked at (`good`) and that show one of the candidates. Each candidate gets one before
 * any gets a second; a picture that shows only this one comes first. At most `max`.
 */
export function referencesOf(candidates: readonly Entry[], pictures: readonly Entry[], good: (picture: Entry) => boolean, max = 6): { id: string; picture: Entry }[] {
  const ids = new Set(candidates.map(idOf))
  const shownIn = (e: Entry) => valuesIn(e.data, 'about').map((v) => v.value).filter((id) => ids.has(id))
  const usable = pictures.filter((e) => typeOf(e) === 'object' && e.data?.kind === 'image' && shownIn(e).length > 0 && good(e))
  const each = [...ids].map((id) => usable.filter((e) => shownIn(e).includes(id)).sort((a, b) => shownIn(a).length - shownIn(b).length).map((picture) => ({ id, picture })))
  const out: { id: string; picture: Entry }[] = []
  for (let round = 0; out.length < max && each.some((list) => list.length > round); round++) for (const list of each) if (list[round] && out.length < max) out.push(list[round])
  return out
}

/** A picture to draw, by its address or by way of the Worker (`load`). */
export async function bitmapOf(url: string, load?: (url: string) => Promise<Blob | undefined>): Promise<ImageBitmap | undefined> {
  let blob: Blob | undefined
  if (load) blob = await load(url)
  else {
    const response = await fetch(url)
    if (response.ok) blob = await response.blob()
  }
  if (!blob) return undefined
  return createImageBitmap(blob)
}

/** A small copy of a picture for the model (at most `max` pixels on the long side, JPEG); the browser does the shrinking. */
export async function shrink(url: string, max = 1024, load?: (url: string) => Promise<Blob | undefined>, room = 300_000): Promise<{ mime: string; data: string } | undefined> {
  const bitmap = await bitmapOf(url, load)
  // The server takes about 330 KB of base64: a picture full of fine print is made smaller until it fits.
  const data = bitmap && (await asJpeg(bitmap, [[max, 0.8], [max, 0.6], [Math.round(max * 0.75), 0.6], [Math.round(max * 0.5), 0.6]], room))
  return data ? { mime: 'image/jpeg', data } : undefined
}

/** The picture as a JPEG in base64: the first of `sizes` (the long side, the quality) that fits into `room`, turned clockwise by `turn` degrees. */
export async function asJpeg(bitmap: ImageBitmap, sizes: readonly (readonly [number, number])[], room: number, turn = 0): Promise<string | undefined> {
  for (const [side, quality] of sizes) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const element = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height })
    const canvas = scaleDown(bitmap, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)), element) as HTMLCanvasElement
    const small = await new Promise<Blob | null>((resolve) => turned(canvas, turn).toBlob(resolve, 'image/jpeg', quality))
    if (!small || small.size * (4 / 3) > room) continue
    const bytes = new Uint8Array(await small.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(binary)
  }
  return undefined
}

function turned(canvas: HTMLCanvasElement, turn: number): HTMLCanvasElement {
  if (turn === 0) return canvas
  const lying = turn % 180 !== 0
  const out = Object.assign(document.createElement('canvas'), { width: lying ? canvas.height : canvas.width, height: lying ? canvas.width : canvas.height })
  const context = out.getContext('2d')!
  context.translate(out.width / 2, out.height / 2)
  context.rotate((turn * Math.PI) / 180)
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2)
  return out
}

/** The fields a proposal may change, with their labels in the form. */
export const LABEL_FIELDS = ['type', 'title', 'date', 'caption', 'description', 'alt', 'teaser', 'summary', 'faces', 'writing', 'about', 'tags'] as const
/** What is only yes or no, and only of pictures: seen by the assistant, corrected by people (`false`: somebody looked). */
export const PICTURE_FLAGS = ['faces', 'writing'] as const
export type LabelField = (typeof LABEL_FIELDS)[number]
export const labelOfField = (field: LabelField): string => {
  if (field === 'title') return 'Titel'
  if (field === 'teaser') return 'Teaser'
  if (field === 'summary') return 'Zusammenfassung'
  return (MODEL.types.object.fields as Record<string, { label: string }>)[field]?.label ?? field
}

/** The text of one role of a content ("teaser", "summary", "body"), trimmed; empty when it has none. */
export function roleText(e: Entry, role: string): string {
  const texts = e.data?.text && typeof e.data.text === 'object' ? (e.data.text as Record<string, unknown>) : {}
  return typeof texts[role] === 'string' ? (texts[role] as string).trim() : ''
}

/** What the model reads of a text: the beginning, and when it is long, the end as well (at most `max` characters). */
export function textForModel(e: Entry, max = 6000): string {
  const body = roleText(e, 'body') || textsOf(e).join('\n\n')
  if (body.length <= max) return body
  const head = Math.round(max * 0.7)
  return `${body.slice(0, head)}\n[…]\n${body.slice(body.length - (max - head))}`
}
