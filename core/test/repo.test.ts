import { describe, expect, it } from 'vitest'
import { entryPath } from '../src/paths.js'
import { validateRepo, type RepoFile } from '../src/repo.js'
import { EX, examples, uid } from './fixtures.js'

const files = (): RepoFile[] => examples().map((e) => ({ path: e.path, text: e.text }))

describe('validateRepo', () => {
  it('has nothing to say about the examples', () => {
    expect(validateRepo(files())).toEqual([])
  })

  it('names the entry and the problem, entries in order', () => {
    const erika = entryPath('person', EX['erika-mustermann'])
    const all = files().map((f) => (f.path === erika ? { ...f, text: `id: ${EX['erika-mustermann']}\ntype: person\n` } : f))
    expect(validateRepo(all)).toEqual([{ path: erika, issues: [{ path: '/', message: 'missing field "name"' }] }])
  })

  it('finds a reference that leads nowhere, or to the wrong kind of entry', () => {
    const nowhere = uid('gibts-nicht')
    const all = files().map((f) =>
      f.path === entryPath('content', EX['osterfeuer-tradition']) ? { ...f, text: f.text.replace(/^about:\n(?: .*\n)+/m, `about: [{ value: ${EX.osterfeuer} }, { value: ${nowhere} }, { value: 01kb4z8m3q7xv2n5r6t9c0d1ae }]\n`) } : f,
    )
    const [problem] = validateRepo(all)
    expect(problem.path).toBe(entryPath('content', EX['osterfeuer-tradition']))
    expect(problem.issues.map((i) => i.message)).toEqual([`"${nowhere}" does not exist`, expect.stringMatching(/01kb4z8m3q7xv2n5r6t9c0d1ae/)])
  })

  it('only warns about what is wrong between entries, and fails on what is wrong with an entry', () => {
    const nowhere = uid('gibts-nicht')
    const path = entryPath('content', EX['osterfeuer-tradition'])
    const dangling = files().map((f) => (f.path === path ? { ...f, text: f.text.replace(/^about:\n(?: .*\n)+/m, `about: [{ value: ${EX.osterfeuer} }, { value: ${nowhere} }]\n`) } : f))
    const issues = validateRepo(dangling).flatMap((p) => p.issues)
    expect(issues.length).toBeGreaterThan(0)
    expect(issues.every((i) => i.warning)).toBe(true)
    const erika = files().find((f) => f.path === entryPath('person', EX['erika-mustermann']))!
    const twice = validateRepo([...files(), { path: `entities/3/k/${uid('zweite-erika')}.yaml`, text: erika.text }]).flatMap((p) => p.issues)
    expect(twice.filter((i) => /is also used by/.test(i.message)).every((i) => i.warning)).toBe(true)
    const shape = validateRepo(files().map((f) => (f.path === erika.path ? { ...f, text: `id: ${EX['erika-mustermann']}\ntype: person\n` } : f))).flatMap((p) => p.issues)
    expect(shape.some((i) => !i.warning)).toBe(true)
  })

  it('fails when two accounts have one handle', () => {
    const account = (name: string, handle: string): RepoFile => ({ path: entryPath('account', uid(name)), text: `id: ${uid(name)}\ntype: account\nname: ${name}\nhandle: ${handle}\n` })
    const found = validateRepo([account('anna', 'anna'), account('berta', 'anna'), account('clara', 'clara')])
    expect(found.map((p) => p.path)).toEqual([entryPath('account', uid('anna')), entryPath('account', uid('berta'))].sort((a, b) => a.localeCompare(b)))
    expect(found.flatMap((p) => p.issues).every((i) => i.path === '/handle' && !i.warning)).toBe(true)
  })

  it('finds an id that is used twice', () => {
    const erika = files().find((f) => f.path === entryPath('person', EX['erika-mustermann']))!
    const copy = `entities/3/k/${uid('zweite-erika')}.yaml`
    const problems = validateRepo([...files(), { path: copy, text: erika.text }])
    expect(problems.map((p) => p.path)).toEqual([copy])
    expect(problems[0].issues.map((i) => i.message).join(' ')).toMatch(/is also used by entities\/3\/k\//)
  })

  it('finds the same person, organization or place made twice, and each one names the other', () => {
    const erika = files().find((f) => f.path === entryPath('person', EX['erika-mustermann']))!
    const copy = entryPath('person', uid('zweite-erika'))
    const text = erika.text.replace(`id: ${EX['erika-mustermann']}`, `id: ${uid('zweite-erika')}`).replace(/^name: .*$/m, (line) => line.toUpperCase().replace('NAME:', 'name:') + ' ')
    const problems = validateRepo([...files(), { path: copy, text }])
    expect(problems.map((p) => p.path).sort()).toEqual([erika.path, copy].sort())
    expect(problems[0].issues[0].message).toMatch(/exists more than once/)
  })

  it('finds a place made twice in different places when the names are alike and the address is the same', () => {
    const place = (name: string, address: string, parent?: string) => {
      const id = uid(name + address + (parent ?? ''))
      return { path: entryPath('place', id), text: `id: ${id}\ntype: place\nkind: building\nname:\n  - value: ${name}\naddress: ${address}\n${parent ? `parent:\n  - value: ${parent}\n` : ''}` }
    }
    const lonely = place('Grenzlandmuseum', 'Am Markt 4, 29493 Schnackenburg')
    const below = place('Grenzlandmuseum Schnackenburg', 'am markt 4,  29493 Schnackenburg', uid('am-markt'))
    const other = place('Grenzlandmuseum', 'Am Markt 5, 29493 Schnackenburg', uid('am-markt'))
    const found = validateRepo([lonely, below, other]).flatMap((p) => p.issues).filter((i) => /same place/.test(i.message))
    expect(found).toHaveLength(2)
    expect(validateRepo([lonely, other]).flatMap((p) => p.issues).filter((i) => /same place|more than once/.test(i.message))).toEqual([])
  })

  it('tells places apart by the place they lie in, and leaves events alone', () => {
    const place = (name: string, parent?: string) => ({ id: uid(name + (parent ?? '')), text: (id: string) => `id: ${id}\ntype: place\nkind: locality\nname:\n  - value: ${name}\n${parent ? `parent:\n  - value: ${parent}\n` : ''}` })
    const a = place('Marktplatz', uid('ort-a'))
    const b = place('Marktplatz', uid('ort-b'))
    const rows = [a, b].map((p) => ({ path: entryPath('place', p.id), text: p.text(p.id) }))
    const duplicates = (list: { path: string; text: string }[]) => validateRepo(list).flatMap((p) => p.issues).filter((i) => /exists more than once/.test(i.message))
    expect(duplicates(rows)).toEqual([])
    const same = place('Marktplatz', uid('ort-a')) // same name, same parent: the same id by construction, so give it another one
    const other = uid('marktplatz-doppelt')
    expect(duplicates([...rows, { path: entryPath('place', other), text: same.text(other) }])).toHaveLength(2)
  })

  it('refuses a file in our folders that is not the path of an entry, and leaves the rest of the repository alone', () => {
    const problems = validateRepo([
      ...files(),
      { path: 'entities/people/Erika.yml', text: '' },
      { path: 'contents/traditionen/.folder.yaml', text: 'title: X\n' },
      { path: 'entities/people/erika-mustermann.yaml', text: '' },
      { path: 'README.md', text: '# x' },
      { path: '.github/workflows/validate.yml', text: 'on: pull_request' },
    ])
    expect(problems.map((p) => p.path)).toEqual(['contents/traditionen/.folder.yaml', 'entities/people/erika-mustermann.yaml', 'entities/people/Erika.yml'])
    expect(problems.every((p) => p.issues.length === 1 && /not the path of an entry/.test(p.issues[0].message))).toBe(true)
  })

  it('wants the id as the file name and the folders from its last two characters', () => {
    const erika = files().find((f) => f.path === entryPath('person', EX['erika-mustermann']))!
    const other = `entities/x/y/${EX['erika-mustermann']}.yaml`
    const problems = validateRepo(files().filter((f) => f.path !== erika.path).concat({ path: other, text: erika.text }))
    expect(problems).toEqual([{ path: other, issues: [{ path: '/', message: `this belongs in ${entryPath('person', EX['erika-mustermann'])}` }] }])
  })
})

describe('validateRepo and the folders', () => {
  const folder = (name: string, parent?: string, of = 'content') => ({ id: uid(name), file: { path: entryPath('folder', uid(name)), text: `id: ${uid(name)}\ntype: folder\nof: ${of}\nname: ${name}\n${parent ? `parent: ${uid(parent)}\n` : ''}` } })

  it('lets a folder lie in a folder, and a content in it', () => {
    const [natur, radfahren] = [folder('natur'), folder('radfahren', 'natur')]
    const content = files().find((f) => f.path === entryPath('content', EX['osterfeuer-tradition']))!
    const moved = { ...content, text: content.text.replace(`parent: ${EX.traditionen}`, `parent: ${radfahren.id}`) }
    expect(validateRepo([...files().filter((f) => f.path !== content.path), moved, natur.file, radfahren.file])).toEqual([])
  })

  it('refuses a folder that lies in itself, directly or round a circle', () => {
    const a = folder('kreis-a', 'kreis-b'), b = folder('kreis-b', 'kreis-a'), self = folder('selbst', 'selbst')
    const problems = Object.fromEntries(validateRepo([...files(), a.file, b.file, self.file]).map((p) => [p.path, p.issues.map((i) => i.message)]))
    const message = ['an entry cannot lie in itself or in an entry that lies in it']
    expect(problems).toEqual({ [a.file.path]: message, [b.file.path]: message, [self.file.path]: message })
  })

  it('refuses a content in something that is not a folder, and entries in a folder that holds something else', () => {
    const content = files().find((f) => f.path === entryPath('content', EX['osterfeuer-tradition']))!
    const wrong = { ...content, text: content.text.replace(`parent: ${EX.traditionen}`, `parent: ${EX['erika-mustermann']}`) }
    expect(validateRepo([...files().filter((f) => f.path !== content.path), wrong])[0].issues[0].message).toMatch(/is a person; allowed here: folder/)
    const album = folder('album', undefined, 'object')
    const other = { ...content, text: content.text.replace(`parent: ${EX.traditionen}`, `parent: ${album.id}`) }
    expect(validateRepo([...files().filter((f) => f.path !== content.path), other, album.file])[0].issues[0].message).toMatch(/holds Objekte, not Inhalte/)
    const inside = folder('innen', 'album', 'content')
    expect(validateRepo([...files(), album.file, inside.file])[0].issues[0].message).toMatch(/holds Objekte, not Inhalte/)
  })
})

describe('validateRepo and the places', () => {
  /** A place: its name is its key, the id a ULID made from it; the parent is one id. */
  const place = (name: string, kind: string, parent?: string) => ({ id: uid(name), path: entryPath('place', uid(name)), text: `id: ${uid(name)}\ntype: place\nname:\n  - value: ${name}\nkind: ${kind}\n${kind === 'other' ? 'label: Ort im Freien\n' : ''}${parent ? `parent:\n  - value: ${uid(parent)}\n` : ''}` })
  const tree = [place('schnackenburg', 'locality'), place('gummern', 'locality', 'schnackenburg'), place('gummern-5', 'building', 'gummern'), place('am-markt', 'street', 'schnackenburg'), place('am-markt-3', 'building', 'am-markt'), place('badestelle', 'other', 'schnackenburg'), place('elberadweg', 'other')]
  const byName = (problems: { path: string; issues: { message: string }[] }[], names: string[]) => Object.fromEntries(problems.map((p) => [names.find((n) => p.path.includes(uid(n))) ?? p.path, p.issues.map((i) => i.message)]))

  it('accepts a locality in a locality, a street in it, a building in the street or directly in a locality, other places in a locality or alone', () => {
    expect(validateRepo([...files(), ...tree])).toEqual([])
  })

  it('names what is wrong: a street or building without a parent, a locality in a street, a street in a building, a building in a building', () => {
    const bad = [place('a-strasse', 'street'), place('haus-0', 'building'), place('ort-2', 'locality', 'am-markt'), place('strasse-3', 'street', 'am-markt-3'), place('haus-4', 'building', 'am-markt-3')]
    const problems = validateRepo([...files(), ...tree, ...bad])
    expect(byName(problems, ['a-strasse', 'haus-0', 'ort-2', 'strasse-3', 'haus-4'])).toEqual({
      'a-strasse': ['a street lies in a locality: it has no parent yet'],
      'haus-0': ['a building lies in a street, a square, a locality or grounds: it has no parent yet'],
      'ort-2': ['a locality lies in a locality, not in a street'],
      'strasse-3': ['a street lies in a locality, not in a building'],
      'haus-4': ['a building lies in a street, a square, a locality or grounds, not in a building'],
    })
  })

  it('knows bodies of water and bridges: in a locality or alone, nothing in them; a district is a locality with a rank', () => {
    const rank = (name: string, kind: string, subtype: string, parent: string) => ({ ...place(name, kind, parent), text: `id: ${uid(name)}\ntype: place\nname:\n  - value: ${name}\nkind: ${kind}\nsubtype: ${subtype}\nparent:\n  - value: ${uid(parent)}\n` })
    const good = [rank('ortsteil', 'locality', 'district', 'schnackenburg'), place('unterteil', 'locality', 'ortsteil'), place('strasse-o', 'street', 'ortsteil'), place('elbe', 'water'), place('see', 'water', 'gummern'), place('bruecke', 'crossing', 'ortsteil'), place('faehre', 'crossing'), place('friedhof', 'grounds', 'schnackenburg'), place('kapelle', 'building', 'friedhof')]
    expect(validateRepo([...files(), ...tree, ...good])).toEqual([])
    const bad = [rank('haus-mit-rang', 'building', 'village', 'schnackenburg'), place('haus-im-wasser', 'building', 'elbe'), place('haus-auf-bruecke', 'building', 'bruecke'), rank('strasse-mit-rang', 'street', 'village', 'schnackenburg')]
    expect(byName(validateRepo([...files(), ...tree, ...good, ...bad]), ['haus-im-wasser', 'haus-auf-bruecke', 'strasse-mit-rang', 'haus-mit-rang'])).toEqual({
      'haus-mit-rang': ['this kind of place has no subtype'],
      'haus-im-wasser': ['a building lies in a street, a square, a locality or grounds, not in a body of water'],
      'haus-auf-bruecke': ['a building lies in a street, a square, a locality or grounds, not in a bridge or ferry'],
      'strasse-mit-rang': ['this kind of place has no subtype'],
    })
  })

  it('names a parent that does not exist', () => {
    const lost = place('verloren', 'other', 'nirgendwo')
    const problems = byName(validateRepo([...files(), ...tree, lost]), ['verloren'])
    expect(problems.verloren).toEqual([`"${uid('nirgendwo')}" does not exist`])
  })

  it('refuses a place that lies in itself, directly or round a circle', () => {
    const circle = [place('selbst', 'locality', 'selbst'), place('kreis-a', 'locality', 'kreis-b'), place('kreis-b', 'locality', 'kreis-a')]
    const problems = byName(validateRepo([...files(), ...tree, ...circle]), ['selbst', 'kreis-a', 'kreis-b'])
    const message = ['an entry cannot lie in itself or in an entry that lies in it']
    expect(problems).toEqual({ selbst: message, 'kreis-a': message, 'kreis-b': message })
  })

  it('does not check places that have no kind, and takes one parent at a time', () => {
    const old = { path: entryPath('place', uid('alt')), text: `id: ${uid('alt')}\ntype: place\nname:\n  - value: Alt\nparent:\n  - value: ${uid('schnackenburg')}\n` }
    expect(validateRepo([...files(), ...tree, old])).toEqual([])
    const twoId = uid('zwei')
    const two = { path: entryPath('place', twoId), text: `id: ${twoId}\ntype: place\nname:\n  - value: Zwei\nkind: locality\nparent:\n  - value: ${uid('schnackenburg')}\n  - value: ${uid('gummern')}\n` }
    expect(validateRepo([...files(), ...tree, two])[0].issues.map((i) => i.path)).toEqual(['/parent/0', '/parent/1'])
    const moved = { ...two, text: two.text.replace(/\n$/, '\n    period: /1972\n') }
    expect(validateRepo([...files(), ...tree, moved])).toEqual([])
  })
})

describe('validateRepo and what is only incomplete', () => {
  const id = '01hf81wat0wdcc5wxfz659zn0z'
  const loose = { path: entryPath('object', id), text: `id: ${id}\ntype: object\nkind: image\nsubtype: photo\ntitle: Fährfest\nalt: Fährfest von oben\ncaption: Fährfest, 1960.\nmade_by:\n  - value: ${EX['erika-mustermann']}\nlicense: cc_by\ndate:\n  - value: 1964-12-12\n` }

  it('has no warning for an object without a folder: it lies at the top level', () => {
    const problems = validateRepo([...files(), loose])
    const issues = problems.find((p) => p.path === loose.path)?.issues ?? []
    expect(issues).toEqual([])
  })
})

describe('validateRepo and an address that does not fit its street', () => {
  const place = (name: string, extra: string) => ({ path: entryPath('place', uid(name)), text: `id: ${uid(name)}\ntype: place\nname:\n  - value: ${name}\n${extra}` })
  const tree = [place('schnackenburg', 'kind: locality\n'), { ...place('niedernstrasse', ''), text: `id: ${uid('niedernstrasse')}\ntype: place\nname:\n  - value: Niedernstraße\nkind: street\nparent:\n  - value: ${uid('schnackenburg')}\n` }]

  it('warns when the address names another street than the parent, and only warns', () => {
    const house = (address: string) => place('niedernstrasse-3', `kind: building\nparent:\n  - value: ${uid('niedernstrasse')}\naddress: ${address}\n`)
    const issues = (address: string) => validateRepo([...files(), ...tree, house(address)]).flatMap((p) => p.issues)
    expect(issues('Niedernstr. 3, 29493 Schnackenburg')).toEqual([])
    expect(issues('Alandstraße 7, 29493 Schnackenburg')).toEqual([{ path: '/address', message: 'the address names Alandstraße, but the building lies in Niedernstraße', warning: true }])
  })
})
