// One-time migration of a data repository to the current layout: every entry has a ULID as its id and lies in
// <class>/<second last character>/<last character>/<id>.yaml; the hierarchy is the field `parent` (one id) of the child, and what was
// a topic or a group of objects is a folder (type `folder`, in folders/).
//
//   npm run migrate-layout -- <data repository> [--write]
//
// Without `--write` nothing is changed: the run says what it would do and checks the result with the repository check. It takes the
// first layout (slugs as ids, topic folders below contents/) as well as the one with ULIDs, the types topic and group and `parents` lists.
//
// What it does:
// - an entity or a content whose id is not a ULID gets one; the references to it (every reference field, nested too) follow
// - `parents: [a, b]` becomes `parent: a` (the others are dropped and counted)
// - every topic folder below contents/ (and every entry of the type topic) becomes a folder that holds contents; every content gets
//   `parent: <its folder>`
// - every object of the kind group becomes a folder that holds objects (name, subtype, description; its date, origin and the like are dropped)
// - the files move to their new paths, the old ones and the .folder.yaml files are removed
// - the mapping old id → new id is written to <repository>/.tmp/id-map.json (kept for a look back, not part of the data)

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import YAML from 'yaml'
import { MODEL, entryPath, isStoredPath, newId, validateRepo, type EntryType, type RepoFile } from '../src/index.js'

type Spec = { ref?: readonly string[]; kind?: string; parts?: Record<string, Spec> }

const ULID = new RegExp(MODEL.ids.ulid.pattern)
const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : [])

interface Found {
  path: string
  doc: YAML.Document
  type: EntryType | 'topic'
  oldId: string
}

/** Maps every id in the reference fields of an entry (nested too) with `map`; ids that are not in it stay. */
function mapRefs(doc: YAML.Document, type: EntryType | 'topic', map: (id: string) => string): void {
  const mapNode = (node: unknown): void => {
    if (YAML.isScalar(node) && typeof node.value === 'string') node.value = map(node.value)
    else if (YAML.isSeq(node)) node.items.forEach(mapNode)
    else if (YAML.isMap(node)) mapNode(node.get('value', true))
  }
  const walkSpecs = (specs: Record<string, Spec>, data: YAML.YAMLMap): void => {
    for (const [name, spec] of Object.entries(specs)) {
      const node = data.get(name, true)
      if (node === undefined) continue
      if (spec.parts) {
        if (spec.kind === 'relations') {
          if (YAML.isSeq(node)) for (const item of node.items) if (YAML.isMap(item)) walkSpecs(spec.parts, item)
        } else if (YAML.isMap(node)) walkSpecs(spec.parts, node)
        continue
      }
      if (spec.ref) mapNode(node)
    }
  }
  if (type !== 'topic' && YAML.isMap(doc.contents)) walkSpecs(MODEL.types[type].fields as Record<string, Spec>, doc.contents)
}

export interface Result {
  files: { path: string; text: string }[]
  removed: string[]
  idMap: Record<string, string>
  folders: number
  /** Entries that were in more than one topic or group: the first stays. */
  dropped: number
}

