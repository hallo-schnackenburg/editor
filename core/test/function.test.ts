import { describe, expect, it } from 'vitest'
import { checkRefs, functionRefOf, functionText, setField, validateEntryYaml } from '../src/index.js'

const lookup = (id: string) => ({ p: { type: 'person' }, o: { type: 'organization' } })[id as 'p' | 'o']
const office = { kind: 'office', with: 'o', name: 'Samtgemeindebürgermeister' }
const content = (extra: Record<string, unknown>) => ({ id: 'c', type: 'content', title: 'T', text: { body: 'x' }, ...extra })

describe('the function a person is named in', () => {
  it('belongs to a person the content refers to', () => {
    expect(checkRefs(content({ about: ['p'], as: { p: office } }), lookup)).toEqual([])
    expect(checkRefs(content({ authors: ['p'], as: { p: office } }), lookup)).toEqual([])
    expect(checkRefs(content({ about: ['o'], as: { p: office } }), lookup)).toEqual([{ path: '/as/p', message: '"p" is not referred to in this entry' }])
  })

  it('is kept as a map next to the references', () => {
    const text = 'id: c\ntype: content\ntitle: T\nabout:\n  - p\n'
    const set = setField(text, 'as', { p: 'Samtgemeindebürgermeister' }, undefined)
    expect(set).toMatchObject({ ok: true })
    expect(set.ok && set.text).toContain('as:\n  p: Samtgemeindebürgermeister')
    const cleared = setField(set.ok ? set.text : text, 'as', undefined, { p: 'Samtgemeindebürgermeister' })
    expect(cleared.ok && cleared.text).not.toContain('as:')
  })

  it('must name a relation by its parts', () => {
    const text = 'id: c\ntype: content:news\ntitle: T\nabout: [p]\nas:\n  p: Bürgermeister\ntext:\n  body: x\n'
    expect(validateEntryYaml(text).some((i) => i.path.startsWith('/as'))).toBe(true)
    expect(validateEntryYaml(text.replace('p: Bürgermeister', 'p: { kind: office, with: o }')).some((i) => i.path.startsWith('/as'))).toBe(false)
    expect(validateEntryYaml(text.replace('p: Bürgermeister', 'p: { kind: office, with: o, name: Samtgemeindebürgermeister }')).some((i) => i.path.startsWith('/as'))).toBe(false)
    expect(validateEntryYaml(text.replace('p: Bürgermeister', 'p: { kind: office, with: o, note: x }')).some((i) => i.path.startsWith('/as'))).toBe(true)
  })

  it('reads as the relation it is, with its period; a relation that is gone still reads', () => {
    const person = { gender: 'male', relations: [{ kind: 'office', with: 'o', name: 'Samtgemeindebürgermeister', period: '2014/..' }, { kind: 'member', with: 'x' }] }
    expect(functionRefOf(person.relations[0]!)).toEqual(office)
    expect(functionText(office, person)).toEqual({ label: 'Samtgemeindebürgermeister', period: '2014/..' })
    expect(functionText({ kind: 'member', with: 'x' }, person)).toEqual({ label: 'Mitglied' })
    expect(functionText(office, { relations: [] })).toEqual({ label: 'Samtgemeindebürgermeister' })
  })
})
