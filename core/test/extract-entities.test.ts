import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { entryPath } from '../src/paths.js'
import { uid } from './fixtures.js'
import { Plan, entityYaml, grounded, run, shape, withAbout, type Mention } from '../scripts/extract-entities.js'

const m = (over: Partial<Mention>): Mention => ({ name: 'Anglerverein Schnackenburg', type: 'organization', evidence: 'Anglerverein Schnackenburg und Umgebung', ...over })
const TEXT = 'Der Anglerverein Schnackenburg und Umgebung hat seinen Sitz in Gummern. Vorsitzender ist Hans Meier, Tel. 0151 1234567.'

describe('shape', () => {
  it('keeps what is well formed and throws away contact data and unknown types', () => {
    const kept = shape({ mentions: [m({}), m({ name: 'Hans Meier 0151 1234567', type: 'person' }), { name: 'x', type: 'animal', evidence: 'x' }, { name: 'Gummern', type: 'place', kind: 'locality', evidence: 'in Gummern' }, 'junk'] })
    expect(kept.map((k) => k.name)).toEqual(['Anglerverein Schnackenburg', 'Gummern'])
    expect(shape(undefined)).toEqual([])
  })
  it('knows a kind only for a place', () => {
    expect(shape({ mentions: [m({ kind: 'locality' } as never)] })[0].kind).toBeUndefined()
  })
})

describe('grounded', () => {
  it('needs the passage in the text and the words of the name in it', () => {
    expect(grounded(m({}), TEXT, [])).toBe(true)
    expect(grounded(m({ evidence: 'Ein ganz anderer Satz' }), TEXT, [])).toBe(false)
    expect(grounded(m({ name: 'Ruderverein Schnackenburg' }), TEXT, [])).toBe(false)
    expect(grounded(m({ name: 'Hans Meier', type: 'person', evidence: 'Vorsitzender ist Hans Meier' }), TEXT, [])).toBe(true)
  })
})

describe('Plan', () => {
  const counter = () => {
    let n = 0
    return () => uid(`n${++n}`)
  }

  it('makes one entity of what is named twice, and puts a place in the locality the text names', () => {
    const makeId = counter()
    const plan = new Plan([], makeId)
    const ids = plan.add(
      [
        { name: 'Aussichtsturm', type: 'place', kind: 'other', in: 'Gummern', evidence: 'Aussichtsturm in Gummern' },
        { name: 'Gummern', type: 'place', kind: 'locality', evidence: 'in Gummern' },
      ],
      'Der Aussichtsturm in Gummern ist 14 Meter hoch.',
    )
    const gummern = plan.entities.get('place:gummern')!.id
    expect(ids).toEqual([gummern, plan.entities.get('place:aussichtsturm')!.id])
    expect(new Set(ids).size).toBe(2)
    expect(plan.add([{ name: 'Gummern', type: 'place', kind: 'locality', evidence: 'in Gummern' }], 'Es liegt in Gummern.')).toEqual([gummern])
    expect(plan.entities.get('place:aussichtsturm')).toMatchObject({ kind: 'other', parent: gummern, existing: false })
  })

  it('drops what the text does not say, and a parent that is not a known locality', () => {
    const plan = new Plan([], counter())
    expect(plan.add([m({ evidence: 'steht nirgends' })], TEXT)).toEqual([])
    plan.add([{ name: 'Hafenkran', type: 'thing', in: 'Atlantis', evidence: 'Hafenkran am Wasser' } as Mention], 'Der Hafenkran am Wasser.')
    expect(plan.entities.get('thing:hafenkran')?.parent).toBeUndefined()
    plan.add([{ name: 'Elbstrand', type: 'place', kind: 'other', in: 'Atlantis', evidence: 'Elbstrand' }], 'Der Elbstrand.')
    expect(plan.entities.get('place:elbstrand')?.parent).toBeUndefined()
  })

  it('uses an entity that is there, and gives every new one an id of its own', () => {
    const feuerwehr = uid('feuerwehr')
    const plan = new Plan([{ id: feuerwehr, type: 'organization', name: 'Freiwillige Feuerwehr Schnackenburg' }], counter())
    expect(plan.add([{ name: 'Freiwillige Feuerwehr Schnackenburg', type: 'organization', evidence: 'Freiwillige Feuerwehr' }], 'Die Freiwillige Feuerwehr Schnackenburg übt.')).toEqual([feuerwehr])
    const [kapern] = plan.add([{ name: 'Kapern', type: 'place', kind: 'locality', evidence: 'Kapern liegt' }], 'Kapern liegt an der Elbe.')
    expect(kapern).toMatch(/^[0-7][0-9a-hjkmnp-tv-z]{25}$/)
    expect(kapern).not.toBe(feuerwehr)
  })

  it('never takes an id that is taken', () => {
    const taken = uid('n1')
    const plan = new Plan([{ id: taken, type: 'person', name: 'Anna' }], counter())
    const [id] = plan.add([{ name: 'Berta', type: 'person', evidence: 'Berta' }], 'Berta.')
    expect(id).not.toBe(taken)
  })
})

