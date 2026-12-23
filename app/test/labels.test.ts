import { describe, expect, it } from 'vitest'
import { fieldChanges } from '../src/diff.js'
import { fieldLabel, makeStub, withSubtype } from '../src/logic.js'

const stub = (id: string, type: string, title: string, more = {}) => makeStub({ path: `entities/a/b/${id}.yaml`, sha: 'x', id, type, title, ...more })
const entries = [stub('stadt', 'organization', 'Stadt Schnackenburg'), stub('verein', 'organization', 'Bootsverein'), stub('anna', 'person', 'Anna', { gender: 'female' })]
const find = (id: string) => entries.find((e) => e.data?.id === id)?.data
const thing = (...owners: string[]) => ({ type: 'thing', ...(owners.length > 0 ? { owner: owners.map((value) => ({ value })) } : {}) })

describe('the label of a field for who stands in it', () => {
  it('has their form, also when their files are not read', () => {
    expect([thing('stadt'), thing('anna'), thing('verein'), thing('stadt', 'verein'), thing()].map((data) => fieldLabel(data, 'owner', find))).toEqual(['Eigentümerin', 'Eigentümerin', 'Eigentümer', 'Eigentümer:in', 'Eigentümer:in'])
    expect(fieldLabel(thing(), 'place', find)).toBe('Ort')
  })

  it('has it in the changes too, and is neutral when it differs before and after', () => {
    const text = (owner?: string) => `id: x\ntype: thing\nname:\n  - value: Boot\n${owner ? `owner:\n  - value: ${owner}\n` : ''}`
    const label = (before?: string, after?: string) => fieldChanges(text(before), text(after), undefined, find).map((c) => c.label)
    expect([label(undefined, 'stadt'), label('verein', undefined), label('stadt', 'anna'), label('stadt', 'verein')]).toEqual([['Eigentümerin'], ['Eigentümer'], ['Eigentümerin'], ['Eigentümer:in']])
  })
})

describe('a place gets another rank', () => {
  it('and loses what one of that rank cannot have', () => {
    const text = 'id: x\ntype: place:locality\nname:\n  - value: Gartow\nlocation:\n  lat: 53\n  lon: 11\npostal_code: "29471"\n'
    const as = (rank: string) => { const done = withSubtype(text, rank, undefined); return done.ok ? done.text : '' }
    expect(as('county')).toBe('id: x\ntype: place:locality:county\nname:\n  - value: Gartow\n')
    expect(as('village')).toContain('postal_code: "29471"')
  })
})
