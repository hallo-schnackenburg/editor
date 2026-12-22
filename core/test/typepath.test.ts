import { describe, expect, it } from 'vitest'
import { foldText, joinType, setTypePart, splitData, splitType } from '../src/typepath.js'
import { checkText, readObject, rolesOf, setField, unserved, validateEntryYaml } from '../src/index.js'

describe('type path', () => {
  it('splits a path by what the type has', () => {
    expect(splitType('object:image:photo')).toEqual({ type: 'object', kind: 'image', subtype: 'photo' })
    expect(splitType('place:locality:village')).toEqual({ type: 'place', kind: 'locality', subtype: 'village' })
    expect(splitType('folder:album')).toEqual({ type: 'folder', subtype: 'album' })
    expect(splitType('content:news')).toEqual({ type: 'content', kind: 'news' })
    expect(splitType('event')).toEqual({ type: 'event' })
  })

  it('joins the parts again, and drops a subtype that has no kind', () => {
    expect(joinType({ type: 'object', kind: 'image', subtype: 'photo' })).toBe('object:image:photo')
    expect(joinType({ type: 'folder', subtype: 'album' })).toBe('folder:album')
    expect(joinType({ type: 'object', subtype: 'photo' })).toBe('object')
  })

  it('leaves data without a path alone', () => {
    const data = { type: 'object', kind: 'image' }
    expect(splitData(data)).toBe(data)
  })

  it('reads the path and the old form alike', () => {
    expect(readObject('id: x\ntype: object:image:photo\ntitle: A\n')).toMatchObject({ type: 'object', kind: 'image', subtype: 'photo' })
    expect(readObject('id: x\ntype: object\nkind: image\nsubtype: photo\n')).toMatchObject({ type: 'object', kind: 'image', subtype: 'photo' })
  })

  it('folds the old form into the path and keeps the rest', () => {
    const text = 'id: x\ntype: object\nkind: image\nsubtype: photo\ntitle: A # c\n'
    expect(foldText(text)).toBe('id: x\ntype: object:image:photo\ntitle: A # c\n')
    expect(foldText('id: x\ntype: folder\nof: object\nsubtype: album\nname: A\n')).toBe('id: x\ntype: folder:album\nof: object\nname: A\n')
    expect(foldText('id: x\ntype: event\nname:\n  - value: A\n')).toBe('id: x\ntype: event\nname:\n  - value: A\n')
    expect(foldText(foldText(text))).toBe(foldText(text))
  })

  it('sets kind and subtype as parts of the path', () => {
    expect(setTypePart('id: x\ntype: object:image\ntitle: A\n', 'subtype', 'photo')).toBe('id: x\ntype: object:image:photo\ntitle: A\n')
    expect(setTypePart('id: x\ntype: object:image:photo\ntitle: A\n', 'kind', 'document')).toBe('id: x\ntype: object:document:photo\ntitle: A\n')
    expect(setTypePart('id: x\ntype: object:image:photo\ntitle: A\n', 'kind', undefined)).toBe('id: x\ntype: object\ntitle: A\n')
    expect(setTypePart('id: x\ntype: object\nkind: image\ntitle: A\n', 'subtype', 'photo')).toBe('id: x\ntype: object:image:photo\ntitle: A\n')
  })

  it('setField changes the parts, and checks what the caller saw', () => {
    const text = 'id: x\ntype: object:image\ntitle: A\n'
    expect(setField(text, 'subtype', 'photo', undefined)).toEqual({ ok: true, text: 'id: x\ntype: object:image:photo\ntitle: A\n' })
    expect(setField(text, 'kind', 'document', 'audio')).toEqual({ ok: false, current: 'image' })
  })

  it('validates a path like the old form', () => {
    const id = '01m8rsdsp084z12mx0nw78ydrr'
    expect(validateEntryYaml(`id: ${id}\ntype: object:image:photo\ntitle: A\n`)).toEqual([])
    expect(validateEntryYaml(`id: ${id}\ntype: object:image:nonsense\ntitle: A\n`)).not.toEqual([])
  })

  it('gives each kind of content its text roles', () => {
    expect(rolesOf('news')).toEqual(['body'])
    expect(rolesOf('article')).toEqual(['body', 'teaser', 'summary'])
    expect(rolesOf(undefined)).toEqual(['body', 'teaser', 'summary'])
    expect(unserved({ body: 'x' }, 'news')).toEqual([])
    expect(unserved({ body: 'x' })).toEqual(['teaser', 'summary'])
    expect(checkText({ body: 'x', teaser: 'y' }, 'news')).toEqual([{ path: '/text/teaser', message: 'this kind of content has no such text' }])
    expect(checkText({ body: 'x', teaser: 'y' }, 'article')).toEqual([])
  })
})
