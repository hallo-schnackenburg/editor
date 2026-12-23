// What is written on a file is kept in the repository as a text file of its own, next to the entry: a letter would be longer than everything
// else the entry says, and its changes are read line by line. The entry has the sha of that text instead (`digest`), so that it changes with
// the text: whoever knows the version of the entry knows the version of all that belongs to it. Everybody who works with entries (the
// editor, the checks) sees them whole, with `text`; only what reads and writes the repository takes them apart and puts them together.

import { isMap, isScalar, isSeq, parseDocument, type Pair, type Scalar } from 'yaml'
import { ENTRY_PATH } from './paths.js'

/** The text of a file of an object: `objects/…/<id>.<first 12 of the sha256 of the file>.txt`. */
export const TEXT_PATH = /^objects\/[0-9a-z]\/[0-9a-z]\/[0-7][0-9a-hjkmnp-tv-z]{25}\.[0-9a-f]{12}\.txt$/

export const textPath = (entry: string, sha256: string): string => entry.replace(/\.yaml$/, `.${sha256.slice(0, 12)}.txt`)

/** The entry a text belongs to. */
export const entryOfText = (path: string): string => path.replace(/\.[0-9a-f]{12}\.txt$/, '.yaml')

/** The sha git gives a file. */
export async function gitSha(text: string): Promise<string> {
  const body = new TextEncoder().encode(text)
  const head = new TextEncoder().encode(`blob ${body.length}\0`)
  const all = new Uint8Array(head.length + body.length)
  all.set(head)
  all.set(body, head.length)
  const digest = await crypto.subtle.digest('SHA-1', all)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

interface Found {
  sha256: string
  value: string
  /** Where `key: value` stands in the YAML. */
  from: number
  to: number
}

/** The places of `text` or `digest` in the transcripts of an entry. */
function find(yaml: string, key: 'text' | 'digest'): Found[] {
  if (!yaml.includes('transcript:')) return []
  const doc = parseDocument(yaml)
  const files = doc.errors.length === 0 && isMap(doc.contents) ? doc.get('files') : undefined
  if (!isSeq(files)) return []
  return files.items.flatMap((file) => {
    const sha256 = isMap(file) ? file.get('sha256') : undefined
    const transcript = isMap(file) ? file.get('transcript') : undefined
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256) || !isMap(transcript)) return []
    const pair = transcript.items.find((item) => isScalar(item.key) && item.key.value === key) as Pair<Scalar, Scalar> | undefined
    if (!pair || !isScalar(pair.value) || typeof pair.value.value !== 'string' || !pair.key.range || !pair.value.range) return []
    return [{ sha256, value: pair.value.value, from: pair.key.range[0], to: pair.value.range[1] }]
  })
}

function put(yaml: string, places: Found[], by: (place: Found, indent: number) => string): string {
  let [out, last] = ['', 0]
  for (const place of places) {
    const was = yaml.slice(place.from, place.to)
    const line = by(place, place.from - (yaml.lastIndexOf('\n', place.from - 1) + 1))
    out += yaml.slice(last, place.from) + line + (was.endsWith('\n') ? '\n' : '')
    last = place.to
  }
  return out + yaml.slice(last)
}

/** A text as YAML: line by line if that says it exactly, else quoted. */
function scalar(text: string, indent: number): string {
  if (!/\n/.test(text) || /^\s|\s$|[^\S\n ]|[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\ufeff]/.test(text)) return JSON.stringify(text)
  const pad = ' '.repeat(indent + 2)
  return `|-\n${text.split('\n').map((line) => (line ? pad + line : '')).join('\n')}`
}

export interface Split {
  /** The entry as it is stored. */
  text: string
  files: { path: string; text: string }[]
}

/** An entry as it is stored: its YAML, and the texts in files of their own. */
export async function splitEntry(path: string, yaml: string): Promise<Split> {
  const seen = new Set<string>()
  const places = !ENTRY_PATH.test(path) || !path.startsWith('objects/') ? [] : find(yaml, 'text').filter(({ sha256 }) => !seen.has(textPath(path, sha256)) && seen.add(textPath(path, sha256)))
  if (places.length === 0) return { text: yaml, files: [] }
  const files = places.map(({ sha256, value }) => ({ path: textPath(path, sha256), text: `${value}\n` }))
  const digests = await Promise.all(files.map((file) => gitSha(file.text)))
  return { text: put(yaml, places, (place) => `digest: "${digests[places.indexOf(place)]}"`), files }
}

/** The texts that belong to an entry as it is stored. */
export const textsOf = (path: string, yaml: string): { path: string; digest: string }[] =>
  path.startsWith('objects/') && yaml.includes('digest:') ? find(yaml, 'digest').map(({ sha256, value }) => ({ path: textPath(path, sha256), digest: value })) : []

/** An entry as it is worked with: its texts are in it. A text that is not there leaves its `digest`, which no check lets through. */
export function joinEntry(path: string, yaml: string, read: (path: string) => string | undefined): string {
  const places = path.startsWith('objects/') && yaml.includes('digest:') ? find(yaml, 'digest').filter(({ sha256 }) => read(textPath(path, sha256)) !== undefined) : []
  return places.length === 0 ? yaml : put(yaml, places, ({ sha256 }, indent) => `text: ${scalar(read(textPath(path, sha256))!.replace(/\r\n/g, '\n').replace(/\n$/, ''), indent)}`)
}

/** The version (sha of its file) an entry has when it is stored. */
export const storedSha = async (path: string, yaml: string): Promise<string> => gitSha((await splitEntry(path, yaml)).text)

/** The entries of a whole repository with their texts in them; what is not an entry or a text of one stays as it is. `strays`: texts nothing belongs to, `changed`: texts that are not what their entry says. */
export function joinRepo<T extends { path: string; text: string }>(files: readonly T[], shaOf?: (text: string) => string): { files: T[]; strays: string[]; changed: string[] } {
  const texts = new Map(files.filter((file) => TEXT_PATH.test(file.path)).map((file) => [file.path, file.text]))
  const used = new Set<string>()
  const changed: string[] = []
  const joined = files.flatMap((file) => {
    if (texts.has(file.path)) return []
    for (const { path, digest } of textsOf(file.path, file.text)) {
      used.add(path)
      const text = texts.get(path)
      if (text !== undefined && shaOf && shaOf(text) !== digest) changed.push(path)
    }
    return [{ ...file, text: joinEntry(file.path, file.text, (path) => texts.get(path)) }]
  })
  return { files: joined, strays: [...texts.keys()].filter((path) => !used.has(path)), changed }
}
