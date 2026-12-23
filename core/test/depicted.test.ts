import { describe, expect, it } from 'vitest'
import { adviseObject, checkRefs, dropRefs, entryPath, mergeObject, readObject, refsOf, replaceRefs, revalued, sqliteRows, validateEntryYaml } from '../src/index.js'
import { uid } from './fixtures.js'

const [bild, anna, otto, kirche] = ['bild', 'anna', 'otto', 'kirche'].map(uid)
const at = (x: number) => ({ x, y: 0.3, w: 0.1, h: 0.15 })
const place = (x: number) => `    at:\n      x: ${x}\n      y: 0.3\n      w: 0.1\n      h: 0.15\n`
const picture = (extra: string, type = 'object:image:photo') => `id: ${bild}\ntype: ${type}\ntitle: Klasse 1954\n${extra}`
const three = `depicted:\n  - value: ${anna}\n${place(0.1)}  - value: other\n    label: Frau Lehrerin\n${place(0.2)}  - value: unknown\n${place(0.4)}`
const paths = (text: string) => validateEntryYaml(text).map((i) => i.path)

describe('who and what is to be seen in a picture', () => {
  it('is a person, a name or nobody known, with the place in the picture', () => {
    expect(validateEntryYaml(picture(three))).toEqual([])
    expect(validateEntryYaml(picture(`depicted:\n  - value: ${anna}\n  - value: other\n    label: Otto\n`))).toEqual([])
    expect(paths(picture('depicted:\n  - value: other\n'))).toEqual(['/depicted/0/label'])
    expect(paths(picture('depicted:\n  - value: unknown\n'))).toEqual(['/depicted/0/at'])
    expect(paths(picture(`depicted:\n  - value: unknown\n${place(1.2)}`))).not.toEqual([])
    expect(paths(picture(three, 'object:document'))).toEqual(['/depicted'])
  })
  it('can be several people unknown, but nobody twice at the same place', () => {
    expect(paths(picture(`depicted:\n  - value: unknown\n${place(0.1)}  - value: unknown\n${place(0.3)}`))).toEqual([])
    expect(paths(picture(`depicted:\n  - value: unknown\n${place(0.1)}  - value: unknown\n${place(0.1)}`))).toEqual(['/depicted/1'])
  })
  it('refers to people, places and things, not to names', () => {
    const data = readObject(picture(three))!
    expect(refsOf(data)).toEqual([anna])
    expect(checkRefs(data, () => ({ type: 'person' }))).toEqual([])
    for (const type of ['place', 'thing']) expect(checkRefs(data, () => ({ type }))).toEqual([])
    expect(checkRefs(data, () => ({ type: 'organization' })).map((i) => i.path)).toEqual(['/depicted/0/value'])
  })
  it('advises against saying it in "about" as well', () => {
    expect(adviseObject(readObject(picture(`about: [${kirche}, ${anna}]\n${three}`))).map((i) => i.path)).toEqual(['/about/1'])
  })
  it('keeps the place when the person is another entry, and goes with the person', () => {
    expect(readObject(replaceRefs(picture(three), anna, otto))!.depicted).toContainEqual({ value: otto, at: at(0.1) })
    expect((readObject(dropRefs(picture(three), new Set([anna])))!.depicted as unknown[]).length).toBe(2)
    expect(revalued(readObject(picture(three)), 'depicted', readObject(picture(three))!.depicted)).toHaveLength(3)
    expect(revalued(readObject(picture(three)), 'depicted', readObject(picture(three))!.depicted)![0]).toEqual({ value: anna, at: at(0.1) })
  })
  it('is put together when two people marked different faces, also unknown ones', () => {
    const base = picture(`depicted:\n  - value: ${anna}\n${place(0.1)}`)
    const merged = mergeObject(base, `${base}  - value: unknown\n${place(0.3)}`, `${base}  - value: unknown\n${place(0.6)}`, { sets: true })
    expect(merged.conflicts).toEqual([])
    expect((readObject(merged.text)!.depicted as { at: { x: number } }[]).map((v) => v.at.x)).toEqual([0.1, 0.3, 0.6])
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
    expect(JSON.parse(rows.entries.find((e) => e.id === bild)!.data).depicted).toEqual([church, ferry])
    expect(rows.refs.filter((r) => r.from_id === bild).map((r) => r.to_id)).toEqual([church, ferry])
    expect(rows.statements.filter((s) => s.entry === bild && s.field === 'depicted').map((s) => s.value)).toEqual([church, ferry])
    expect(JSON.stringify({ ...rows, entries: rows.entries.filter((e) => e.id !== anna) })).not.toMatch(new RegExp(`Lehrerin|unknown|zzz3|${anna}"[^}]*to`))
  })
  it('says nothing of the people in the published database', () => {
    const rows = sqliteRows([{ path: entryPath('object', bild), text: picture(`recognizable:\n  faces: true\n  buildings: false\n${three}`) }])
    expect(rows.entries).toHaveLength(1)
    expect(JSON.stringify({ ...rows, labels: [] })).not.toMatch(/depicted|Lehrerin|recognizable/)
    expect(JSON.stringify({ ...rows, labels: [] })).not.toContain(anna)
  })
})
