import { describe, expect, it } from 'vitest'
import { adviseObject, checkRefs, dropRefs, entryPath, mergeObject, readObject, refsOf, replaceRefs, revalued, sqliteRows, validateEntryYaml } from '../src/index.js'
import { uid } from './fixtures.js'

const [bild, anna, otto, kirche] = ['bild', 'anna', 'otto', 'kirche'].map(uid)
const at = (x: number) => ({ x, y: 0.3, w: 0.1, h: 0.15 })
const place = (x: number) => `    at:\n      x: ${x}\n      y: 0.3\n      w: 0.1\n      h: 0.15\n`
const picture = (extra: string, type = 'object:image:photo') => `id: ${bild}\ntype: ${type}\ntitle: Klasse 1954\n${extra}`
const three = `about:\n  - value: ${anna}\n${place(0.1)}  - value: other\n    label: Frau Lehrerin\n${place(0.2)}  - value: unknown\n${place(0.4)}`
const paths = (text: string) => validateEntryYaml(text).map((i) => i.path)

describe('who and what a picture shows and a document mentions', () => {
  it('is a person, a name or nobody known, with the place in the picture', () => {
    expect(validateEntryYaml(picture(three))).toEqual([])
    expect(validateEntryYaml(picture(`about:\n  - value: ${anna}\n  - value: other\n    label: Otto\n`))).toEqual([])
    expect(paths(picture('about:\n  - value: other\n'))).toEqual(['/about/0/label'])
    expect(paths(picture('about:\n  - value: unknown\n'))).toEqual(['/about/0/at'])
    expect(paths(picture(`about:\n  - value: unknown\n${place(1.2)}`))).not.toEqual([])
    expect(paths(picture(three, 'object:document'))).toEqual(['/about/0', '/about/1', '/about/2'])
  })
  it('can be several people unknown, but nobody twice at the same place', () => {
    expect(paths(picture(`about:\n  - value: unknown\n${place(0.1)}  - value: unknown\n${place(0.3)}`))).toEqual([])
    expect(paths(picture(`about:\n  - value: unknown\n${place(0.1)}  - value: unknown\n${place(0.1)}`))).toEqual(['/about/1'])
  })
  it('refers to entities, not to names', () => {
    const data = readObject(picture(three))!
    expect(refsOf(data)).toEqual([anna])
    expect(checkRefs(data, () => ({ type: 'person' }))).toEqual([])
    for (const type of ['place', 'thing', 'organization', 'event']) expect(checkRefs(data, () => ({ type }))).toEqual([])
    expect(checkRefs(data, () => ({ type: 'folder' })).map((i) => i.path)).toEqual(['/about/0/value'])
  })
  it('names what a document mentions, also without an entry, but nobody unknown', () => {
    expect(validateEntryYaml(picture(`about:\n  - value: ${anna}\n  - value: other\n    label: Otto\n`, 'object:document'))).toEqual([])
    expect(paths(picture(`about:\n  - value: unknown\n${place(0.1)}`, 'object:audio'))).toEqual(['/about/0'])
  })
  it('keeps the place when the person is another entry, and goes with the person', () => {
    expect(readObject(replaceRefs(picture(three), anna, otto))!.about).toContainEqual({ value: otto, at: at(0.1) })
    expect((readObject(dropRefs(picture(three), new Set([anna])))!.about as unknown[]).length).toBe(2)
    expect(revalued(readObject(picture(three)), 'about', readObject(picture(three))!.about)).toHaveLength(3)
    expect(revalued(readObject(picture(three)), 'about', readObject(picture(three))!.about)![0]).toEqual({ value: anna, at: at(0.1) })
  })
  it('is put together when two people marked different faces, also unknown ones', () => {
    const base = picture(`about:\n  - value: ${anna}\n${place(0.1)}`)
    const merged = mergeObject(base, `${base}  - value: unknown\n${place(0.3)}`, `${base}  - value: unknown\n${place(0.6)}`, { sets: true })
    expect(merged.conflicts).toEqual([])
    expect((readObject(merged.text)!.about as { at: { x: number } }[]).map((v) => v.at.x)).toEqual([0.1, 0.3, 0.6])
  })
  it('is in the published database with the places and things only', () => {
    const [church, ferry] = ['01m9zzzzzzzzzzzzzzzzzzzzz1', '01m9zzzzzzzzzzzzzzzzzzzzz2']
    const all = `${three}  - value: ${church}\n  - value: ${ferry}\n    note: links\n  - value: 01m9zzzzzzzzzzzzzzzzzzzzz3\n`
    const rows = sqliteRows([
      { path: entryPath('object', bild), text: picture(all) },
      { path: entryPath('place', church), text: `id: ${church}\ntype: place:building\nname:\n  - value: Kirche\n` },
      { path: entryPath('thing', ferry), text: `id: ${ferry}\ntype: thing\nname:\n  - value: Ilka\n` },
      { path: entryPath('person', anna), text: `id: ${anna}\ntype: person\nname:\n  - value: Anna\n` },
    ])
    expect(JSON.parse(rows.entries.find((e) => e.id === bild)!.data).about).toEqual([church, ferry])
    expect(rows.refs.filter((r) => r.from_id === bild).map((r) => r.to_id)).toEqual([church, ferry])
    expect(rows.statements.filter((s) => s.entry === bild && s.field === 'about').map((s) => s.value)).toEqual([church, ferry])
    expect(JSON.stringify({ ...rows, entries: rows.entries.filter((e) => e.id !== anna) })).not.toMatch(new RegExp(`Lehrerin|unknown|zzz3|${anna}"[^}]*to`))
  })
  it('has the people a document mentions in the published database, none of a film, and no names', () => {
    const said = (type: string) => sqliteRows([
      { path: entryPath('object', bild), text: picture(`about:\n  - value: ${anna}\n  - value: other\n    label: Otto\n`, type) },
      { path: entryPath('person', anna), text: `id: ${anna}\ntype: person\nname:\n  - value: Anna\n` },
    ])
    for (const type of ['object:document:letter', 'object:audio']) {
      expect(said(type).refs.map((r) => r.to_id)).toEqual([anna])
      expect(JSON.stringify(said(type))).not.toContain('Otto')
    }
    for (const type of ['object:video', 'object:image:photo']) expect(said(type).refs).toEqual([])
  })
  it('has whom a document was addressed to in the published database only with an entry', () => {
    const rows = sqliteRows([
      { path: entryPath('object', bild), text: picture(`recipient:\n  - value: ${anna}\n  - value: other\n    label: Otto\n`, 'object:document:letter') },
      { path: entryPath('person', anna), text: `id: ${anna}\ntype: person\nname:\n  - value: Anna\n` },
    ])
    expect(rows.refs.map((r) => [r.field, r.to_id])).toEqual([['recipient', anna]])
    expect(JSON.stringify(rows)).not.toContain('Otto')
  })
  it('says nothing of the people in the published database', () => {
    const rows = sqliteRows([{ path: entryPath('object', bild), text: picture(`faces: true\nwriting: true\n${three}`) }])
    expect(rows.entries).toHaveLength(1)
    expect(JSON.stringify({ ...rows, labels: [] })).not.toMatch(/about|Lehrerin|faces|writing/)
    expect(JSON.stringify({ ...rows, labels: [] })).not.toContain(anna)
  })
})
