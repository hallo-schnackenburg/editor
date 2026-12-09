import { describe, expect, it } from 'vitest'
import { migrateOffices } from '../scripts/migrate-relation-name.js'

describe('the migration of the name of an office', () => {
  it('renames the note of an office, and only that', () => {
    const text = 'id: p\ntype: person\nname: Christian\nrelations:\n  - kind: office\n    with: o\n    period: 2014/\n    note: Samtgemeindebürgermeister\n  - kind: member\n    with: v\n    note: gewählt 2005\n  - kind: office\n    with: o\n    name: Amtsleiter\n    note: kommissarisch\n'
    const next = migrateOffices(text)
    expect(next).toBe(text.replace('    note: Samtgemeindebürgermeister', '    name: Samtgemeindebürgermeister'))
    expect(migrateOffices(next)).toBe(next)
  })

  it('makes the old kinds offices, with the title in the form of the gender', () => {
    const text = (gender: string) => `id: p\ntype: person\n${gender}name: X\nrelations:\n  - kind: mayor\n    with: s\n    period: 2005/2012\n  - kind: chair\n    with: v\n  - kind: member\n    with: v\n`
    expect(migrateOffices(text('gender: female\n'))).toBe('id: p\ntype: person\ngender: female\nname: X\nrelations:\n  - kind: office\n    name: Bürgermeisterin\n    with: s\n    period: 2005/2012\n  - kind: office\n    name: Vorsitzende\n    with: v\n  - kind: member\n    with: v\n')
    expect(migrateOffices(text('gender: male\n'))).toContain('name: Vorsitzender')
    expect(migrateOffices(text(''))).toContain('name: Bürgermeister:in')
    expect(migrateOffices(migrateOffices(text('')))).toBe(migrateOffices(text('')))
  })

  it('handles an office that starts the item with another key', () => {
    const text = 'relations:\n  - with: o\n    kind: office\n    note: Amtsleiter\n'
    expect(migrateOffices(text)).toBe('relations:\n  - with: o\n    kind: office\n    name: Amtsleiter\n')
  })
})

describe('the migration of the day of publication', () => {
  it('makes the day a moment in Berlin, with the offset that holds then', async () => {
    const { migratePublished } = await import('../scripts/migrate-relation-name.js')
    expect(migratePublished('id: c\npublished: 2026-01-02\ntitle: T\n')).toBe('id: c\npublished_at: 2026-01-02T00:00:00+01:00\ntitle: T\n')
    expect(migratePublished("published: '2026-07-01'\n")).toBe('published_at: 2026-07-01T00:00:00+02:00\n')
    expect(migratePublished('title: published: x\n')).toBe('title: published: x\n')
  })
})
