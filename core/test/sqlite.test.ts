import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { sqliteRows, yearsOf } from '../src/sqlite-rows.js'
import { writeSqlite } from '../scripts/sqlite-write.js'

const ulid = (c: string) => `01${c.repeat(24)}`
const file = (dir: string, id: string, body: string) => ({ path: `${dir}/${id[24]}/${id[25]}/${id}.yaml`, text: `id: ${id}\n${body}` })
const PLATZ = ulid('a')
const ERIKA = ulid('b')
const FOTO = ulid('c')
const place = file('entities', PLATZ, 'type: place\nname: Schützenplatz\nkind: square\nlocation:\n  lat: 53.04\n  lon: 11.55\n')
const person = file('entities', ERIKA, 'type: person\nname: Erika Müller\nother_names:\n  - name: Erika Meyer\nai_context: "internal"\nnotes: "internal note"\n')
const photo = file(
  'objects',
  FOTO,
  `type: object\nkind: image\ntitle: Antreten auf dem Marktplatz\ndate: 196X\ntags:\n  - Schützenfest\n  - _intern\nabout:\n  - ${ERIKA}\nnotes: "not public"\nfiles:\n  - role: main\n    sha256: ${'a'.repeat(64)}\n    path: aa/aa/${'a'.repeat(8)}/original.jpg\n    variants:\n      - kind: preview\n        sha256: ${'b'.repeat(64)}\n        path: aa/aa/x/original.${'b'.repeat(12)}.jpg\n`,
)

describe('yearsOf', () => {
  it('turns an EDTF date or interval into the years it spans', () => {
    expect(yearsOf('1963-07-14')).toEqual({ from: 1963, to: 1963 })
    expect(yearsOf('196X')).toEqual({ from: 1960, to: 1969 })
    expect(yearsOf('1960/1969')).toEqual({ from: 1960, to: 1969 })
    expect(yearsOf(undefined)).toEqual({ from: null, to: null })
  })
})

describe('sqliteRows', () => {
  const rows = sqliteRows([photo, person, place])

  it('has a row per entry, with parent, years and position', () => {
    expect(rows.entries.map((e) => e.id)).toEqual([PLATZ, ERIKA, FOTO])
    expect(rows.entries[2]).toMatchObject({ type: 'object', kind: 'image', date: '196X', year_from: 1960, year_to: 1969 })
    expect(rows.entries[0]).toMatchObject({ lat: 53.04, lon: 11.55 })
  })

  it('leaves the internal fields and tags out', () => {
    const data = JSON.parse(rows.entries.find((e) => e.id === FOTO)!.data)
    expect(data.notes).toBeUndefined()
    expect(data.tags).toEqual(['Schützenfest'])
    expect(JSON.parse(rows.entries.find((e) => e.id === ERIKA)!.data).ai_context).toBeUndefined()
    expect(rows.tags).toEqual([{ entry: FOTO, tag: 'Schützenfest' }])
  })

  it('has the references with their field, the files with their preview, and the search texts', () => {
    expect(rows.refs).toEqual([{ from_id: FOTO, field: 'about', to_id: ERIKA, position: 0 }])
    expect(rows.files).toHaveLength(1)
    expect(rows.files[0]).toMatchObject({ entry: FOTO, role: 'main' })
    expect(rows.files[0]!.preview).toMatch(/\.jpg$/)
    expect(rows.search.find((s) => s.id === ERIKA)!.names).toBe('Erika Meyer')
  })
})

describe('writeSqlite', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sqlite-')), 'entries.sqlite')
  writeSqlite(path, sqliteRows([photo, person, place]), { commit: 'abc' })
  const db = new DatabaseSync(path)

  it('can be asked', () => {
    expect(db.prepare('SELECT count(*) AS n FROM entries').get()).toEqual({ n: 3 })
    expect(db.prepare("SELECT value FROM meta WHERE key = 'commit'").get()).toEqual({ value: 'abc' })
    expect(db.prepare('SELECT title FROM entries WHERE id IN (SELECT to_id FROM refs WHERE from_id = ?)').all(FOTO)).toEqual([{ title: 'Erika Müller' }])
  })

  it('searches the text, with or without umlauts, and the other names', () => {
    const found = (q: string) => db.prepare('SELECT id FROM search WHERE search MATCH ? ORDER BY id').all(q).map((r) => r.id)
    expect(found('schutzenplatz')).toEqual([PLATZ])
    expect(found('Schützenfest')).toEqual([FOTO])
    expect(found('Meyer')).toEqual([ERIKA])
  })
})

describe('writeSqlite without entries', () => {
  it('writes a database with the tables and no rows: a data repository without entries is not an error for its clients', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'sqlite-empty-')), 'entries.sqlite')
    writeSqlite(path, sqliteRows([]), { commit: 'abc' })
    const db = new DatabaseSync(path)
    expect(db.prepare('SELECT count(*) AS n FROM entries').get()).toEqual({ n: 0 })
    expect(db.prepare("SELECT value FROM meta WHERE key = 'commit'").get()).toEqual({ value: 'abc' })
    db.close()
  })
})
