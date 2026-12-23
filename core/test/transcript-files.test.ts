import { describe, expect, it } from 'vitest'
import { parseDocument } from 'yaml'
import { blobSha } from '../src/blob-sha.js'
import { buildBundle, buildIndex } from '../src/index-build.js'
import { validateRepo } from '../src/repo.js'
import { gitSha, joinEntry, joinRepo, splitEntry, storedSha, textPath, textsOf } from '../src/transcript-files.js'
import { readObject } from '../src/yaml/read.js'

const setValue = (yaml: string) => parseDocument(yaml).toString()
const path = 'objects/z/z/01m9zzzzzzzzzzzzzzzzzzzzzz.yaml'
const [A, B] = ['a'.repeat(64), 'b'.repeat(64)]
const file = (sha: string, transcript = '') => `  - role: page\n    path: x\n    sha256: ${sha}\n${transcript}`
const card = (files: string) => `id: 01m9zzzzzzzzzzzzzzzzzzzzzz\ntype: object:document\ntitle: Karte\nfiles:\n${files}notes: Ende\n`
const block = '    transcript:\n      text: |-\n        ## Nachricht\n        Liebe [?] Anna\n\n        Gruß\n      model: m\n'
const join = (yaml: string, files: { path: string; text: string }[]) => joinEntry(path, yaml, (p) => files.find((f) => f.path === p)?.text)

describe('an entry and the texts of its files', () => {
  it('is taken apart: the text in a file of its own, its sha in the entry', async () => {
    const whole = card(file(A, block) + file(B, '    transcript:\n      text: Zwei\n'))
    const { text, files } = await splitEntry(path, whole)
    expect(files).toEqual([
      { path: `objects/z/z/01m9zzzzzzzzzzzzzzzzzzzzzz.${'a'.repeat(12)}.txt`, text: '## Nachricht\nLiebe [?] Anna\n\nGruß\n' },
      { path: textPath(path, B), text: 'Zwei\n' },
    ])
    expect(text).toBe(card(file(A, `    transcript:\n      digest: "${blobSha(files[0].text)}"\n      model: m\n`) + file(B, `    transcript:\n      digest: "${blobSha('Zwei\n')}"\n`)))
    expect(textsOf(path, text).map((t) => t.path)).toEqual(files.map((f) => f.path))
    expect(join(text, files)).toBe(whole.replace('text: Zwei', 'text: "Zwei"'))
    expect(await storedSha(path, whole)).toBe(blobSha(text))
  })
  it('comes back with the same data and the same version, whatever is written', async () => {
    for (const said of ['Eins', ' vorn\nzwei', 'hinten \n', 'a\n\n\nb', '# kein Kommentar\n- a: b\n---\n...', '"\'\\ \t ß „x“\nzwei', 'null', '12', '## A\n    eingerückt\nweiter', 'x\n   \ny', '[...]\n[?]\u00a0z', 'a\r\nb', '|-\n%x']) {
      const whole = card(file(A, `    transcript:\n      text: ${JSON.stringify(said)}\n      model: m\n`) + file(B))
      const { text, files } = await splitEntry(path, whole)
      expect(text).not.toContain('text:')
      const back = join(text, files)
      const norm = said.replace(/\r\n/g, '\n')
      expect((readObject(back)!.files as { transcript: unknown }[])[0].transcript).toEqual({ text: norm, model: 'm' })
      expect(readObject(back)!.notes).toBe('Ende')
      if (norm === said) expect((await splitEntry(path, back)).text).toBe(text)
      // Written again by the library as the form does it: still the same version.
      if (norm === said) expect((await splitEntry(path, setValue(back))).text).toBe(setValue(text))
    }
  })
  it('works at the end of the file and in a map on one line', async () => {
    for (const whole of [`id: x\nfiles:\n${file(A, '    transcript:\n      text: |-\n        a\n        b')}`, `id: x\nfiles: [{ sha256: ${A}, transcript: { text: a b, model: m } }]\n`]) {
      const { text, files } = await splitEntry(path, whole)
      expect(files).toHaveLength(1)
      expect(readObject(join(text, files))).toEqual(readObject(whole))
    }
  })
  it('leaves everything else as it is', async () => {
    const plain = card(file(A))
    expect(await splitEntry(path, plain)).toEqual({ text: plain, files: [] })
    const other = card(file(A, block))
    expect((await splitEntry(path.replace('objects', 'contents'), other)).files).toEqual([])
    expect((await splitEntry(path, `${other}: [`)).files).toEqual([])
  })
  it('says what does not fit in a repository', async () => {
    const { text, files } = await splitEntry(path, card(file(A, block)))
    const stored = { path, text }
    expect(joinRepo([stored, ...files], blobSha)).toEqual({ files: [{ path, text: card(file(A, block)) }], strays: [], changed: [] })
    expect(joinRepo([stored, { ...files[0], text: 'anders\n' }], blobSha).changed).toEqual([files[0].path])
    expect(joinRepo([{ path, text: card(file(A)) }, ...files], blobSha).strays).toEqual([files[0].path])
    expect(joinRepo([stored], blobSha).files[0].text).toBe(text)
  })
  it('is whole in the bundle, under the version of the stored entry, and checked with the repository', async () => {
    const { text, files } = await splitEntry(path, card(file(A, block)))
    const stored = [{ path, text }, ...files]
    const [head, ...lines] = buildBundle(stored, 'c', blobSha).trim().split('\n').map((line) => JSON.parse(line))
    expect([head.commit, lines]).toEqual(['c', [{ path, sha: blobSha(text), text: card(file(A, block)) }]])
    expect(buildIndex(stored, 'c', blobSha).entries).toHaveLength(1)
    const messages = (all: { path: string; text: string }[]) => validateRepo(all, blobSha).flatMap((p) => p.issues.filter((i) => /text/.test(i.message)).map((i) => [p.path, !!i.warning]))
    expect(messages(stored)).toEqual([])
    expect(messages([{ path, text }, { ...files[0], text: 'x\n' }])).toEqual([[files[0].path, false]])
    expect(messages([{ path, text: card(file(A)) }, ...files])).toEqual([[files[0].path, true]])
    expect(validateRepo([{ path, text }], blobSha).some((p) => p.path === path && p.issues.some((i) => !i.warning))).toBe(true)
  })
  it('names a version as git does', async () => expect(await gitSha('Gruß\n')).toBe(blobSha('Gruß\n')))
})
