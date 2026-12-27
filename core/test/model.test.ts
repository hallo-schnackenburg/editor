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
    expect(kinds('place')).toEqual({ name: 'names', description: 'string', kind: 'choice', label: 'string', parent: 'values', location: 'location', address: 'string', use: 'values', postal_code: 'string', relations: 'relations', other: 'statements', sources: 'sources', tags: 'tags', links: 'links', notes: 'string', ai_context: 'string', import: 'other', checked: 'other' })
    // the facts of the work on an entry are internal: not in the form
    for (const type of ENTRY_TYPES.filter((t) => t !== 'account')) expect([type, MODEL.types[type].fields.import, MODEL.types[type].fields.checked]).toMatchObject([type, { hidden: true }, { hidden: true }])
    expect(MODEL.types.object.fields.uploaded).toMatchObject({ hidden: true })
    // a value that is a text, not a choice with an own one
    expect(MODEL.types.person.fields.occupation).toMatchObject({ kind: 'values', of: 'text', many: true })
    // the description is written over several lines
    expect(MODEL.types.place.fields.description).toMatchObject({ multiline: true })
    for (const type of ['organization', 'place', 'event'] as const) expect(kinds(type)).toMatchObject({ description: 'string', links: 'links', notes: 'string' })
    expect(kinds('person')).toMatchObject({ links: 'links', notes: 'string', description: 'string', born: 'values', born_in: 'values', died: 'values', died_in: 'values', residence: 'values' })
    expect(MODEL.types.person.fields.residence).toMatchObject({ of: 'ref', ref: ['place'], free: true, period: true, sourced: true })
    expect(MODEL.types.organization.fields.seat).toMatchObject({ of: 'ref', ref: ['place'], free: true, period: true, sourced: true })
    expect(kinds('event')).toMatchObject({ dates: 'dates' })
    expect(MODEL.types.person.fields.born).toMatchObject({ of: 'edtf', sourced: true })
    expect(MODEL.types.person.fields.born).not.toHaveProperty('many')
    expect(MODEL.types.event.fields.organizer).toMatchObject({ of: 'ref', ref: ['person', 'organization'], many: true, period: true, sourced: true })
    expect(MODEL.types.place.fields.use).toMatchObject({ of: 'choice', options: { museum: 'Museum' }, many: true })
    expect(MODEL.types.place.fields.kind.options).toMatchObject({ locality: 'Ort', building: 'Gebäude' })
    expect(MODEL.types.place.fields.parent).toMatchObject({ kind: 'values', of: 'ref', period: true })
    expect(kinds('folder')).toEqual({ of: 'choice', name: 'string', parent: 'ref', upload: 'boolean', upload_until: 'date', upload_links: 'uploadlinks', notes: 'string', ai_context: 'string', import: 'other', checked: 'other' })
    for (const type of ['person', 'organization', 'thing', 'content', 'object'] as const) expect(MODEL.types[type].fields.parent).toMatchObject({ kind: 'ref', ref: ['folder'], single: true })
    // An event lies in a folder, or in an event as a part of it.
    expect(MODEL.types.event.fields.parent).toMatchObject({ kind: 'ref', ref: ['folder', 'event'], single: true })
    expect(kinds('content')).toEqual({ kind: 'choice', title: 'string', parent: 'ref', author: 'values', about: 'values', objects: 'ref', published_at: 'datetime', text: 'text', tags: 'tags', notes: 'string', import: 'other', checked: 'other' })
    expect(kinds('event')).toMatchObject({ recurring: 'boolean', organizer: 'values' })
    expect(kinds('person')).toMatchObject({ links: 'links' })
    expect(kinds('object')).toMatchObject({ kind: 'choice', files: 'files', alt: 'string', date: 'values', made_by: 'values', made_in: 'values', found_at: 'values', about: 'values' })
    expect(MODEL.types.object.fields.recipient).toMatchObject({ kind: 'values', free: true, applies: ['document'] })
  })

  it('refuses options that do not name every value of the choice', () => {
    expect(() => read(source.replace('options: { locality: Ort, street: Straße, square: Platz, building: Gebäude, grounds: Gelände, water: Gewässer, crossing: Brücke/Fähre, other: Anderer Ort }', 'options: { locality: Ort }'))).toThrow(/options must name every value/)
  })

  it('refuses values that do not say what they are', () => {
    const born = "        values: { edtf: true, sources: true }"
    expect(() => read(source.replace(born, '        values: { sources: true }'))).toThrow(/needs one of edtf, ref, options and text/)
    expect(() => read(source.replace(born, '        values: { edtf: true, sauces: true }'))).toThrow(/unknown sauces/)
    expect(() => read(source.replace(born, '        values: { edtf: true, many: yes please }'))).toThrow(/can only be true/)
  })

  it('only lets the text hold the roles it defines', () => {
    expect(schemaOf(read(source)).$defs.text.propertyNames.enum).toEqual(TEXT_ROLES)
  })

  it('refuses a model that points to a type or role that does not exist', () => {
    expect(() => read(source.replace('ref: [place]', 'ref: [nowhere]'))).toThrow(/not a type/)
    expect(() => read(source.replace('fallback: [summary]', 'fallback: [nothing]'))).toThrow(/not another role/)
  })
})
