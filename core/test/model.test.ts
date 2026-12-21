import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: a plain script, no types
import { render, read, schemaOf } from '../scripts/generate.mjs'
import schema from '../schema/entry.schema.json'
import { MODEL, ENTRY_TYPES, TEXT_ROLES } from '../src/model.generated.js'

const source = readFileSync(new URL('../../contents.yaml', import.meta.url), 'utf8')

describe('contents.yaml', () => {
  it('has its generated files up to date (run `npm run generate` in core if this fails)', () => {
    const out = render(source)
    expect(readFileSync(new URL('../src/model.generated.ts', import.meta.url), 'utf8')).toBe(out.model)
    expect(`${JSON.stringify(schema, null, 2)}\n`).toBe(out.schema)
  })

  it('lists the types and the text roles', () => {
    expect(ENTRY_TYPES).toEqual(['person', 'organization', 'place', 'event', 'thing', 'account', 'folder', 'content', 'object'])
    expect(TEXT_ROLES).toEqual(['body', 'teaser', 'summary'])
    expect(MODEL.types.object.subtypes).toHaveProperty('photo', 'Foto')
    expect(MODEL.types.object.kinds).not.toHaveProperty('group')
    expect(MODEL.types.folder.subtypes).toHaveProperty('album', 'Album')
  })

  it('tells the editor how each field is shown', () => {
    const kinds = (type: keyof typeof MODEL.types) => Object.fromEntries(Object.entries(MODEL.types[type].fields).map(([name, f]) => [name, f.kind]))
    expect(kinds('place')).toEqual({ name: 'string', other_names: 'names', description: 'string', kind: 'choice', parent: 'ref', location: 'location', address: 'string', postal_code: 'string', relations: 'relations', tags: 'tags', links: 'links', note: 'string', ai_context: 'string', import: 'other', checked: 'other' })
    // the facts of the work on an entry are internal: not in the form
    for (const type of ENTRY_TYPES.filter((t) => t !== 'account')) expect([type, MODEL.types[type].fields.import, MODEL.types[type].fields.checked]).toMatchObject([type, { hidden: true }, { hidden: true }])
    expect(MODEL.types.object.fields.uploaded).toMatchObject({ hidden: true })
    // the description is written over several lines
    expect(MODEL.types.place.fields.description).toMatchObject({ multiline: true })
    for (const type of ['organization', 'place', 'event'] as const) expect(kinds(type)).toMatchObject({ description: 'string', links: 'links', note: 'string' })
    expect(kinds('person')).toMatchObject({ links: 'links', note: 'string', description: 'string', born: 'edtf', born_in: 'ref', died: 'edtf', died_in: 'ref' })
    expect(kinds('event')).toMatchObject({ date: 'edtf', dates: 'dates' })
    expect(MODEL.types.place.fields.kind.options).toMatchObject({ locality: 'Ort', building: 'Gebäude' })
    expect(MODEL.types.place.fields.parent).toMatchObject({ kind: 'ref', single: true })
    expect(kinds('folder')).toEqual({ of: 'choice', name: 'string', parent: 'ref', upload: 'boolean', upload_until: 'date', upload_links: 'uploadlinks', note: 'string', ai_context: 'string', import: 'other', checked: 'other' })
    for (const type of ['person', 'organization', 'thing', 'content', 'object'] as const) expect(MODEL.types[type].fields.parent).toMatchObject({ kind: 'ref', ref: ['folder'], single: true })
    // An event lies in a folder, or in an event as a part of it.
    expect(MODEL.types.event.fields.parent).toMatchObject({ kind: 'ref', ref: ['folder', 'event'], single: true })
    expect(kinds('content')).toEqual({ kind: 'choice', title: 'string', parent: 'ref', authors: 'ref', about: 'ref', as: 'other', objects: 'ref', published_at: 'datetime', text: 'text', tags: 'tags', import: 'other', checked: 'other' })
    expect(kinds('event')).toMatchObject({ recurring: 'boolean', organizers: 'ref' })
    expect(kinds('person')).toMatchObject({ links: 'links' })
    expect(kinds('object')).toMatchObject({ kind: 'choice', files: 'files', alt: 'string', date: 'edtf', origin: 'group', original: 'group', about: 'ref', external: 'other' })
    expect(MODEL.types.object.fields.origin.parts).toMatchObject({ by: { kind: 'ref', ref: ['person', 'organization'] }, place: { kind: 'ref', single: true } })
    expect(MODEL.types.object.fields.recipient).toMatchObject({ applies: ['document'] })
  })

  it('refuses options that do not name every value of the choice', () => {
    expect(() => read(source.replace('options: { locality: Ort, street: Straße, square: Platz, building: Gebäude, water: Gewässer, crossing: Brücke/Fähre, other: Sonstiger Ort }', 'options: { locality: Ort }'))).toThrow(/options must name every value/)
  })

  it('only lets the text hold the roles it defines', () => {
    expect(schemaOf(read(source)).$defs.text.propertyNames.enum).toEqual(TEXT_ROLES)
  })

  it('refuses a model that points to a type or role that does not exist', () => {
    expect(() => read(source.replace('ref: [place]', 'ref: [nowhere]'))).toThrow(/not a type/)
    expect(() => read(source.replace('fallback: [summary]', 'fallback: [nothing]'))).toThrow(/not another role/)
  })
})
