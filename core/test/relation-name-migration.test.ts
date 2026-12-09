import { describe, expect, it } from 'vitest'
import { renameOfficeNote } from '../scripts/migrate-relation-name.js'

describe('the migration of the name of an office', () => {
  it('renames the note of an office, and only that', () => {
    const text = 'id: p\ntype: person\nname: Christian\nrelations:\n  - kind: office\n    with: o\n    period: 2014/\n    note: Samtgemeindebürgermeister\n  - kind: member\n    with: v\n    note: gewählt 2005\n  - kind: office\n    with: o\n    name: Amtsleiter\n    note: kommissarisch\n'
    const next = renameOfficeNote(text)
    expect(next).toBe(text.replace('    note: Samtgemeindebürgermeister', '    name: Samtgemeindebürgermeister'))
    expect(renameOfficeNote(next)).toBe(next)
  })

  it('handles an office that starts the item with another key', () => {
    const text = 'relations:\n  - with: o\n    kind: office\n    note: Amtsleiter\n'
    expect(renameOfficeNote(text)).toBe('relations:\n  - with: o\n    kind: office\n    name: Amtsleiter\n')
  })
})
