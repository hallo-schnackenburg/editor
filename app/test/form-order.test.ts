import { describe, expect, it } from 'vitest'
import { MODEL } from '@editor/core'
import { orderOf } from '../src/form-order.js'
import { makeEntry, foundParts, withFile, withObjectType, withPreview } from '../src/logic.js'
import { fieldChanges } from '../src/diff.js'

describe('the order of a form', () => {
  it('has every field once, for every type', () => {
    for (const [type, model] of Object.entries(MODEL.types)) {
      const fields = Object.keys(model.fields)
      expect(orderOf(type, fields).sort(), type).toEqual(fields.slice().sort())
    }
  })
  it('begins an object with its files, has origin and rights after its place, and the tags above the notes', () => {
    expect(orderOf('object', ['made_by', 'uploaded_by', 'files', 'kind', 'tags', 'title', 'about', 'made_in', 'notes', 'license', 'recipient', 'found_at'])).toEqual(['files', 'kind', 'title', 'made_in', 'made_by', 'found_at', 'recipient', 'license', 'about', 'tags', 'notes', 'uploaded_by'])
  })
  it('begins the others with folder, name and description and ends them alike, their own fields between', () => {
    expect(orderOf('person', Object.keys(MODEL.types.person.fields)).slice(0, 4)).toEqual(['parent', 'name', 'description', 'gender'])
    expect(orderOf('content', Object.keys(MODEL.types.content.fields)).slice(-2)).toEqual(['tags', 'notes'])
    expect(orderOf('place', ['name', 'relations', 'other', 'sources', 'links', 'tags', 'description', 'notes', 'ai_context', 'parent'])).toEqual(['parent', 'name', 'description', 'relations', 'sources', 'links', 'other', 'tags', 'notes', 'ai_context'])
  })
})

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const file = (sha256: string, over = {}) => ({ role: 'page', num: 1, path: 'x', sha256, mime: 'image/jpeg', bytes: 1, ...over }) as any

describe('what is to be found elsewhere', () => {
  it('is said in words', () => {
    expect(foundParts({ value: 'other', label: 'Arcinsys', original: true, uri: 'https://example.org/a', note: 'Hann. 74' })).toEqual(['Original', 'https://example.org/a'])
    const text = 'id: b\ntype: object:image\n'
    expect(JSON.stringify(fieldChanges(text, `${text}found_at:\n  - value: other\n    label: Arcinsys\n    note: Hann. 74\n`))).toContain('Arcinsys · Hann. 74')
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
