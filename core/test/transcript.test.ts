import { describe, expect, it } from 'vitest'
import { buildIndex, entryPath, mergeObject, readObject, sqliteRows, validateEntryYaml, writtenIn } from '../src/index.js'
import { uid } from './fixtures.js'

const id = uid('karte')
const sha = (c: string) => c.repeat(64)
const file = (c: string, num: number, extra = '') => `  - role: page\n    num: ${num}\n    path: files/${c}${c}/${c}${c}/${sha(c)}/original.jpg\n    sha256: ${sha(c)}\n    mime: image/jpeg\n    bytes: 10\n${extra}`
const said = (text: string, more = '') => `    transcript:\n      text: |-\n${text.split('\n').map((l) => `        ${l}`).join('\n')}\n${more}`
const card = (files: string) => `id: ${id}\ntype: object:document\ntitle: Karte\nfiles:\n${files}`
const path = entryPath('object', id)

describe('what is written on a file', () => {
  it('is a text, who read it and who compared it', () => {
    expect(validateEntryYaml(card(file('a', 1, said('## Nachricht\nGruß', '      model: claude-opus-5-6\n      checked:\n        at: 2026-12-23\n        by: anna\n'))))).toEqual([])
    expect(validateEntryYaml(card(file('a', 1, '    transcript:\n      model: x\n')))).not.toEqual([])
  })

  it('is one line for the search: without marks and areas, a divided word put together', () => {
    const data = readObject(card(file('a', 1, said('## Nachricht\nmöchte doch wis-\nsen [?sein] ob Frau [...] kommt')) + file('b', 2, said('Seite zwei'))))
    expect(writtenIn(data)).toBe('möchte doch wissen ob Frau kommt Seite zwei')
  })

  it('is in the index of the editor and not in the published database', () => {
    const files = [{ path, text: card(file('a', 1, said('Geheime Worte'))) }]
    expect(buildIndex(files, 'c', () => '1').entries[0].written).toBe('Geheime Worte')
    const rows = sqliteRows(files)
    expect(rows.files).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain('Geheime')
    expect(JSON.stringify(rows)).not.toContain('transcript')
  })

  it('is taken from the side that changed it, for each page', () => {
    const base = card(file('a', 1) + file('b', 2))
    const mine = card(file('a', 1, said('Eins')) + file('b', 2))
    const theirs = card(file('a', 1) + file('b', 2, said('Zwei')))
    const merged = mergeObject(base, mine, theirs)
    expect(merged.conflicts).toEqual([])
    expect(writtenIn(readObject(merged.text))).toBe('Eins Zwei')
    expect((readObject(merged.text)!.files as { num: number }[]).map((f) => f.num)).toEqual([1, 2])
  })

  it('is a question when both sides wrote something else about the same page', () => {
    const [base, mine, theirs] = [card(file('a', 1)), card(file('a', 1, said('Meins'))), card(file('a', 1, said('Deins')))]
    const merged = mergeObject(base, mine, theirs)
    expect(merged.conflicts).toEqual([{ field: 'files', mine: 'Meins', theirs: 'Deins' }])
    expect(writtenIn(readObject(merged.text))).toBe('Meins')
    const decided = mergeObject(base, mine, theirs, { theirsFields: new Set(['files']) })
    expect(decided.conflicts).toEqual([])
    expect(writtenIn(readObject(decided.text))).toBe('Deins')
  })
})
