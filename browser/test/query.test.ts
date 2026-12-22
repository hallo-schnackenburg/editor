import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { sqliteRows } from '../../core/src/sqlite-rows.js'
import { writeSqlite } from '../../core/scripts/sqlite-write.js'
import { detail, EMPTY, facets, matchOf, search, type Run } from '../src/query.js'

const id = (c: string) => `01${c.repeat(24)}`
const file = (dir: string, i: string, body: string) => ({ path: `${dir}/${i[24]}/${i[25]}/${i}.yaml`, text: `id: ${i}\n${body}` })
const [FOLDER, SUB, PERSON, PLACE, A, B, C] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id)
const img = (i: string, title: string, extra: string) =>
  file('objects', i, `type: object\nkind: image\ntitle: ${title}\n${extra}files:\n  - role: main\n    sha256: "${'1'.repeat(64)}"\n    path: x/${i}.jpg\n    variants:\n      - kind: preview\n        sha256: "${'2'.repeat(64)}"\n        path: x/${i}.p.jpg\n`)
const rows = sqliteRows([
  file('folders', FOLDER, 'type: folder\nname: Schützenfeste\n'),
  file('folders', SUB, `type: folder\nname: "1963"\nparent: ${FOLDER}\n`),
  file('entities', PERSON, 'type: person\nname:\n  - value: Erika Müller\n'),
  file('entities', PLACE, 'type: place\nname:\n  - value: Marktplatz\n'),
  img(A, 'Antreten auf dem Marktplatz', `parent: ${SUB}\ndate: 1963-07-14\nabout:\n  - ${PERSON}\n`),
  img(B, 'Umzug', `date: 197X\n`),
  file('objects', C, `type: object\nkind: image\ntitle: Ohne Vorschau\nfiles:\n  - role: main\n    sha256: "${'3'.repeat(64)}"\n    path: x/${C}.jpg\n`),
])
const path = join(mkdtempSync(join(tmpdir(), 'browser-')), 'entries.sqlite')
writeSqlite(path, rows)
const db = new DatabaseSync(path)
const run: Run = (sql, params = {}) => db.prepare(sql).all(...[Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v]))]) as never
const ids = (filter: Partial<typeof EMPTY>) => search(run, { ...EMPTY, ...filter }).hits.map((h) => h.id)

describe('matchOf', () => {
  it('makes prefix words', () => expect(matchOf('Markt, Umzug')).toBe('"Markt"* "Umzug"*'))
})

describe('search', () => {
  it('lists the objects by year', () => expect(ids({})).toEqual([A, B, C]))
  it('finds text, also by prefix and without umlaut marks', () => {
    expect(ids({ q: 'markt' })).toEqual([A])
    expect(ids({ q: 'Erika' })).toEqual([])
  })
  it('filters by collection (with the folders below), time, person', () => {
    expect(ids({ collection: FOLDER })).toEqual([A])
    expect(ids({ from: '1970' })).toEqual([B])
    expect(ids({ to: '1965' })).toEqual([A])
    expect(ids({ person: PERSON })).toEqual([A])
  })
  it('has the preview, or the original of a picture without one', () => {
    const hits = search(run, EMPTY).hits
    expect(hits[0]!.preview).toBe(`x/${A}.p.jpg`)
    expect(hits.find((h) => h.id === C)!.preview).toBe(`x/${C}.jpg`)
  })
})

describe('facets and detail', () => {
  it('offers what the objects refer to', () => {
    const f = facets(run)
    expect(f.collections.map((c) => c.id)).toEqual([FOLDER])
    expect(f.persons.map((p) => p.id)).toEqual([PERSON])
    expect(f.places).toEqual([])
  })
  it('has the trail, references and what refers to an entry', () => {
    const d = detail(run, A)!
    expect(d.trail.map((t) => t.title)).toEqual(['Schützenfeste', '1963'])
    expect(d.refs).toMatchObject([{ field: 'about', id: PERSON }])
    expect(detail(run, PERSON)!.incoming.map((i) => i.id)).toEqual([A])
  })
})
