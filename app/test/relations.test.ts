import { describe, expect, it } from 'vitest'
import { completeRelations, incomingRelations, makeEntry, makeStub, planRemoval, referrersOf, relationsOf, setValue, withRelation, type Entry } from '../src/logic.js'
import { PATH } from './ids.js'

const SEED: Record<string, string> = {
  'entities/places/schnackenburg.yaml': 'id: schnackenburg\ntype: place\nname:\n  - value: Schnackenburg\nkind: locality\n',
  'entities/organizations/stadtrat.yaml': 'id: stadtrat\ntype: organization\nname:\n  - value: Stadtrat\n',
  'entities/people/andreas-koch.yaml': 'id: andreas-koch\ntype: person\nname:\n  - value: Andreas Koch\nrelations:\n  - kind: office\n    name: Bürgermeister\n    with: schnackenburg\n    period: 2005/2012\n    sources: [chronik]\n  - kind: member\n    with: stadtrat\n    period: 1999/2005\nsources:\n  chronik:\n    entry: chronik\n',
  'entities/people/irene-brade.yaml': 'id: irene-brade\ntype: person\nname:\n  - value: Irene Brade\nrelations:\n  - kind: office\n    name: Bürgermeister\n    with: schnackenburg\n    period: 2012/2022\n',
  [PATH.osterfeuer]: 'id: osterfeuer\ntype: organization\nname:\n  - value: Osterfeuer\nrelations:\n  - kind: seat\n    with: schnackenburg\n    period: /1970\n  - kind: seat\n    with: schnackenburg\n    period: 1971/\n',
  'contents/ort/chronik.yaml': 'id: chronik\ntype: content\ntitle: Chronik\nabout: [{ value: schnackenburg }]\ntext:\n  body: |\n    Hallo.\n',
}
const all = (): Entry[] => Object.entries(SEED).map(([path, text]) => makeEntry(path, text, 'sha'))
const find = (entries: Entry[], path: string) => entries.find((e) => e.path === path)!
const none = () => false

describe('relations of an entry', () => {
  it('are read, entries without are skipped', () => {
    expect(relationsOf(find(all(), 'entities/people/andreas-koch.yaml')).map((r) => r.kind)).toEqual(['office', 'member'])
    expect(relationsOf(find(all(), 'entities/places/schnackenburg.yaml'))).toEqual([])
  })

  it('are found from the other side, by kind and then by when', () => {
    const found = incomingRelations('schnackenburg', all())
    expect(found.map((f) => `${f.relation.kind}:${f.from.data?.id}`)).toEqual(['office:andreas-koch', 'office:irene-brade', 'seat:osterfeuer', 'seat:osterfeuer'])
    expect(found.map((f) => f.relation.period)).toEqual(['2005/2012', '2012/2022', '/1970', '1971/'])
  })

  it('are found without reading the files, from the index: the entries that have one are known, their relations are read later', () => {
    const stub = makeStub({ path: 'entities/people/irene-brade.yaml', sha: 'x', id: 'irene-brade', type: 'person', title: 'Irene Brade', relates: ['schnackenburg'], refs: ['schnackenburg'] })
    expect(referrersOf('schnackenburg', [stub, find(all(), 'entities/places/schnackenburg.yaml')]).map((e) => e.path)).toEqual([stub.path])
    expect(incomingRelations('schnackenburg', [stub])).toEqual([])
  })

  it('are written in the entry, without anything else changing', () => {
    const koch = find(all(), 'entities/people/andreas-koch.yaml')
    const text = withRelation(koch, { kind: 'founder', with: 'stadtrat', period: '2005/', note: '' })
    expect(text).toContain('- value: Andreas Koch')
    expect(relationsOf(makeEntry(koch.path, text)).slice(0, 2)).toEqual(relationsOf(koch))
    expect(relationsOf(makeEntry(koch.path, text)).at(-1)).toEqual({ kind: 'founder', with: 'stadtrat', period: '2005/' })
    expect(() => withRelation(koch, { kind: 'office', name: 'Bürgermeister' })).toThrow(/nicht vollständig/)
    expect(() => withRelation(koch, { role: '  ' })).toThrow(/nicht vollständig/)
  })

  it('leave out the rows that are not complete: no kind, a kind without what it needs, a kind that does not stand there', () => {
    const koch = find(all(), 'entities/people/andreas-koch.yaml')
    const rows = [{ kind: 'office', name: 'Bürgermeister', with: 'schnackenburg' }, { kind: 'office', name: 'Bürgermeister' }, {}, { role: '' }, { role: 'Küster' }, { kind: 'seat', with: 'schnackenburg' }]
    expect(completeRelations('person', rows)).toEqual([{ kind: 'office', name: 'Bürgermeister', with: 'schnackenburg' }, { role: 'Küster' }])
    expect(relationsOf(makeEntry(koch.path, setValue(koch, 'relations', 'relations', rows)))).toEqual([{ kind: 'office', name: 'Bürgermeister', with: 'schnackenburg' }, { role: 'Küster' }])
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
    expect(relationsOf(koch)[0]).toEqual({ kind: 'office', name: 'Bürgermeister', with: 'schnackenburg', period: '2005/2012' })
  })
})
