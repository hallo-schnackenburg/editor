import { describe, expect, it } from 'vitest'
import { checkRefs, functionRefOf, functionText, refFieldsOf, replaceRefs, validateEntryYaml } from '../src/index.js'

const lookup = (id: string) => ({ p: { type: 'person' }, o: { type: 'organization' } })[id as 'p' | 'o']
const office = { kind: 'function', with: 'o', name: 'Samtgemeindebürgermeister' }
const content = (extra: Record<string, unknown>) => ({ id: 'c', type: 'content', title: 'T', text: { body: 'x' }, ...extra })

describe('the function a person is named in', () => {
  it('belongs to a person the content refers to', () => {
    expect(checkRefs(content({ about: [{ value: 'p', as: office }] }), lookup)).toEqual([])
    expect(checkRefs(content({ author: [{ value: 'p', as: office }] }), lookup)).toEqual([])
    expect(refFieldsOf(content({ about: [{ value: 'o' }, { value: 'p', as: office }] }))).toEqual([{ field: 'about', id: 'o', current: true }, { field: 'about', id: 'p', current: true, as: office }])
  })

  it('moves with the person, and with the counterpart of the relation', () => {
    const text = 'id: c\ntype: content\ntitle: T\nabout:\n  - value: p\n    as:\n      kind: function\n      with: o\n'
    expect(replaceRefs(text, 'p', 'q')).toContain('- value: q\n    as:\n      kind: function\n      with: o')
    expect(replaceRefs(text, 'o', 'x')).toContain('- value: p\n    as:\n      kind: function\n      with: x')
  })

  it('must name a relation by its parts', () => {
    const wrong = (as: string) => validateEntryYaml(`id: c\ntype: content:news\ntitle: T\nabout: [{ value: p, as: ${as} }]\ntext:\n  body: x\n`).some((i) => i.path.startsWith('/about/0/as'))
    expect(wrong('Bürgermeister')).toBe(true)
    expect(wrong('{ kind: function, with: o }')).toBe(false)
    expect(wrong('{ kind: function, with: o, name: Samtgemeindebürgermeister }')).toBe(false)
    expect(wrong('{ kind: function, with: o, note: x }')).toBe(true)
  })

  it('reads as the relation it is, with its period; a relation that is gone still reads', () => {
    const person = { gender: 'male', relations: [{ kind: 'function', with: 'o', name: 'Samtgemeindebürgermeister', period: '2014/..' }, { kind: 'member', with: 'x' }] }
    expect(functionRefOf(person.relations[0]!)).toEqual(office)
    expect(functionText(office, person)).toEqual({ label: 'Samtgemeindebürgermeister', period: '2014/..' })
    expect(functionText({ kind: 'member', with: 'x' }, person)).toEqual({ label: 'Mitglied' })
    expect(functionText(office, { relations: [] })).toEqual({ label: 'Samtgemeindebürgermeister' })
  })
})
