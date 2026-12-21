import { describe, expect, it } from 'vitest'
import { ENTRY_PATH, checkPath, entryPath, fileDir, newId, slugify, variantPath } from '../src/paths.js'
import { MODEL } from '../src/model.generated.js'
import { examples } from './fixtures.js'

describe('slugify', () => {
  it('writes umlauts out and makes hyphens of the rest', () => {
    expect(slugify('Müller & Söhne: Große Brücke!')).toBe('mueller-soehne-grosse-bruecke')
    expect(slugify('  Café  Zur Fähre ')).toBe('cafe-zur-faehre')
    expect(slugify('Hallo Schnackenburg e.V.')).toBe('hallo-schnackenburg')
    expect(slugify('Verein e. V. Elbe')).toBe('verein-elbe')
    expect(slugify('Eva Vogel')).toBe('eva-vogel')
    expect(slugify('---')).toBe('')
  })
})

describe('newId', () => {
  it('is a ULID in lower case: ten characters of time, sixteen random ones', () => {
    expect(newId(0, (b) => b.fill(0))).toBe('0'.repeat(26))
    expect(newId(1_764_000_000_000, (b) => b.fill(31)).slice(10)).toBe('z'.repeat(16))
  })
  it('sorts by the time it was made and fits the id rule', () => {
    const rule = new RegExp(MODEL.ids.ulid.pattern)
    const a = newId(1_000_000_000_000), b = newId(1_000_000_000_001)
    expect(rule.test(a)).toBe(true)
    expect(a.slice(0, 10) < b.slice(0, 10)).toBe(true)
  })
})

describe('entryPath', () => {
  it('is <class>/<second last character>/<last character>/<id>.yaml for every type', () => {
    expect(entryPath('person', '01kb4z8m3q7xv2n5r6t9c0ep3k')).toBe('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml')
    expect(entryPath('place', '01kb4z8m3q7xv2n5r6t9c0pq6a')).toBe('entities/6/a/01kb4z8m3q7xv2n5r6t9c0pq6a.yaml')
    expect(entryPath('object', '01kb4z8m3q7xv2n5r6t9c0d1ae')).toBe('objects/a/e/01kb4z8m3q7xv2n5r6t9c0d1ae.yaml')
    expect(entryPath('content', '01kb4z8m3q7xv2n5r6t9c0ct8c')).toBe('contents/8/c/01kb4z8m3q7xv2n5r6t9c0ct8c.yaml')
    expect(entryPath('folder', '01kb4z8m3q7xv2n5r6t9c0tp9a')).toBe('folders/9/a/01kb4z8m3q7xv2n5r6t9c0tp9a.yaml')
  })
})

describe('ENTRY_PATH', () => {
  it('takes only the layout, with the folders from the id', () => {
    expect(ENTRY_PATH.test('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml')).toBe(true)
    expect(ENTRY_PATH.test('entities/people/erika-mustermann.yaml')).toBe(false)
    expect(ENTRY_PATH.test('contents/traditionen/.folder.yaml')).toBe(false)
    expect(ENTRY_PATH.test('objects/ae/01kb4z8m3q7xv2n5r6t9c0d1ae.yaml')).toBe(false)
  })
})

describe('checkPath', () => {
  it('accepts every example where it lies', () => {
    for (const e of examples()) expect(checkPath(e.path, e.data), e.path).toEqual([])
  })
  it('wants the folders the id gives and the id as the file name', () => {
    const entry = { id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person' }
    expect(checkPath('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', entry)).toEqual([])
    expect(checkPath('entities/x/y/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', entry)[0].message).toMatch(/belongs in entities\/3\/k\//)
    expect(checkPath('contents/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', entry)[0].message).toMatch(/belongs in entities\/3\/k\//)
    expect(checkPath('entities/3/k/erika.yaml', entry)[0].message).toMatch(/the id must be the file name/)
    expect(checkPath('entities/3/k/x.yml', entry)[0].message).toMatch(/\.yaml/)
  })
})

describe('the object store', () => {
  const sha = 'ab'.repeat(32)
  it('lays files out as the archive does', () => {
    expect(fileDir(sha)).toBe(`files/ab/ab/${sha}`)
    expect(variantPath(sha, 'preview-400', 'cd'.repeat(32), 'jpg')).toBe(`files/ab/ab/${sha}/preview-400.cdcdcdcdcdcd.jpg`)
    expect(() => fileDir('xyz')).toThrow(/sha256/)
  })
  it('puts the files of a person into their own folder', () => {
    const owner = '01m9' + 'a'.repeat(22)
    expect(fileDir(sha, owner)).toBe(`files/${owner}/${sha}`)
    expect(variantPath(sha, 'preview-400', 'cd'.repeat(32), 'jpg', owner)).toBe(`files/${owner}/${sha}/preview-400.cdcdcdcdcdcd.jpg`)
    expect(() => fileDir(sha, '../x')).toThrow(/account/)
    expect(() => fileDir(sha, '01M9' + 'A'.repeat(22))).toThrow(/account/)
  })
})

describe('parseFilePath', () => {
  const sha = '9f2c' + '0'.repeat(60)
  it('knows the paths of the store and refuses all others', async () => {
    const { parseFilePath } = await import('../src/paths.js')
    expect(parseFilePath(`files/9f/2c/${sha}/original.tif`)).toEqual({ sha256: sha, kind: 'original' })
    expect(parseFilePath(`files/9f/2c/${sha}/preview-400.abcdef012345.jpg`)).toEqual({ sha256: sha, kind: 'variant' })
    expect(parseFilePath(`files/aa/2c/${sha}/original.tif`)).toBeNull()
    expect(parseFilePath('files/../secret')).toBeNull()
    expect(parseFilePath(`files/9f/2c/${sha}/other.txt`)).toBeNull()
    const owner = '01m9' + 'a'.repeat(22)
    expect(parseFilePath(`files/${owner}/${sha}/original.jpg`)).toEqual({ sha256: sha, kind: 'original', owner })
    expect(parseFilePath(`files/${owner}/${sha}/preview-400.abcdef012345.jpg`)).toEqual({ sha256: sha, kind: 'variant', owner })
    expect(parseFilePath(`files/${owner}/${sha}/other.txt`)).toBeNull()
    expect(parseFilePath(`files/${owner.toUpperCase()}/${sha}/original.jpg`)).toBeNull()
    expect(parseFilePath(`files/${owner}x/${sha}/original.jpg`)).toBeNull()
  })
})
