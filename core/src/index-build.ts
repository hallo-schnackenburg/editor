// The index of a data repository: one small line per file instead of the whole file. The editor lists, searches and checks
// references on the index and loads an entry only when it is opened. CI builds it on every push to the base branch
// (core/scripts/build-index.ts, templates/validate.yml); the Worker completes it with what is newer than `commit`.

import { isWritten } from './transcript.js'
import { joinRepo } from './transcript-files.js'
import { refsOf } from './consistency.js'
import { parentOf } from './groups.js'
import { isStoredPath } from './paths.js'
import { relationNamesIn, seenAt } from './relations.js'
import { nameOf, namesIn, statementsIn, valueOf, valuesIn } from './values.js'
import { readObject } from './yaml/read.js'
import type { RepoFile } from './repo.js'

export interface IndexEntry {
  path: string
  /** The git blob sha of the file: tells whether the file is still the one the line was made from. */
  sha: string
  id: string
  /** The entry type. */
  type: string
  title: string
  /** For objects: the kind (image, document, …) and its subtype. */
  kind?: string
  subtype?: string
  /** The id of the place or folder the entry lies in. */
  parent?: string
  /** A folder: what it holds (content, object or an entity type). */
  of?: string
  date?: string
  /** What tells entries of one type apart in a list: the moment a content is published, the address of a place. */
  hint?: string
  /** A place: its postal code (the places below it take it from the nearest above that has one). */
  postal?: string
  /** An account: the name in the address of its page, unique. */
  handle?: string
  /** An account: the person it belongs to. */
  person?: string
  /** A person: words about them are in this form (Eigentümerin). */
  gender?: string
  /** An event that repeats by a rule. */
  recurring?: true
  /** The ids the entry refers to: who refers to an entry is found here, without reading the files. */
  refs?: string[]
  /** The tags of the entry. */
  tags?: string[]
  /** A picture that came in through an upload link without an account: the hash of the secret of that browser (`uploaded.batch`), so that its pictures are found without reading the files. */
  batch?: string
  /** The ids it shows up at: the counterparts of its relations, where it lives or has its seat. What an entry shows of others is found here, without reading the files. */
  relates?: string[]
  /** The other names of the entry (`other_names`): it is found by them too. */
  names?: string[]
  /** The names of its relations that are no known ones, with their kind (`function:Küster`), and the labels of names of an own kind: they are offered again when another one is written. */
  relation_names?: string[]
  name_labels?: string[]
  /** A place: the free uses it has (`use`), and what a place of another kind is (`label`). */
  use_labels?: string[]
  kind_labels?: string[]
  /** The occupations of a person. */
  occupations?: string[]
  /** The labels of the statements that have no field of their own (Konfession). */
  other_labels?: string[]
  /** The file is not readable YAML (or not a mapping): the line only tells that it exists, its title is the file name. */
  broken?: true
  /** The sha256 of the files of an object (its `files`): whether a file in the store is still in use is found here. */
  files?: string[]
  /** Something is written on the files of an object (their transcripts): the search reads the texts of these. */
  written?: true
  /** A picture that shows faces or buildings one could name, and says nothing of them yet (of buildings: whether one of its `refs` is one, only the index as a whole tells). */
  unnamed?: Unnamed[]
}

export type Unnamed = 'faces' | 'buildings'

/** What is to be recognized in a picture and not named: faces nobody is named or marked for, and buildings (named or not, for an entry does not know what it refers to). */
export function unnamedIn(data: Record<string, unknown> | undefined): Unnamed[] {
  const seen = data?.recognizable
  if (typeof seen !== 'object' || seen === null) return []
  const { faces, buildings } = seen as { faces?: unknown; buildings?: unknown }
  return [...(faces === true && valuesIn(data, 'depicted').length === 0 ? (['faces'] as const) : []), ...(buildings === true ? (['buildings'] as const) : [])]
}

