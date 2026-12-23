import { describe, expect, it } from 'vitest'
import { fieldChanges } from '../src/diff.js'
import { freeTextsIn, issueText, issuesOf, makeEntry, makeStub, setValue, usedTexts, withText, type Entry } from '../src/logic.js'

const id = (name: string) => `01m9${name.padEnd(22, 'x').replace(/[ilou]/g, 'z')}`
const entry = (type: string, own: string, name: string, extra = ''): Entry => makeEntry(`entities/${own.slice(-2, -1)}/${own.slice(-1)}/${own}.yaml`, `id: ${own}\ntype: ${type}\nname:\n  - value: ${name}\n${extra}`, 'sha')
const anna = entry('person', id('anna'), 'Anna')
const after = (value: unknown) => withText(anna, setValue(anna, 'other', 'statements', value))

describe('statements without a field', () => {
  it('are written without empty rows and parts, and the field goes with the last one', () => {
    expect(after([{ label: 'Konfession', value: 'evangelisch', note: ' ' }, {}]).data?.other).toEqual([{ label: 'Konfession', value: 'evangelisch' }])
    expect(after([{}]).data).not.toHaveProperty('other')
  })

  it('that are half there stay, and the form says what is missing', () => {
    const half = after([{ value: 'evangelisch' }, { label: 'Beruf' }])
    expect(half.data?.other).toEqual([{ value: 'evangelisch' }, { label: 'Beruf' }])
    expect(issuesOf(half, [half]).map((i) => issueText(i.message))).toEqual(['Die Bezeichnung fehlt', 'Der Wert fehlt'])
  })

  it('read as words in the changes', () => {
    const text = after([{ label: 'Konfession', value: 'evangelisch', period: '1950' }]).text
    expect(fieldChanges(anna.text, text)).toEqual([expect.objectContaining({ label: 'Weitere Angaben', list: [{ kind: 'add', text: 'Konfession: evangelisch · 1950' }] })])
  })
})

describe('the free texts of the entries', () => {
  const list = [
    entry('organization', id('gilde'), 'Gilde', `  - value: SG\n    kind: other\n    label: Kurzname\nrelations:\n  - kind: other\n    name: Betrieben von\n    with: ${id('anna')}\n`),
    entry('person', id('karl'), 'Karl', `other:\n  - label: Konfession\n    value: a\n  - label: Konfession\n    value: b\n    period: /1950\nrelations:\n  - kind: function\n    name: mayor\n    with: ${id('gilde')}\n  - kind: function\n    name: Küster\n    with: ${id('gilde')}\n`),
    entry('place', id('blick'), 'Elbblick', 'kind: other\nlabel: Aussichtspunkt\n'),
    entry('place', id('haus'), 'Haus', 'kind: building\nuse:\n  - value: other\n    label: Zollhaus\n  - value: museum\n'),
    makeStub({ path: 'entities/a/b/x.yaml', sha: 'x', id: 'x', type: 'organization', title: 'Amt', name_labels: ['Kurzname'], other_labels: ['Konfession'] }),
  ]
  const said = (rows: { text: string; where: string; entries: Entry[] }[]) => rows.map((r) => [r.text, r.where, r.entries.length])

  it('are counted by entries, the most frequent first, also of those not read; what the catalog knows is not among them', () => {
    const { labels, types } = freeTextsIn(list)
    expect(said(labels)).toEqual([['Konfession', 'Weitere Angabe', 2], ['Kurzname', 'Name', 2], ['Betrieben von', 'Relation · Frei', 1], ['Küster', 'Relation · Funktion', 1]])
    expect(said(types)).toEqual([['Aussichtspunkt', 'Ort', 1], ['Zollhaus', 'Nutzung', 1]])
    expect(labels[1].entries.map((e) => e.path)).toEqual(['entities/a/b/x.yaml', list[0].path])
  })

  it('are offered again', () => {
    expect(usedTexts(list, 'other_labels')).toEqual(['Konfession'])
  })
})

describe('the occupation of a person', () => {
  it('is written as a text, offered again, and is no free name to be cleared', () => {
    const fisher = withText(anna, setValue(anna, 'occupation', 'values', [{ value: ' Fischerin ' }, { value: '' }]))
    expect(fisher.data?.occupation).toEqual([{ value: 'Fischerin' }])
    const stub = makeStub({ path: 'entities/a/b/y.yaml', sha: 'x', id: 'y', type: 'person', title: 'Y', occupations: ['Schmied'] })
    expect(usedTexts([fisher, stub], 'occupations')).toEqual(['Fischerin', 'Schmied'])
    expect(freeTextsIn([fisher, stub])).toEqual({ labels: [], types: [] })
    expect(fieldChanges(anna.text, fisher.text)).toMatchObject([{ label: 'Beruf' }])
  })
})
