import { describe, expect, it } from 'vitest'
import { completeRelations, incomingRelations, makeEntry, makeStub, onlyRelates, planRemoval, referrersOf, relationsOf, setValue, usedTexts, withRelation, type Entry } from '../src/logic.js'
import { PATH } from './ids.js'

const SEED: Record<string, string> = {
  'entities/places/schnackenburg.yaml': 'id: schnackenburg\ntype: place\nname:\n  - value: Schnackenburg\nkind: locality\n',
  'entities/organizations/stadtrat.yaml': 'id: stadtrat\ntype: organization\nname:\n  - value: Stadtrat\n',
  'entities/people/andreas-koch.yaml': 'id: andreas-koch\ntype: person\nname:\n  - value: Andreas Koch\nrelations:\n  - kind: function\n    name: mayor\n    with: schnackenburg\n    period: 2005/2012\n    sources: [chronik]\n  - kind: member\n    with: stadtrat\n    period: 1999/2005\nsources:\n  chronik:\n    entry: chronik\n',
  'entities/people/irene-brade.yaml': 'id: irene-brade\ntype: person\nname:\n  - value: Irene Brade\nrelations:\n  - kind: function\n    name: mayor\n    with: schnackenburg\n    period: 2012/2022\n',
  [PATH.osterfeuer]: 'id: osterfeuer\ntype: organization\nname:\n  - value: Osterfeuer\nseat:\n  - value: schnackenburg\n    period: 1971/..\n  - value: schnackenburg\n    period: /1970\n',
  'contents/ort/chronik.yaml': 'id: chronik\ntype: content\ntitle: Chronik\nabout: [{ value: schnackenburg }]\ntext:\n  body: |\n    Hallo.\n',
}
const all = (): Entry[] => Object.entries(SEED).map(([path, text]) => makeEntry(path, text, 'sha'))
const find = (entries: Entry[], path: string) => entries.find((e) => e.path === path)!
const none = () => false