/** The migration of the files of a repository: what is written, what is removed. Nothing touches the disk. */
export function migrate(files: RepoFile[], makeId: () => string = () => newId()): Result {
  const found: Found[] = []
  const folderTitles = new Map<string, string>()
  const removed: string[] = []
  for (const file of files) {
    if (/^contents\/(?:.+\/)?\.folder\.yaml$/.test(file.path)) {
      const title = (YAML.parse(file.text) as { title?: unknown } | null)?.title
      folderTitles.set(dirname(file.path), typeof title === 'string' ? title : '')
      removed.push(file.path)
      continue
    }
    if (!/^(?:entities|contents|objects|folders)\/.+\.yaml$/.test(file.path)) continue
    const doc = YAML.parseDocument(file.text)
    const type = YAML.isMap(doc.contents) ? String(doc.contents.get('type')) : ''
    const oldId = YAML.isMap(doc.contents) ? String(doc.contents.get('id')) : ''
    if (!(type in MODEL.types || type === 'topic') || !oldId) continue
    found.push({ path: file.path, doc, type: type as EntryType | 'topic', oldId })
  }

  // new ids
  const idMap: Record<string, string> = {}
  const used = new Set(found.filter((f) => ULID.test(f.oldId)).map((f) => f.oldId))
  for (const f of found) {
    if (ULID.test(f.oldId)) {
      idMap[f.oldId] = f.oldId
      continue
    }
    let id = makeId()
    while (used.has(id)) id = makeId()
    used.add(id)
    idMap[f.oldId] = id
  }
  const mapId = (id: string): string => idMap[id] ?? id

  // topics: every folder below contents/ that holds a content (and every folder above it) or has a .folder.yaml
  const folders = new Set<string>()
  for (const f of found) {
    if (f.type !== 'content' || isStoredPath(f.path)) continue
    for (let dir = dirname(f.path); dir.includes('/'); dir = dirname(dir)) folders.add(dir)
  }
  for (const dir of folderTitles.keys()) for (let d = dir; d.includes('/'); d = dirname(d)) folders.add(d)
  const topicIds = new Map<string, string>()
  const topicFiles: { path: string; text: string }[] = []
  for (const dir of [...folders].sort()) {
    let id = makeId()
    while (used.has(id)) id = makeId()
    used.add(id)
    topicIds.set(dir, id)
  }
  for (const dir of [...folders].sort()) {
    const parent = topicIds.get(dirname(dir))
    const title = folderTitles.get(dir) || dir.slice(dir.lastIndexOf('/') + 1)
    const id = topicIds.get(dir)!
    const doc = new YAML.Document({ id, type: 'folder', of: 'content', name: title, ...(parent ? { parent } : {}) })
    topicFiles.push({ path: entryPath('folder', id), text: doc.toString({ lineWidth: 0, flowCollectionPadding: false }) })
  }

  const out: { path: string; text: string }[] = []
  let dropped = 0
  let groups = 0
  /** The first of a `parents` list, mapped; the rest is counted. */
  const firstOf = (node: unknown): string | undefined => {
    const ids = YAML.isSeq(node) ? node.items.map((i) => (YAML.isScalar(i) ? i.value : i)).filter((v): v is string => typeof v === 'string') : typeof node === 'string' ? [node] : []
    dropped += Math.max(0, ids.length - 1)
    return ids[0] === undefined ? undefined : mapId(ids[0])
  }
  for (const f of found) {
    const map = f.doc.contents as YAML.YAMLMap
    const id = idMap[f.oldId]
    const parents = map.get('parents', true)
    const at = map.items.findIndex((p) => YAML.isScalar(p.key) && p.key.value === 'parents')
    const parent = firstOf(parents)
    if (f.type === 'topic' || (f.type === 'object' && map.get('kind') === 'group')) {
      const topic = f.type === 'topic'
      const get = (key: string): unknown => map.get(key)
      const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
      const data: Record<string, unknown> = { id, type: 'folder', of: topic ? 'content' : 'object', name: text(get(topic ? 'title' : 'title')) ?? text(get('name')) ?? id }
      if (!topic && text(get('subtype'))) data.subtype = get('subtype')
      if (parent) data.parent = parent
      if (!topic && text(get('description'))) data.description = get('description')
      groups++
      out.push({ path: entryPath('folder', id), text: new YAML.Document(data).toString({ lineWidth: 0, flowCollectionPadding: false }) })
      if (entryPath('folder', id) !== f.path) removed.push(f.path)
      continue
    }
    mapRefs(f.doc, f.type, mapId)
    map.set('id', id)
    if (at >= 0) {
      map.items.splice(at, 1)
      if (parent) map.items.splice(at, 0, f.doc.createPair('parent', parent))
    }
    // a content lies in the topic of its folder
    if (f.type === 'content' && !map.has('parent') && !isStoredPath(f.path)) {
      const topic = topicIds.get(dirname(f.path))
      if (topic) {
        const pos = map.items.findIndex((p) => YAML.isScalar(p.key) && p.key.value === 'title')
        map.items.splice(pos < 0 ? map.items.length : pos + 1, 0, f.doc.createPair('parent', topic))
      }
    }
    const path = entryPath(f.type, id)
    out.push({ path, text: f.doc.toString({ lineWidth: 0, flowCollectionPadding: false }) })
    if (path !== f.path) removed.push(f.path)
  }
  return { files: [...out, ...topicFiles], removed, idMap, folders: topicFiles.length + groups, dropped }
}

function main(argv: string[]): void {
  const root = argv.find((a) => !a.startsWith('--'))
  if (!root) {
    console.error('usage: migrate-layout <data repository> [--write]')
    process.exit(2)
  }
  const write = argv.includes('--write')
  const all: RepoFile[] = ['entities', 'contents', 'objects', 'folders'].flatMap((top) => walk(join(root, top)).filter((p) => p.endsWith('.yaml')).map((p) => ({ path: relative(root, p).split('\\').join('/'), text: readFileSync(p, 'utf8') })))
  const result = migrate(all)
  const problems = validateRepo(result.files.map((f) => ({ path: f.path, text: f.text })))
  const errors = problems.flatMap((p) => p.issues.filter((i) => !i.warning).map((i) => `${p.path}${i.path}: ${i.message}`))
  console.log(`${result.files.length} files (${result.folders} folders, ${result.dropped} second parents dropped), ${result.removed.length} old files removed, ${Object.keys(result.idMap).length} ids, ${errors.length} problems`)
  for (const line of errors.slice(0, 30)) console.log(`  ${line}`)
  if (!write) {
    console.log('Nothing written (without --write).')
    return
  }
  if (errors.length > 0) {
    console.error('Not written: the result has problems.')
    process.exit(1)
  }
  for (const path of result.removed) if (existsSync(join(root, path))) unlinkSync(join(root, path))
  for (const f of result.files) {
    mkdirSync(dirname(join(root, f.path)), { recursive: true })
    writeFileSync(join(root, f.path), f.text)
  }
  // folders left empty
  for (const top of ['entities', 'contents', 'objects', 'folders']) {
    const dirs = walkDirs(join(root, top)).sort((a, b) => b.length - a.length)
    for (const d of dirs) if (readdirSync(d).length === 0) rmSync(d, { recursive: true })
  }
  mkdirSync(join(root, '.tmp'), { recursive: true })
  writeFileSync(join(root, '.tmp', 'id-map.json'), JSON.stringify(result.idMap, null, 1))
  console.log(`Written. The old ids are in ${join(root, '.tmp', 'id-map.json')}.`)
}

const walkDirs = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? [join(dir, n), ...walkDirs(join(dir, n))] : [])) : [])

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
