import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { blobSha } from '../src/blob-sha.js'
import { buildBundle, buildIndex, indexEntry } from '../src/index-build.js'
import { entryPath } from '../src/paths.js'
import { EX, examples, uid } from './fixtures.js'

const files = () => examples().map((e) => ({ path: e.path, text: e.text }))

describe('index', () => {
  it('gives the sha that git gives', () => {
    const text = 'id: a\ntype: person\nname:\n  - value: Ä\n'
    const git = execFileSync('git', ['hash-object', '--stdin'], { input: text, encoding: 'utf8' }).trim()
    expect(blobSha(text)).toBe(git)
  })

  it('has one line per stored file, in path order, the same for the same files', () => {
    const index = buildIndex(files(), 'abc', blobSha)
    expect(index.commit).toBe('abc')
    expect(index.entries.length).toBe(files().filter((f) => indexEntry(f, 'x')).length)
    expect(index.entries.map((e) => e.path)).toEqual([...index.entries.map((e) => e.path)].sort())
    expect(buildIndex([...files()].reverse(), 'abc', blobSha)).toEqual(index)
  })

  it('names the entry by name or title and keeps what the tree needs', () => {
    const erika = indexEntry({ path: entryPath('person', EX['erika-mustermann']), text: `id: ${EX['erika-mustermann']}\ntype: person\nname:\n  - value: Erika Mustermann\ntags:\n  - Stub\n  - Chor\n` }, 'x')
    expect(erika).toMatchObject({ id: EX['erika-mustermann'], type: 'person', title: 'Erika Mustermann', tags: ['Stub', 'Chor'] })
    const object = indexEntry({
      path: entryPath('object', '01kb4z8m3q7xv2n5r6t9c0d1ae'),
      text: 'id: 01kb4z8m3q7xv2n5r6t9c0d1ae\ntype: object\nkind: image\nsubtype: photo\ntitle: Fähre\ndate:\n  - value: "1952"\nparent: 01kb4z8m3q7xv2n5r6t9c0d1aa\n',
    }, 'y')
    expect(object).toMatchObject({ kind: 'image', subtype: 'photo', title: 'Fähre', date: '1952', parent: '01kb4z8m3q7xv2n5r6t9c0d1aa' })
  })

  it('lists what an entry refers to, nested too', () => {
    const object = indexEntry(
      { path: entryPath('object', '01kb4z8m3q7xv2n5r6t9c0d1ae'), text: `id: 01kb4z8m3q7xv2n5r6t9c0d1ae\ntype: object\nkind: image\ntitle: Fähre\nmade_by: [{ value: ${EX['erika-mustermann']} }]\nmade_in: [{ value: ${EX.feuerwehrhaus} }]\nabout: [${EX['erika-mustermann']}]\nparent: 01kb4z8m3q7xv2n5r6t9c0d1aa\n` },
      'y',
    )
    expect([...(object?.refs ?? [])].sort()).toEqual(['01kb4z8m3q7xv2n5r6t9c0d1aa', EX['erika-mustermann'], EX.feuerwehrhaus].sort())
    expect(indexEntry({ path: entryPath('person', uid('e')), text: `id: ${uid('e')}\ntype: person\nname:\n  - value: E\n` }, 'x')?.refs).toBeUndefined()
  })

  it('packs the texts of all entries, one line each, with the commit first', () => {
    const lines = buildBundle(files(), 'abc', blobSha).trimEnd().split('\n').map((l) => JSON.parse(l))
    expect(lines[0]).toEqual({ version: 1, commit: 'abc' })
    const entries = buildIndex(files(), 'abc', blobSha).entries
    expect(lines.slice(1).map((l) => [l.path, l.sha])).toEqual(entries.map((e) => [e.path, e.sha]))
    expect(lines.slice(1).every((l) => blobSha(l.text) === l.sha)).toBe(true)
  })

  it('leaves out what is not ours; a file that is not readable YAML stays as a line marked broken, named by its file name', () => {
    expect(indexEntry({ path: 'README.md', text: '# x' }, 'x')).toBeUndefined()
    const path = entryPath('person', uid('x'))
    expect(indexEntry({ path, text: ': : :' }, 'x')).toEqual({ path, sha: 'x', id: uid('x'), type: '', title: `${uid('x')}.yaml`, broken: true })
    expect(indexEntry({ path, text: 'id: a\nid: b\n' }, 'x')?.broken).toBe(true)
    expect(indexEntry({ path: 'entities/people/x.yaml', text: 'id: x\ntype: person\nname:\n  - value: X\n' }, 'x')).toBeUndefined()
  })

  it('has the hash of the browser that uploaded a picture without an account, and nothing else of the facts of the work', () => {
    const id = uid('u')
    const line = indexEntry({ path: entryPath('object', id), text: `id: ${id}\ntype: object:image\ntitle: Hafen\nuploaded:\n  at: 2026-12-21\n  link: "1"\n  batch: ${'a'.repeat(32)}\nimport:\n  from: images\n  url: https://example.org/a.jpg\n` }, 'sha')!
    expect(line.batch).toBe('a'.repeat(32))
    expect(JSON.stringify(line)).not.toContain('example.org')
  })

  it('has the postal code of a place', () => {
    const id = uid('schnackenburg')
    const place = indexEntry({ path: entryPath('place', id), text: `id: ${id}\ntype: place\nname:\n  - value: Schnackenburg\nkind: locality\npostal_code: "29493"\n` }, 'x')
    expect(place).toMatchObject({ postal: '29493' })
  })

  it('has the place a place lies in now, not the former ones, and the free uses and kinds to offer again', () => {
    const [a, b, c] = ['aaaa', 'bbbb', 'cccc'].map(uid)
    const text = `id: ${a}\ntype: place:building\nname:\n  - value: A\nparent:\n  - value: ${b}\n    period: 1950/1972\n  - value: ${c}\nuse:\n  - value: other\n    label: Zollhaus\n  - value: museum\n`
    const line = indexEntry({ path: entryPath('place', a), text }, 'x')
    expect(line).toMatchObject({ parent: c, use_labels: ['Zollhaus'] })
    expect(line?.refs).toEqual([b, c])
    expect(indexEntry({ path: entryPath('place', a), text: `id: ${a}\ntype: place:other\nlabel: Aussichtspunkt\nname:\n  - value: A\n` }, 'x')?.kind_labels).toEqual(['Aussichtspunkt'])
  })

  it('has the parent of every type, and what a folder holds', () => {
    const a = uid('aaaa'), b = uid('bbbb')
    const place = indexEntry({ path: entryPath('place', a), text: `id: ${a}\ntype: place\nname:\n  - value: A\nparent:\n  - value: ${b}\n` }, 'x')
    expect(place?.parent).toBe(b)
    const folder = indexEntry({ path: entryPath('folder', b), text: `id: ${b}\ntype: folder\nof: object\nname: B\n` }, 'x')
    expect(folder).toMatchObject({ type: 'folder', of: 'object', title: 'B' })
    expect(folder).not.toHaveProperty('parent')
  })
})
