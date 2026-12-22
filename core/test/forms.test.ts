import { describe, expect, it } from 'vitest'
import { MODEL, entryPath, formOf, indexEntry, relationLabel, seenRelations, wordedFor } from '../src/index.js'
import { uid } from './fixtures.js'

const org = (name: string) => ({ type: 'organization', name: [{ value: name }] })
const OWNER = MODEL.types.thing.fields.owner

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
    expect([[town], [club], [town, woman], [town, club], [town, someone], [town, undefined], []].map((list) => wordedFor(OWNER, list))).toEqual(['Eigentümerin', 'Eigentümer', 'Eigentümerin', 'Eigentümer:in', 'Eigentümer:in', 'Eigentümer:in', 'Eigentümer:in'])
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
