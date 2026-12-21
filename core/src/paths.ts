// Where an entry lives and what its id looks like. The id of every entry is a ULID in the file (`id:`), made once and never changed. The file
// lies in <class>/<second last character of the id>/<last character>/<id>.yaml (the beginning of a ULID is the time, the end is random, so
// the folders fill evenly and none gets large). The path means nothing: the hierarchy is the field `parent` of the entries.

import { MODEL, type EntryType } from './model.generated.js'
import type { Issue } from './types.js'

/** An entry file: `<class>/<x>/<y>/<id>.yaml`, the folders being the last two characters of the id (checkPath checks that they are). */
export const ENTRY_PATH = /^(?:entities|contents|objects|folders|accounts)\/[0-9a-z]\/[0-9a-z]\/[0-7][0-9a-hjkmnp-tv-z]{25}\.yaml$/

/** Whether the editor keeps a file of this path: an entry. */
export const isStoredPath = (path: string): boolean => ENTRY_PATH.test(path)

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'ae', Ö: 'oe', Ü: 'ue' }
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

const ASSOCIATION = /(?<![\p{L}\p{N}])e\.\s?v\.?(?![\p{L}\p{N}])/giu

/** A readable id from a title or a name: lower case, umlauts written out, everything else a single hyphen. The legal form "e.V." is left out. */
export function slugify(text: string): string {
  const bare = text.replace(ASSOCIATION, ' ')
  return (/[\p{L}\p{N}]/u.test(bare) ? bare : text)
    .replace(/[äöüßÄÖÜ]/g, (c) => UMLAUTS[c])
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz'

/** The id of an entry: a ULID in lower case (10 characters of time, 16 random ones), so that it is unique and sorts by creation. */
export function newId(now: number = Date.now(), random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  let time = ''
  for (let rest = Math.floor(now), i = 0; i < 10; i++, rest = Math.floor(rest / 32)) time = CROCKFORD[rest % 32] + time
  return time + Array.from(random(new Uint8Array(16)), (b) => CROCKFORD[b % 32]).join('')
}

/** Where the file of an entry is kept: `<class>/<second last character>/<last character>/<id>.yaml`. */
export function entryPath(type: EntryType, id: string): string {
  return `${MODEL.types[type].dir}/${id.slice(-2, -1)}/${id.slice(-1)}/${id}.yaml`
}

/** Checks that an entry is where its type and id say it must be, and that the file is named by its id. */
export function checkPath(path: string, entry: { id?: unknown; type?: unknown }): Issue[] {
  const { id, type } = entry
  if (typeof id !== 'string' || typeof type !== 'string' || !(type in MODEL.types)) return []
  const issues: Issue[] = []
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.yaml$/, '')
  if (!path.endsWith('.yaml')) issues.push({ path: '/', message: 'the file must end in .yaml' })
  else if (name !== id) issues.push({ path: '/id', message: `the id must be the file name (${name})` })
  const want = entryPath(type as EntryType, id)
  if (name === id && path !== want) issues.push({ path: '/', message: `this belongs in ${want}` })
  return issues
}

// --- the object store: the same layout as the archive's ---
const HEX64 = /^[0-9a-f]{64}$/

export function assertSha256(sha256: string): void {
  if (!HEX64.test(sha256)) throw new Error('not a sha256: 64 lower-case hex digits')
}

/** The id of the account a file belongs to (lower-case ULID, as the ids of the entries). */
const ACCOUNT = /^[0-9a-hjkmnp-tv-z]{26}$/

/**
 * The folder of a file in the object store: files/<owner>/<sha> for a picture that a person put there (theirs alone: they can delete it without
 * asking whether anything else uses it), else files/<sha[0,2]>/<sha[2,2]>/<sha>, shared by everything with the same content.
 */
export function fileDir(sha256: string, owner?: string): string {
  assertSha256(sha256)
  if (owner === undefined) return `files/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}`
  if (!ACCOUNT.test(owner)) throw new Error('not an account id')
  return `files/${owner}/${sha256}`
}

export const originalPath = (sha256: string, ext: string, owner?: string) => `${fileDir(sha256, owner)}/original.${ext}`

/** A derived file sits next to the original: <name>.<first 12 hex of its own sha256>.<ext>. */
export function variantPath(originalSha256: string, name: string, variantSha256: string, ext: string, owner?: string): string {
  assertSha256(variantSha256)
  return `${fileDir(originalSha256, owner)}/${name}.${variantSha256.slice(0, 12)}.${ext}`
}

const FILE_PATH = /^files\/(?:([0-9a-f]{2})\/([0-9a-f]{2})|([0-9a-hjkmnp-tv-z]{26}))\/([0-9a-f]{64})\/([a-z0-9_.-]+)$/
const ORIGINAL_NAME = /^original\.[a-z0-9]+$/
const VARIANT_NAME = /^[a-z0-9_]+(?:-[a-z0-9_]+)*\.[0-9a-f]{12}\.[a-z0-9]+$/

/**
 * Tells whether a path is one this layout produces and whose folders belong to the hash. The Worker refuses every other path
 * before it signs an upload. Returns null if it is not one.
 */
export function parseFilePath(path: string): { sha256: string; kind: 'original' | 'variant'; owner?: string } | null {
  const match = FILE_PATH.exec(path)
  if (!match) return null
  const [, first, second, owner, sha256, name] = match
  if (!owner && (first !== sha256.slice(0, 2) || second !== sha256.slice(2, 4))) return null
  const kind = ORIGINAL_NAME.test(name) ? 'original' : VARIANT_NAME.test(name) ? 'variant' : null
  if (!kind) return null
  return owner ? { sha256, kind, owner } : { sha256, kind }
}

/** Kept for the callers that still say objectId. */
export const objectId = newId
