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
  `type: object\nkind: image\ntitle: Antreten auf dem Marktplatz\ndate: 196X\ntags:\n  - Schützenfest\n  - _intern\nabout:\n  - ${ERIKA}\nnotes: "not public"\nimport:\n  from: images\n  url: https://example.org/a.jpg\nchecked:\n  at: 2026-12-21\n  by: sven\nuploaded:\n  at: 2026-12-21\nfiles:\n  - role: main\n    sha256: ${'a'.repeat(64)}\n    path: aa/aa/${'a'.repeat(8)}/original.jpg\n    variants:\n      - kind: preview\n        sha256: ${'b'.repeat(64)}\n        path: aa/aa/x/original.${'b'.repeat(12)}.jpg\n`,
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
    expect([data.import, data.checked, data.uploaded]).toEqual([undefined, undefined, undefined])
    expect(data.tags).toEqual(['Schützenfest'])
    expect(JSON.parse(rows.entries.find((e) => e.id === ERIKA)!.data).ai_context).toBeUndefined()
    expect(rows.tags).toEqual([{ entry: FOTO, tag: 'Schützenfest' }])
  })

  it('has the references with their field, the files with their preview, and the search texts', () => {
    expect(rows.refs).toEqual([{ from_id: FOTO, field: 'about', to_id: ERIKA, position: 0, function: null }])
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

  it("has the German names of the model, so that no client keeps a copy, and the folder of the albums of the people", () => {
    expect(db.prepare("SELECT label, url FROM labels WHERE \"set\" = ? AND key = ?").get("object.license", "cc_by")).toEqual({ label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/deed.de" })
    expect(db.prepare("SELECT label, url FROM labels WHERE \"set\" = ? AND key = ?").get("object.license", "all_rights")).toEqual({ label: "Alle Rechte vorbehalten", url: null })
    expect(db.prepare("SELECT label FROM labels WHERE \"set\" = ? AND key = ?").get("type", "account")).toEqual({ label: "Konto" })
    expect(db.prepare("SELECT value FROM meta WHERE key = ?").get("people_folder")).toEqual({ value: "0000000000000000000000pers" })
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: 3 })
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

describe('dates and functions', () => {
  const MAYOR = ulid('d')
  const NEWS = ulid('e')
  const FEST = ulid('f')
  const mayor = file('entities', MAYOR, 'type: person\nname: Christian Järnecke\ngender: male\nrelations:\n  - kind: office\n    with: ' + PLATZ + '\n    name: Samtgemeindebürgermeister\n')
  const news = file(
    'contents',
    NEWS,
    `type: content\nkind: news\ntitle: Frühjahrsputz\npublished_at: 2026-12-09T16:00:00+01:00\nauthors:\n  - ${MAYOR}\nas:\n  ${MAYOR}:\n    kind: office\n    with: ${PLATZ}\n    name: Samtgemeindebürgermeister\ntext:\n  body: Am 3. April.\n`,
  )
  const event = file('entities', FEST, `type: event\nname: Frühjahrsputz\nplaces:\n  - ${PLATZ}\ndates:\n  - start: "2027-04-03T10:00"\n`)
  const rows = sqliteRows([place, mayor, news, event], new Date('2026-12-19T12:00:00Z'))

  it('names a person by the function the entry gives them', () => {
    expect(rows.refs.find((r) => r.from_id === NEWS && r.to_id === MAYOR)).toMatchObject({ field: 'authors', function: 'Samtgemeindebürgermeister' })
    expect(rows.refs.find((r) => r.from_id === MAYOR)?.function).toBeNull()
  })

  it('has a row for every date of an event, with the event as the calendar has it', () => {
    expect(rows.dates).toHaveLength(1)
    expect(rows.dates[0]).toMatchObject({ entry: FEST, title: 'Frühjahrsputz', start: '2027-04-03T10:00', end: null })
    expect(JSON.parse(rows.dates[0]!.data).places[0]).toMatchObject({ id: PLATZ, name: 'Schützenplatz' })
  })

  it('is written into the file', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'sqlite-dates-')), 'entries.sqlite')
    writeSqlite(path, rows)
    const db = new DatabaseSync(path)
    expect(db.prepare('SELECT entry, start FROM dates').all()).toEqual([{ entry: FEST, start: '2027-04-03T10:00' }])
    expect(db.prepare('SELECT function FROM refs WHERE from_id = ? AND to_id = ?').get(NEWS, MAYOR)).toEqual({ function: 'Samtgemeindebürgermeister' })
    db.close()
  })
})