export interface RepoIndex {
  /** 4 has `parent` (one id) and the folders; 3 has a list `parents`; 2 has the hashes of the files of objects (`files`); 1 has not. */
  version: 1 | 2 | 3 | 4
  /** The commit of the base branch the index was made from. */
  commit: string
  entries: IndexEntry[]
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

/** The line of one file, with the sha git has for it; undefined for a file that is not stored by the editor or, as a line marked `broken`, whose YAML is not an object. */
export function indexEntry(file: RepoFile, sha: string): IndexEntry | undefined {
  if (!isStoredPath(file.path)) return undefined
  const data = readObject(file.text)
  if (!data) {
    // A file that cannot be read stays in the index, so that it shows up (and can be repaired) instead of vanishing.
    const name = file.path.slice(file.path.lastIndexOf('/') + 1)
    return { path: file.path, sha, id: name.replace(/\.yaml$/, ''), type: '', title: name, broken: true }
  }
  const id = text(data.id) ?? file.path.slice(file.path.lastIndexOf('/') + 1).replace(/\.yaml$/, '')
  const entry: IndexEntry = { path: file.path, sha, id, type: text(data.type) ?? '', title: nameOf(data) ?? text(data.title) ?? id }
  for (const key of ['kind', 'subtype', 'date', 'parent', 'of'] as const) {
    const value = key === 'date' ? valueOf(data, 'date') : key === 'parent' ? parentOf(data) : text(data[key])
    if (value) entry[key] = value
  }
  const hint = data.type === 'content' ? text(data.published_at) : data.type === 'place' ? text(data.address) : undefined
  if (hint) entry.hint = hint
  if (data.type === 'place' && typeof data.postal_code === 'string' && data.postal_code) entry.postal = data.postal_code
  if (data.type === 'account') {
    const [handle, person] = [text(data.handle), text(data.person)]
    if (handle) entry.handle = handle
    if (person) entry.person = person
  }
  if (data.type === 'person' && text(data.gender)) entry.gender = data.gender as string
  if (data.recurring === true) entry.recurring = true
  const uploaded = data.uploaded
  if (typeof uploaded === 'object' && uploaded !== null && typeof (uploaded as { batch?: unknown }).batch === 'string') entry.batch = (uploaded as { batch: string }).batch
  const refs = refsOf(data)
  if (refs.length > 0) entry.refs = refs
  const relates = seenAt(data)
  if (relates.length > 0) entry.relates = relates
  const names = [...new Set(namesIn(data).map((n) => n.value))].filter((name) => name !== entry.title)
  if (names.length > 0) entry.names = names
  const named = relationNamesIn(data)
  if (named.length > 0) entry.relation_names = named
  const labels = namesIn(data).flatMap((n) => (n.kind === 'other' && n.label ? [n.label] : []))
  if (labels.length > 0) entry.name_labels = [...new Set(labels)]
  const uses = valuesIn(data, 'use').flatMap((v) => (v.value === 'other' && v.label ? [v.label] : []))
  if (uses.length > 0) entry.use_labels = [...new Set(uses)]
  if (data.type === 'place' && text(data.label)) entry.kind_labels = [data.label as string]
  const occupations = [...new Set(valuesIn(data, 'occupation').map((v) => v.value))]
  if (occupations.length > 0) entry.occupations = occupations
  const others = statementsIn(data).map((s) => s.label)
  if (others.length > 0) entry.other_labels = [...new Set(others)]
  if (Array.isArray(data.files)) {
    const hashes = data.files.flatMap((f: unknown) => (typeof f === 'object' && f !== null && typeof (f as { sha256?: unknown }).sha256 === 'string' ? [(f as { sha256: string }).sha256] : []))
    if (hashes.length > 0) entry.files = hashes
    if (isWritten(data)) entry.written = true
    const unnamed = unnamedIn(data)
    if (unnamed.length > 0) entry.unnamed = unnamed
  }
  if (Array.isArray(data.tags)) {
    const tags = data.tags.filter((t): t is string => typeof t === 'string')
    if (tags.length > 0) entry.tags = tags
  }
  return entry
}

/**
 * The texts of all entries in one go, for the editor's first start (it would need a request for every hundred entries otherwise):
 * one line of JSON each, `{"version":1,"commit":…}` first, then `{"path":…,"sha":…,"text":…}`. CI packs it with gzip next to the index.
 */
export function buildBundle(files: RepoFile[], commit: string, shaOf: (text: string) => string): string {
  // The version is that of the stored entry, the text is the whole one (with what is written on its files).
  const shas = new Map(files.map((file) => [file.path, shaOf(file.text)]))
  const lines = joinRepo(files).files.flatMap((file) => {
    const entry = indexEntry(file, shas.get(file.path)!)
    return entry ? [{ path: file.path, sha: entry.sha, text: file.text }] : []
  })
  lines.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return [JSON.stringify({ version: 1, commit }), ...lines.map((l) => JSON.stringify(l))].join('\n') + '\n'
}

/** The index of the files of a repository, in path order so that the same repository gives the same index. */
export function buildIndex(files: RepoFile[], commit: string, shaOf: (text: string) => string): RepoIndex {
  const entries = files.flatMap((file) => indexEntry(file, shaOf(file.text)) ?? []).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { version: 4, commit, entries }
}