describe('files', () => {
  it('writes an entity as a stub, with nothing the text did not say', () => {
    expect(entityYaml({ id: uid('gummern'), type: 'place', name: 'Gummern', kind: 'locality', existing: false })).toBe(`id: ${uid('gummern')}\ntype: place\nname:\n  - value: Gummern\nkind: locality\n`)
    const parent = uid('schnackenburg')
    expect(entityYaml({ id: uid('turm'), type: 'place', name: 'Turm', parent, existing: false })).toBe(`id: ${uid('turm')}\ntype: place\nname:\n  - value: Turm\nparent:\n  - value: ${parent}\n`)
  })

  it('sets about in front of the text and leaves the rest of the file as it is', () => {
    const file = 'id: a\ntype: content\ntitle: A\npublished_at: 2025-01-01\ntext:\n  body: |\n    Hallo\ntags:\n  - x\n'
    const once = withAbout(file, ['gummern', 'anglerverein'])
    expect(once).toBe('id: a\ntype: content\ntitle: A\npublished_at: 2025-01-01\nabout:\n  - value: gummern\n  - value: anglerverein\ntext:\n  body: |\n    Hallo\ntags:\n  - x\n')
    expect(withAbout(once, ['gummern'])).toBe(once)
    expect(withAbout(once, ['kapern'])).toContain('about:\n  - value: gummern\n  - value: anglerverein\n  - value: kapern\n')
  })
})

describe('run', () => {
  const contentId = uid('anglerverein')
  const repo = () => {
    const root = mkdtempSync(join(tmpdir(), 'extract-'))
    const path = join(root, entryPath('content', contentId))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `id: ${contentId}\ntype: content\ntitle: Anglerverein\npublished_at: 2025-05-22\ntext:\n  body: |\n    ${TEXT}\n`)
    return { root, path }
  }
  const ask = async () => ({ mentions: [m({}), { name: 'Gummern', type: 'place', kind: 'locality', evidence: 'Sitz in Gummern' }, { name: 'Hans Meier', type: 'person', evidence: 'Vorsitzender ist Hans Meier' }] })
  const counter = () => {
    let n = 0
    return () => uid(`m${++n}`)
  }

  it('changes nothing without write', async () => {
    const { root, path } = repo()
    const { planned, changed } = await run({ root, ask, log: () => {}, makeId: counter() })
    expect(planned.map((p) => p.name).sort()).toEqual(['Anglerverein Schnackenburg', 'Gummern', 'Hans Meier'])
    expect(changed).toBe(1)
    expect(readFileSync(path, 'utf8')).not.toContain('about')
  })

  it('writes the entities where their ids say, and the references, and asks the model once when the cache is there', async () => {
    const { root, path } = repo()
    let asked = 0
    const counting = async () => (asked++, ask())
    const cache = join(root, 'cache')
    const makeId = counter()
    const first = await run({ root, ask: counting, write: true, cache, log: () => {}, makeId })
    await run({ root, ask: counting, write: true, cache, log: () => {}, makeId })
    expect(asked).toBe(1)
    const hans = first.planned.find((p) => p.name === 'Hans Meier')!
    expect(readFileSync(join(root, entryPath('person', hans.id)), 'utf8')).toContain('- value: Hans Meier')
    expect(readFileSync(path, 'utf8')).toContain('about:\n  - value: ')
    expect(readFileSync(path, 'utf8')).toContain(hans.id)
  })

  it('leaves the contents as they are, whatever the entities are called', async () => {
    const { root, path } = repo()
    const askAngler = async () => ({ mentions: [{ name: 'Anglerverein', type: 'organization', evidence: 'Der Anglerverein' }] })
    await run({ root, ask: askAngler, write: true, log: () => {}, makeId: counter() })
    expect(existsSync(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).toContain(`id: ${contentId}`)
  })

  it('does not take a folder for a content', async () => {
    const { root } = repo()
    const topic = join(root, entryPath('folder', uid('vereine')))
    mkdirSync(dirname(topic), { recursive: true })
    writeFileSync(topic, `id: ${uid('vereine')}\ntype: folder\nof: content\nname: Vereine\n`)
    let asked = 0
    await run({ root, ask: async () => (asked++, ask()), log: () => {}, makeId: counter() })
    expect(asked).toBe(1)
  })
})
