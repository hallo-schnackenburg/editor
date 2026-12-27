import { describe, expect, it } from 'vitest'
import { fieldChanges } from '../src/diff.js'
import { fieldLabel, makeStub, withSubtype } from '../src/logic.js'

const stub = (id: string, type: string, title: string, more = {}) => makeStub({ path: `entities/a/b/${id}.yaml`, sha: 'x', id, type, title, ...more })
const entries = [stub('stadt', 'organization', 'Stadt Schnackenburg'), stub('verein', 'organization', 'Bootsverein'), stub('anna', 'person', 'Anna', { gender: 'female' })]
const find = (id: string) => entries.find((e) => e.data?.id === id)?.data
const event = (...organizers: string[]) => ({ type: 'event', ...(organizers.length > 0 ? { organizer: organizers.map((value) => ({ value })) } : {}) })

describe('the label of a field for who stands in it', () => {
  it('has their form, also when their files are not read', () => {
    expect([event('stadt'), event('anna'), event('verein'), event('stadt', 'verein'), event()].map((data) => fieldLabel(data, 'organizer', find))).toEqual(['Veranstalterin', 'Veranstalterin', 'Veranstalter', 'Veranstalter:in', 'Veranstalter:in'])
    expect(fieldLabel(event(), 'place', find)).toBe('Ort')
  })

  it('has it in the changes too, and is neutral when it differs before and after', () => {
    const text = (organizer?: string) => `id: x\ntype: event\nname:\n  - value: Boot\n${organizer ? `organizer:\n  - value: ${organizer}\n` : ''}`
    const label = (before?: string, after?: string) => fieldChanges(text(before), text(after), undefined, find).map((c) => c.label)
    expect([label(undefined, 'stadt'), label('verein', undefined), label('stadt', 'anna'), label('stadt', 'verein')]).toEqual([['Veranstalterin'], ['Veranstalter'], ['Veranstalterin'], ['Veranstalter:in']])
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
