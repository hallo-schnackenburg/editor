// One-time migration of a data repository to the uniform layout: every entry has a ULID as its id and lies in
// <class>/<second last character>/<last character>/<id>.yaml; the hierarchy is the field `parents` of the child.
//
//   npm run migrate-layout -- <data repository> [--write]
//
// Without `--write` nothing is changed: the run says what it would do and checks the result with the repository check.
//
// What it does:
// - an entity or a content whose id is not a ULID gets one; the references to it (every reference field, nested too) follow
// - a place's `parent` becomes `parents: [id]`
// - every topic folder below contents/ becomes an entry of the type topic (its title from the .folder.yaml, else the folder's
//   name), a topic folder inside another gets that one as its parent; every content gets `parents: [its topic]`
// - the files move to their new paths, the old ones and the .folder.yaml files are removed
// - the mapping old id → new id is written to <repository>/.tmp/id-map.json (kept for a look back, not part of the data)

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import YAML from 'yaml'
import { MODEL, entryPath, newId, validateRepo, type EntryType, type RepoFile } from '../src/index.js'

type Spec = { ref?: readonly string[]; kind?: string; parts?: Record<string, Spec> }

const ULID = new RegExp(MODEL.ids.ulid.pattern)
const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : [])

interface Found {
  path: string
  doc: YAML.Document
  type: EntryType
  oldId: string
}

/** Maps every id in the reference fields of an entry (nested too) with `map`; ids that are not in it stay. */
function mapRefs(doc: YAML.Document, type: EntryType, map: (id: string) => string): void {
  const mapNode = (node: unknown): void => {
    if (YAML.isScalar(node) && typeof node.value === 'string') node.value = map(node.value)
    else if (YAML.isSeq(node)) node.items.forEach(mapNode)
  }
  const walkSpecs = (specs: Record<string, Spec>, data: YAML.YAMLMap): void => {
    for (const [name, spec] of Object.entries(specs)) {
      const node = data.get(name, true)
      if (node === undefined) continue
      if (spec.parts) {
        if (spec.kind === 'relations' || spec.kind === 'former') {
          if (YAML.isSeq(node)) for (const item of node.items) if (YAML.isMap(item)) walkSpecs(spec.parts, item)
        } else if (YAML.isMap(node)) walkSpecs(spec.parts, node)
        continue
      }
      if (spec.ref) mapNode(node)
    }
  }
  if (YAML.isMap(doc.contents)) walkSpecs(MODEL.types[type].fields as Record<string, Spec>, doc.contents)
}

const flowSeq = (doc: YAML.Document, ids: string[]): YAML.YAMLSeq => {
  const node = doc.createNode(ids) as YAML.YAMLSeq
  node.flow = true
  return node
}

export interface Result {
  files: { path: string; text: string }[]
  removed: string[]
  idMap: Record<string, string>
  topics: number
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
    if (!/^(?:entities|contents|objects)\/.+\.yaml$/.test(file.path)) continue
    const doc = YAML.parseDocument(file.text)
    const type = YAML.isMap(doc.contents) ? String(doc.contents.get('type')) : ''
    const oldId = YAML.isMap(doc.contents) ? String(doc.contents.get('id')) : ''
    if (!(type in MODEL.types) || !oldId) continue
    found.push({ path: file.path, doc, type: type as EntryType, oldId })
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
    if (MODEL.types[f.type].class !== 'content' || f.type !== 'content') continue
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
    const doc = new YAML.Document({ id, type: 'topic', title, ...(parent ? { parents: [parent] } : {}) })
    topicFiles.push({ path: entryPath('topic', id), text: doc.toString({ lineWidth: 0, flowCollectionPadding: false }) })
  }

  const out: { path: string; text: string }[] = []
  for (const f of found) {
    const map = f.doc.contents as YAML.YAMLMap
    mapRefs(f.doc, f.type, mapId)
    map.set('id', idMap[f.oldId])
    // a place's parent is one of its parents
    if (map.has('parent')) {
      const parent = map.get('parent')
      const at = map.items.findIndex((p) => YAML.isScalar(p.key) && p.key.value === 'parent')
      map.items.splice(at, 1)
      if (typeof parent === 'string' && parent) map.items.splice(at, 0, f.doc.createPair('parents', flowSeq(f.doc, [mapId(parent)])))
    }
    // a content lies in the topic of its folder
    if (f.type === 'content') {
      const topic = topicIds.get(dirname(f.path))
      if (topic) {
        const at = map.items.findIndex((p) => YAML.isScalar(p.key) && p.key.value === 'title')
        map.items.splice(at < 0 ? map.items.length : at + 1, 0, f.doc.createPair('parents', flowSeq(f.doc, [topic])))
      }
    }
    const path = entryPath(f.type, idMap[f.oldId])
    out.push({ path, text: f.doc.toString({ lineWidth: 0, flowCollectionPadding: false }) })
    if (path !== f.path) removed.push(f.path)
  }
  return { files: [...out, ...topicFiles], removed, idMap, topics: topicFiles.length }
}

function main(argv: string[]): void {
  const root = argv.find((a) => !a.startsWith('--'))
  if (!root) {
    console.error('usage: migrate-layout <data repository> [--write]')
    process.exit(2)
  }
  const write = argv.includes('--write')
  const all: RepoFile[] = ['entities', 'contents', 'objects'].flatMap((top) => walk(join(root, top)).filter((p) => p.endsWith('.yaml')).map((p) => ({ path: relative(root, p).split('\\').join('/'), text: readFileSync(p, 'utf8') })))
  const result = migrate(all)
  const problems = validateRepo(result.files.map((f) => ({ path: f.path, text: f.text })))
  const errors = problems.flatMap((p) => p.issues.filter((i) => !i.warning).map((i) => `${p.path}${i.path}: ${i.message}`))
  console.log(`${result.files.length} files (${result.topics} topics made), ${result.removed.length} old files removed, ${Object.keys(result.idMap).length} ids, ${errors.length} problems`)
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
  for (const top of ['entities', 'contents', 'objects']) {
    const dirs = walkDirs(join(root, top)).sort((a, b) => b.length - a.length)
    for (const d of dirs) if (readdirSync(d).length === 0) rmSync(d, { recursive: true })
  }
  mkdirSync(join(root, '.tmp'), { recursive: true })
  writeFileSync(join(root, '.tmp', 'id-map.json'), JSON.stringify(result.idMap, null, 1))
  console.log(`Written. The old ids are in ${join(root, '.tmp', 'id-map.json')}.`)
}

const walkDirs = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? [join(dir, n), ...walkDirs(join(dir, n))] : [])) : [])

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
