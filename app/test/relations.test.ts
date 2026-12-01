import { describe, expect, it } from 'vitest'
import { completeRelations, incomingRelations, makeEntry, makeStub, planRemoval, planRename, referrersOf, relationsOf, setValue, withRelation, type Entry } from '../src/logic.js'

const SEED: Record<string, string> = {
  'entities/places/schnackenburg.yaml': 'id: schnackenburg\ntype: place\nname: Schnackenburg\nkind: locality\n',
  'entities/organizations/stadtrat.yaml': 'id: stadtrat\ntype: organization\nname: Stadtrat\n',
  'entities/people/andreas-koch.yaml': 'id: andreas-koch\ntype: person\nname: Andreas Koch\nrelations:\n  - kind: mayor\n    with: schnackenburg\n    period: 2005/2012\n    sources: [chronik]\n  - kind: member\n    with: stadtrat\n    period: 1999/2005\n',
  'entities/people/irene-brade.yaml': 'id: irene-brade\ntype: person\nname: Irene Brade\nrelations:\n  - kind: mayor\n    with: schnackenburg\n    period: 2012/2022\n',
  'entities/events/osterfeuer.yaml': 'id: osterfeuer\ntype: organization\nname: Osterfeuer\nrelations:\n  - kind: seat\n    with: schnackenburg\n    period: /1970\n  - kind: seat\n    with: schnackenburg\n    period: 1971/\n',
  'contents/ort/chronik.yaml': 'id: chronik\ntype: content\ntitle: Chronik\nabout: [schnackenburg]\ntext:\n  body: |\n    Hallo.\n',
}
const all = (): Entry[] => Object.entries(SEED).map(([path, text]) => makeEntry(path, text, 'sha'))
const find = (entries: Entry[], path: string) => entries.find((e) => e.path === path)!
const none = () => false

describe('relations of an entry', () => {
  it('are read, entries without are skipped', () => {
    expect(relationsOf(find(all(), 'entities/people/andreas-koch.yaml')).map((r) => r.kind)).toEqual(['mayor', 'member'])
    expect(relationsOf(find(all(), 'entities/places/schnackenburg.yaml'))).toEqual([])
  })

  it('are found from the other side, by kind and then by when', () => {
    const found = incomingRelations('schnackenburg', all())
    expect(found.map((f) => `${f.relation.kind}:${f.from.data?.id}`)).toEqual(['mayor:andreas-koch', 'mayor:irene-brade', 'seat:osterfeuer', 'seat:osterfeuer'])
    expect(found.map((f) => f.relation.period)).toEqual(['2005/2012', '2012/2022', '/1970', '1971/'])
  })

  it('are found without reading the files, from the index: the entries that have one are known, their relations are read later', () => {
    const stub = makeStub({ path: 'entities/people/irene-brade.yaml', sha: 'x', id: 'irene-brade', type: 'person', title: 'Irene Brade', relates: ['schnackenburg'], refs: ['schnackenburg'] })
    expect(referrersOf('schnackenburg', [stub, find(all(), 'entities/places/schnackenburg.yaml')]).map((e) => e.path)).toEqual([stub.path])
    expect(incomingRelations('schnackenburg', [stub])).toEqual([])
  })

  it('are written in the entry, without anything else changing', () => {
    const koch = find(all(), 'entities/people/andreas-koch.yaml')
    const text = withRelation(koch, { kind: 'board_member', with: 'stadtrat', period: '2005/', note: '' })
    expect(text).toContain('name: Andreas Koch')
    expect(relationsOf(makeEntry(koch.path, text)).slice(0, 2)).toEqual(relationsOf(koch))
    expect(relationsOf(makeEntry(koch.path, text)).at(-1)).toEqual({ kind: 'board_member', with: 'stadtrat', period: '2005/' })
    expect(() => withRelation(koch, { kind: 'mayor' })).toThrow(/nicht vollständig/)
    expect(() => withRelation(koch, { role: '  ' })).toThrow(/nicht vollständig/)
  })

  it('leave out the rows that are not complete: no kind, a kind without what it needs, a kind that does not stand there', () => {
    const koch = find(all(), 'entities/people/andreas-koch.yaml')
    const rows = [{ kind: 'mayor', with: 'schnackenburg' }, { kind: 'mayor' }, {}, { role: '' }, { role: 'Küster' }, { kind: 'seat', with: 'schnackenburg' }]
    expect(completeRelations('person', rows)).toEqual([{ kind: 'mayor', with: 'schnackenburg' }, { role: 'Küster' }])
    expect(relationsOf(makeEntry(koch.path, setValue(koch, 'relations', 'relations', rows)))).toEqual([{ kind: 'mayor', with: 'schnackenburg' }, { role: 'Küster' }])
    expect(makeEntry(koch.path, setValue(koch, 'relations', 'relations', [{}])).data?.relations).toBeUndefined()
  })
})

describe('renaming', () => {
  it('follows the counterpart and the sources of the relations', () => {
    const entries = all()
    const place = find(entries, 'entities/places/schnackenburg.yaml')
    const renamed = makeEntry(place.path, place.text.replace('Schnackenburg', 'Schnackenburg Elbe'), place.sha, place.saved)
    const plan = planRename(renamed, entries.map((e) => (e === place ? renamed : e)), none)!
    expect(plan.moves[0].after.path).toBe('entities/places/schnackenburg-elbe.yaml')
    const koch = plan.rewrites.find((r) => r.before.path.endsWith('andreas-koch.yaml'))!
    expect(relationsOf(koch.after)[0]).toMatchObject({ kind: 'mayor', with: 'schnackenburg-elbe', period: '2005/2012', sources: ['chronik'] })
    expect(plan.rewrites.map((r) => r.before.path).sort()).toEqual(['contents/ort/chronik.yaml', 'entities/events/osterfeuer.yaml', 'entities/people/andreas-koch.yaml', 'entities/people/irene-brade.yaml'])
    expect(relationsOf(plan.rewrites.find((r) => r.before.path.endsWith('osterfeuer.yaml'))!.after).map((r) => r.with)).toEqual(['schnackenburg-elbe', 'schnackenburg-elbe'])
  })

  it('follows a source that is renamed', () => {
    const entries = all()
    const chronik = find(entries, 'contents/ort/chronik.yaml')
    const renamed = makeEntry(chronik.path, chronik.text.replace('Chronik', 'Ortschronik'), chronik.sha, chronik.saved)
    const plan = planRename(renamed, entries.map((e) => (e === chronik ? renamed : e)), none)!
    expect(relationsOf(plan.rewrites.find((r) => r.before.path.endsWith('andreas-koch.yaml'))!.after)[0].sources).toEqual(['ortschronik'])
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
    expect(relationsOf(changes.find((c) => c.before.path.endsWith('andreas-koch.yaml'))!.after)[0]).toEqual({ kind: 'mayor', with: 'schnackenburg', period: '2005/2012' })
  })
})
