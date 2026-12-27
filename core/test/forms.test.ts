import { describe, expect, it } from 'vitest'
import { MODEL, checkSubtype, entryPath, fitsRank, formOf, indexEntry, relationLabel, relationName, seenRelations, wordedFor } from '../src/index.js'
import { uid } from './fixtures.js'

const org = (name: string) => ({ type: 'organization', name: [{ value: name }] })
const ORGANIZER = MODEL.types.event.fields.organizer

describe('the form of a word for the entry it is about', () => {
  it.each([
    ['Stadt Schnackenburg', 'female'], ['Samtgemeinde Gartow', 'female'], ['Freiwillige Feuerwehr', 'female'], ['Lichtergruppe', 'female'], [' Schützengilde Schnackenburg 1848 e.V.', 'female'], ['Fischerei Koch', 'female'], ['Müller GmbH', 'female'],
    ['Förderverein Grenzland-Museum Schnackenburg e.V.', 'male'], ['Hallo Schnackenburg – Verein für Medien und Kommunikation e.V.', 'male'], ['Posaunenchor', 'male'], ['Grenzland-Museum', 'male'], ['Landkreis Lüchow-Dannenberg', 'male'],
    ['Wendland Regional', undefined], ['Jung & Söhne', undefined], ['Station Elbe', undefined], ['', undefined],
  ])('of the organization "%s" is %s', (name, form) => {
    expect(formOf(org(name))).toBe(form)
  })

  it('of a person is their gender, if it is one with a form', () => {
    expect([formOf({ type: 'person', gender: 'female' }), formOf({ type: 'person', gender: 'divers' }), formOf({ type: 'person' }), formOf(undefined)]).toEqual(['female', undefined, undefined, undefined])
  })

  it('is used for a field when all who stand in it have the same', () => {
    const [town, club, woman, someone] = [org('Stadt Schnackenburg'), org('Bootsverein'), { type: 'person', gender: 'female' }, { type: 'person' }]
    expect([[town], [club], [town, woman], [town, club], [town, someone], [town, undefined], []].map((list) => wordedFor(ORGANIZER, list))).toEqual(['Veranstalterin', 'Veranstalter', 'Veranstalterin', 'Veranstalter:in', 'Veranstalter:in', 'Veranstalter:in', 'Veranstalter:in'])
  })

  it('is used for the relations of an organization, at both sides', () => {
    const [flag, town] = [uid('fahne'), uid('stadt')]
    expect(relationLabel({ kind: 'function', name: 'chair' }, org('Bootsverein'))).toBe('Vorsitzender')
    expect(seenRelations({ id: town, data: org('Stadt Schnackenburg') }, { id: flag, data: { type: 'thing', relations: [{ kind: 'origin', name: 'donated', with: town }] } })[0]?.label).toBe('Stifterin von')
  })

  it('of a person is known without reading the file', () => {
    const id = uid('anna')
    expect(indexEntry({ path: entryPath('person', id), text: `id: ${id}\ntype: person\nname:\n  - value: Anna\ngender: female\n` }, 'x')?.gender).toBe('female')
  })
})

describe('the deputies', () => {
  it('are functions of their own, in every form', () => {
    for (const text of ['Stellvertretende Bürgermeisterin', 'Stellvertretender Bürgermeister', 'Stellvertretende:r Bürgermeister:in']) expect(relationName('function', text), text).toBe('deputy_mayor')
    for (const text of ['2. Vorsitzender', '2. Vorsitzende']) expect(relationName('function', text), text).toBe('second_chair')
    for (const text of ['Samtgemeindebürgermeister', 'Samtgemeindebürgermeisterin']) expect(relationName('function', text), text).toBe('joint_mayor')
    expect(relationName('function', 'Bürgermeister')).toBe('mayor')
    expect(relationLabel({ kind: 'function', name: 'second_chair' }, { type: 'person', gender: 'male' })).toBe('2. Vorsitzender')
  })
})

describe('what a place of a rank cannot have', () => {
  const place = (subtype?: string) => ({ type: 'place', kind: 'locality', ...(subtype ? { subtype } : {}), location: { lat: 53, lon: 11 }, postal_code: '29493' })
  it('is the point and the postal code of a Samtgemeinde, a Landkreis and a Bundesland', () => {
    for (const rank of ['joint_municipality', 'county', 'state']) expect(checkSubtype(place(rank)).map((i) => i.path), rank).toEqual(['/location', '/postal_code'])
    for (const rank of ['city', 'municipality', 'village', undefined]) expect(checkSubtype(place(rank)), String(rank)).toEqual([])
    expect(fitsRank('links', 'county')).toBe(true)
  })
})