describe('relations of an entry', () => {
  it('are read, entries without are skipped', () => {
    expect(relationsOf(find(all(), 'entities/people/andreas-koch.yaml')).map((r) => r.kind)).toEqual(['function', 'member'])
    expect(relationsOf(find(all(), 'entities/places/schnackenburg.yaml'))).toEqual([])
  })

  it('are found from the other side, by what they are and then by when', () => {
    const entries = all()
    const found = incomingRelations(find(entries, 'entities/places/schnackenburg.yaml'), entries)
    expect(found.map((f) => `${f.relation?.label} ${f.from.data?.id} ${f.relation?.period}`)).toEqual(['Bürgermeister:in andreas-koch 2005/2012', 'Bürgermeister:in irene-brade 2012/2022', 'Sitz von osterfeuer /1970', 'Sitz von osterfeuer 1971/..'])
  })

  it('are found without reading the files, from the index: the entries that have one are known, their relations are read later', () => {
    const stub = makeStub({ path: 'entities/people/irene-brade.yaml', sha: 'x', id: 'irene-brade', type: 'person', title: 'Irene Brade', relates: ['schnackenburg'], refs: ['schnackenburg'] })
    const place = find(all(), 'entities/places/schnackenburg.yaml')
    expect(referrersOf('schnackenburg', [stub, place]).map((e) => e.path)).toEqual([stub.path])
    expect(incomingRelations(place, [stub, place])).toEqual([{ from: stub }])
  })

  it('are no reference besides, unless the entry refers to it in another field too', () => {
    const entries = all()
    expect(onlyRelates(find(entries, 'entities/people/andreas-koch.yaml'), 'schnackenburg')).toBe(true)
    expect(onlyRelates(find(entries, PATH.osterfeuer), 'schnackenburg')).toBe(true)
    expect(onlyRelates(find(entries, 'contents/ort/chronik.yaml'), 'schnackenburg')).toBe(false)
    const both = makeEntry('entities/people/x.yaml', 'id: x\ntype: person\nname:\n  - value: X\nborn_in: [{ value: schnackenburg }]\nresidence: [{ value: schnackenburg }]\n')
    expect(onlyRelates(both, 'schnackenburg')).toBe(false)
  })

  it('offer the names that are no known ones again, with their kind', () => {
    const own = makeEntry('entities/people/x.yaml', 'id: x\ntype: person\nname:\n  - value: X\nrelations:\n  - kind: function\n    name: Küster\n    with: stadtrat\n  - kind: function\n    name: mayor\n    with: stadtrat\n')
    const stub = makeStub({ path: 'entities/people/y.yaml', sha: 'x', id: 'y', type: 'person', title: 'Y', relation_names: ['other:Freund'] })
    expect(usedTexts([own, stub], 'relation_names')).toEqual(['function:Küster', 'other:Freund'])
  })

  it('are written in the entry, without anything else changing', () => {
    const koch = find(all(), 'entities/people/andreas-koch.yaml')
    const text = withRelation(koch, { kind: 'function', name: 'Vorsitzender', with: 'stadtrat', period: '2005/', note: '' })
    expect(text).toContain('- value: Andreas Koch')
    expect(relationsOf(makeEntry(koch.path, text)).slice(0, 2)).toEqual(relationsOf(koch))
    expect(relationsOf(makeEntry(koch.path, text)).at(-1)).toEqual({ kind: 'function', name: 'chair', with: 'stadtrat', period: '2005/' })
    expect(() => withRelation(koch, { kind: 'function', name: 'mayor' })).toThrow(/nicht vollständig/)
    expect(() => withRelation(koch, { kind: 'other', name: '  ', with: 'stadtrat' })).toThrow(/nicht vollständig/)
  })

  it('leave out the rows that are not complete: no kind, a kind without what it needs, a kind that does not stand there', () => {
    const koch = find(all(), 'entities/people/andreas-koch.yaml')
    const rows = [{ kind: 'function', name: 'Bürgermeisterin', with: 'schnackenburg' }, { kind: 'function', name: 'mayor' }, {}, { kind: 'function', with: 'schnackenburg' }, { kind: 'other', name: 'Küster', with: 'schnackenburg' }, { kind: 'member', with: 'stadtrat' }, { kind: 'reference', name: 'shows', with: 'schnackenburg' }]
    expect(completeRelations('person', rows)).toEqual([{ kind: 'function', name: 'mayor', with: 'schnackenburg' }, { kind: 'other', name: 'Küster', with: 'schnackenburg' }, { kind: 'member', with: 'stadtrat' }])
    expect(relationsOf(makeEntry(koch.path, setValue(koch, 'relations', 'relations', rows)))).toEqual([{ kind: 'function', name: 'mayor', with: 'schnackenburg' }, { kind: 'other', name: 'Küster', with: 'schnackenburg' }, { kind: 'member', with: 'stadtrat' }])
    expect(makeEntry(koch.path, setValue(koch, 'relations', 'relations', [{}])).data?.relations).toBeUndefined()
  })
})

describe('deleting', () => {
  it('takes the relations with the entry out', () => {
    const entries = all()
    const changes = planRemoval(find(entries, 'entities/places/schnackenburg.yaml'), entries)
    const koch = changes.find((c) => c.before.path.endsWith('andreas-koch.yaml'))!
    expect(relationsOf(koch.after)).toEqual([{ kind: 'member', with: 'stadtrat', period: '1999/2005' }])
    expect(changes.find((c) => c.before.path.endsWith('irene-brade.yaml'))!.after.data?.relations).toBeUndefined()
  })

  it('takes a deleted source out of the relations', () => {
    const entries = all()
    const changes = planRemoval(find(entries, 'contents/ort/chronik.yaml'), entries)
    const koch = changes.find((c) => c.before.path.endsWith('andreas-koch.yaml'))!.after
    expect(koch.data?.sources).toBeUndefined()
    expect(relationsOf(koch)[0]).toEqual({ kind: 'function', name: 'mayor', with: 'schnackenburg', period: '2005/2012' })
  })
})
