import { describe, expect, it } from 'vitest'
import { MODEL } from '@editor/core'
import { groupLine, groupsOf, planOf } from '../src/form-groups.js'
import { makeEntry, foundParts, withFile, withObjectType, withPreview } from '../src/logic.js'
import { fieldChanges } from '../src/diff.js'

describe('the groups of a form', () => {
  it('hold only fields there are, each once, and every field is either open or in one of them', () => {
    for (const [type, model] of Object.entries(MODEL.types)) {
      const fields = Object.keys(model.fields)
      const { open, groups } = planOf(type, fields)
      const all = [...open, ...groups.flatMap((g) => g.fields)]
      expect(all.slice().sort(), type).toEqual(fields.slice().sort())
      expect(new Set(all).size, type).toBe(all.length)
    }
    const known = new Set(Object.values(MODEL.types).flatMap((model) => Object.keys(model.fields)))
    expect(['object', 'place'].flatMap((type) => groupsOf(type).flatMap((g) => g.fields)).filter((f) => !known.has(f))).toEqual([])
  })
  it('begin an object with what it is and shows, and end the open part with its files', () => {
    const { open, groups } = planOf('object', ['made_by', 'files', 'kind', 'tags', 'title', 'about', 'notes', 'license'])
    expect(open).toEqual(['kind', 'title', 'about', 'tags', 'files'])
    expect(groups.map((g) => [g.group.label, g.fields])).toEqual([['Herkunft und Rechte', ['made_by', 'license']], ['Intern', ['notes']]])
  })
  it('leave out a group that has no fields', () => {
    expect(planOf('place', ['name', 'notes']).groups.map((g) => g.group.key)).toEqual(['internal'])
  })
  it('say in a line what is in them, without what is empty', () => {
    expect(groupLine(['made_by', 'recipient', 'license'], { made_by: [], license: 'cc0' }, (f) => (f === 'license' ? 'Gemeinfrei' : ''))).toBe('Gemeinfrei')
    expect(groupLine(['notes'], undefined, () => 'x')).toBe('')
  })
})

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const file = (sha256: string, over = {}) => ({ role: 'page', num: 1, path: 'x', sha256, mime: 'image/jpeg', bytes: 1, ...over }) as any

describe('what is to be found elsewhere', () => {
  it('is said in words', () => {
    expect(foundParts({ value: 'other', label: 'Arcinsys', original: true, reference: 'Hann. 74', uri: 'https://example.org/a', retrieved: '2026-12-24' })).toEqual(['Original', 'Hann. 74', 'https://example.org/a', expect.stringMatching(/^zuletzt gesehen 24\./)])
    const text = 'id: b\ntype: object:image\n'
    expect(JSON.stringify(fieldChanges(text, `${text}found_at:\n  - value: other\n    label: Arcinsys\n    reference: Hann. 74\n`))).toContain('Arcinsys · Hann. 74')
  })
  it('can have a preview, which is no page and takes no place', () => {
    const pages = withPreview([file(A), file(B, { num: 2 })], A, 'document', true)
    expect(pages.map((f) => [f.role, f.num])).toEqual([['thumbnail', undefined], ['page', 1]])
    expect(withPreview(pages, A, 'document', false).map((f) => [f.role, f.num])).toEqual([['page', 1], ['page', 2]])
    const added = withFile([file(A, { role: 'thumbnail', num: undefined })], file(B, { role: 'main', num: undefined }), 'image')
    expect('files' in added && added.files.map((f) => f.role)).toEqual(['main', 'thumbnail'])
  })
})

it('a picture that becomes a document keeps who it mentions, without places in the picture and nobody unknown', () => {
  const entry = makeEntry('objects/a/b.yaml', 'id: b\ntype: object:image\ntitle: B\nabout:\n  - value: anna\n    at: {x: 0.1, y: 0.1, w: 0.1, h: 0.1}\n  - value: unknown\n    at: {x: 0.5, y: 0.1, w: 0.1, h: 0.1}\n')
  expect(makeEntry(entry.path, withObjectType(entry, 'document')).data?.about).toEqual([{ value: 'anna' }])
})
