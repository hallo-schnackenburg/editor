import { describe, expect, it } from 'vitest'
import { dropRefs, mergeTrees } from '../src/yaml/merge-tree.js'

const id = (c: string) => `01${c.repeat(24)}`
const [EVENT, PAGE, OTHER] = [id('a'), id('b'), id('c')]
const pathOf = (i: string, type: 'entities' | 'contents') => `${type}/${i[2]}/${i[3]}/${i}.yaml`

const event = `id: ${EVENT}\ntype: event\nname:\n  - value: Aktion\n`
const page = (about: string[], extra = '') => `id: ${PAGE}\ntype: content\ntitle: Seite\nabout:\n${about.map((a) => `  - ${a}`).join('\n')}\n${extra}`
const E = pathOf(EVENT, 'entities')
const P = pathOf(PAGE, 'contents')

describe('mergeTrees', () => {
  it('takes what only the base branch changed, and keeps what only the branch changed', () => {
    const base = page([OTHER, EVENT])
    const merged = mergeTrees({ base: { [P]: base }, mine: { [P]: base.replace('Seite', 'Meine') }, theirs: { [P]: base.replace('type: content', 'type: content\npublished: 2025-01-01') } })
    expect(merged.conflicts).toEqual([])
    expect(merged.writes).toHaveLength(1)
    expect(merged.writes[0].text).toContain('title: Meine')
    expect(merged.writes[0].text).toContain('published')
  })

  it('does not take a file that only changed its layout', () => {
    const base = `id: ${PAGE}\ntype: content\ntitle: Seite\nabout: [{ value: ${OTHER} }, { value: ${EVENT} }]\n`
    const mine = page([OTHER])
    const theirs = `id: ${PAGE}\ntype: content\ntitle: Seite\nabout:\n  [\n    { value: ${OTHER} },\n    { value: ${EVENT} }\n  ]\n`
    const merged = mergeTrees({ base: { [P]: base, [E]: event }, mine: { [P]: mine }, theirs: { [P]: theirs, [E]: event } })
    expect(merged.writes).toEqual([])
    expect(merged.conflicts).toEqual([])
  })

  it('puts lists of ids together: what either side took out is out, what either side added is in', () => {
    const base = page([OTHER, EVENT])
    const mine = page([OTHER, PAGE.replace(/b/g, 'd')])
    const theirs = page([EVENT, id('e')])
    const merged = mergeTrees({ base: { [P]: base }, mine: { [P]: mine }, theirs: { [P]: theirs } })
    expect(merged.conflicts).toEqual([])
    const text = merged.writes[0]?.text ?? mine
    expect(text).toContain(id('e'))
    expect(text).toContain(id('d'))
    expect(text).not.toContain(OTHER)
    expect(text).not.toContain(EVENT)
  })

  it('reports a field that both changed differently, and takes the other side on request', () => {
    const base = page([OTHER])
    const mine = base.replace('Seite', 'Meine')
    const theirs = base.replace('Seite', 'Ihre')
    const open = mergeTrees({ base: { [P]: base }, mine: { [P]: mine }, theirs: { [P]: theirs } })
    expect(open.conflicts).toMatchObject([{ path: P, key: `${P}#title`, field: 'title', name: 'Meine', mine: 'Meine', theirs: 'Ihre' }])
    const take = mergeTrees({ base: { [P]: base }, mine: { [P]: mine }, theirs: { [P]: theirs } }, { [`${P}#title`]: 'theirs' })
    expect(take.conflicts).toEqual([])
    expect(take.writes[0].text).toContain('title: Ihre')
    const keep = mergeTrees({ base: { [P]: base }, mine: { [P]: mine }, theirs: { [P]: theirs } }, { [`${P}#title`]: 'mine' })
    expect(keep.conflicts).toEqual([])
    expect(keep.writes).toEqual([])
  })

  it('takes out the references to an entry that the branch deleted and the base branch still uses', () => {
    const base = page([OTHER, EVENT])
    const theirs = page([OTHER, EVENT], 'published: 2025-04-29\n')
    const merged = mergeTrees({ base: { [E]: event, [P]: base }, mine: { [P]: base }, theirs: { [E]: event, [P]: theirs } })
    // mine did not delete here: both stay
    expect(merged.removals).toEqual([])
    const deleted = mergeTrees({ base: { [E]: event, [P]: base }, mine: { [E]: undefined, [P]: base }, theirs: { [E]: event, [P]: theirs } })
    expect(deleted.removals).toEqual([])
    expect(deleted.writes).toHaveLength(1)
    expect(deleted.writes[0].path).toBe(P)
    expect(deleted.writes[0].text).toContain('published')
    expect(deleted.writes[0].text).not.toContain(EVENT)
    expect(deleted.cleaned).toBe(1)
  })

  it('removes an entry that the base branch deleted, and the references to it', () => {
    const base = page([OTHER, EVENT])
    const merged = mergeTrees({ base: { [E]: event, [P]: base }, mine: { [E]: event, [P]: base.replace('Seite', 'Meine') }, theirs: { [E]: undefined, [P]: base } })
    expect(merged.removals).toEqual([E])
    expect(merged.writes).toHaveLength(1)
    expect(merged.writes[0].text).toContain('title: Meine')
    expect(merged.writes[0].text).not.toContain(EVENT)
  })

  it('asks when one side deleted an entry the other changed', () => {
    const changed = event.replace('Aktion', 'Aktion 2')
    const merged = mergeTrees({ base: { [E]: event }, mine: { [E]: undefined }, theirs: { [E]: changed } })
    expect(merged.conflicts).toMatchObject([{ path: E, key: `${E}#`, name: 'Aktion 2' }])
    expect(merged.conflicts[0].field).toBeUndefined()
    const take = mergeTrees({ base: { [E]: event }, mine: { [E]: undefined }, theirs: { [E]: changed } }, { [`${E}#`]: 'theirs' })
    expect(take.writes).toEqual([{ path: E, text: changed }])
    const keep = mergeTrees({ base: { [E]: event }, mine: { [E]: undefined }, theirs: { [E]: changed } }, { [`${E}#`]: 'mine' })
    expect(keep.writes).toEqual([])
    expect(keep.removals).toEqual([])
  })

  it('ignores files that are no entries', () => {
    const merged = mergeTrees({ base: { 'README.md': 'a' }, mine: { 'README.md': 'b' }, theirs: { 'README.md': 'c' } })
    expect(merged).toEqual({ writes: [], removals: [], conflicts: [], cleaned: 0 })
  })
})

describe('dropRefs', () => {
  it('takes ids out of lists, single references and relations', () => {
    const text = `id: ${PAGE}\ntype: content\ntitle: Seite\nabout: [{ value: ${EVENT} }, { value: ${OTHER} }]\n`
    expect(dropRefs(text, new Set([EVENT]))).toContain(OTHER)
    expect(dropRefs(text, new Set([EVENT]))).not.toContain(EVENT)
    expect(dropRefs(text, new Set([id('z')]))).toBe(text)
  })
})

