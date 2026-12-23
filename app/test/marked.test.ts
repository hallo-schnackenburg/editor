import { describe, expect, it } from 'vitest'
import { confirmed, edited, parseMarked, piecesOf, replaced, stopsOf, writeMarked } from '../src/marked.js'

const show = (raw: string) => piecesOf(parseMarked(raw)).map((p) => (p.kind ? `<${p.kind}:${p.text}>` : p.text)).join('')
const edit = (raw: string, change: (text: string) => string) => {
  const before = parseMarked(raw)
  return writeMarked(edited(before, change(before.text)))
}

describe('the marks of a transcript', () => {
  it('are taken out of the text and put back the same', () => {
    for (const raw of ['', 'Eins', 'Eins [?] zwei', '## Nachricht\nLiebe [?Lieber] Anna, [?]\n\nund [...] so\n\n## Adresse\nFrau „Floegel“ [?Flögel]', '(ca. [?] 1920)', '\nEins\n', '## A\n## B\nc [?]']) expect(writeMarked(parseMarked(raw))).toBe(raw)
  })
  it('are on the word without its punctuation', () => {
    expect(show('## Nachricht\nLiebe „Anna“, [?Anne] geht [...] heim')).toBe('<area:Nachricht>\nLiebe „<doubt:Anna>“, geht <gap:[...]> heim')
    expect(show('- [?] da')).toBe('<doubt:-> da')
    expect(show('Eins[?], zwei')).toBe('<doubt:Eins>, zwei')
  })
  it('lead to the places to look at, in order', () => {
    expect(stopsOf(parseMarked('Eins [?eine] und [...] drei [?]'))).toEqual([{ from: 0, to: 4, gap: false, other: 'eine' }, { from: 9, to: 14, gap: true }, { from: 15, to: 19, gap: false }])
  })
})

describe('a change by hand', () => {
  const raw = '## Kopf\nEins [?] zwei drei, [?] vier'
  it('makes the word certain that was changed, and moves the others', () => {
    expect(edit(raw, (t) => t.replace('Eins', 'Einst'))).toBe('## Kopf\nEinst zwei drei, [?] vier')
    expect(edit(raw, (t) => t.replace('Eins', 'Heins'))).toBe('## Kopf\nHeins zwei drei, [?] vier')
    expect(edit(raw, (t) => t.replace('drei', 'x'))).toBe('## Kopf\nEins [?] zwei x, vier')
    expect(edit(raw, (t) => t.replace('Eins ', ''))).toBe('## Kopf\nzwei drei, [?] vier')
  })
  it('leaves the doubt when only something beside the word changes', () => {
    expect(edit(raw, (t) => t.replace('Eins', 'Eins,'))).toBe('## Kopf\nEins, [?] zwei drei, [?] vier')
    expect(edit(raw, (t) => t.replace('Eins', '„Eins'))).toBe('## Kopf\n„Eins [?] zwei drei, [?] vier')
    expect(edit(raw, (t) => t.replace('zwei', 'zwei und'))).toBe('## Kopf\nEins [?] zwei und drei, [?] vier')
    expect(edit(raw, (t) => t.replace('Eins ', 'Eins\n'))).toBe('## Kopf\nEins [?]\nzwei drei, [?] vier')
  })
  it('makes it certain when two words grow together', () => {
    expect(edit(raw, (t) => t.replace('zwei drei', 'zweidrei'))).toBe('## Kopf\nEins [?] zweidrei, vier')
    expect(edit(raw, (t) => t.replace('Eins zwei', 'Einszwei'))).toBe('## Kopf\nEinszwei drei, [?] vier')
  })
  it('keeps the name of an area while it is changed, and drops it with its line', () => {
    expect(edit(raw, (t) => t.replace('Kopf', 'Briefkopf'))).toBe('## Briefkopf\nEins [?] zwei drei, [?] vier')
    expect(edit(raw, (t) => t.replace('Kopf', 'Kopf 2'))).toBe('## Kopf 2\nEins [?] zwei drei, [?] vier')
    expect(edit(raw, (t) => t.replace('Kopf', 'Rand'))).toBe('## Rand\nEins [?] zwei drei, [?] vier')
    expect(edit(raw, (t) => t.replace('Kopf\n', ''))).toBe('Eins [?] zwei drei, [?] vier')
    expect(edit('Eins\n\n## Zwei\ndrei', (t) => `vor\n${t}`)).toBe('vor\nEins\n\n## Zwei\ndrei')
    expect(edit('Eins\n## Zwei\ndrei', (t) => t.replace('\nZwei', 'Zwei'))).toBe('EinsZwei\ndrei')
    expect(edit('Eins\n## Zwei\ndrei', (t) => t.replace('Eins\n', 'Eins\nmehr\n'))).toBe('Eins\nmehr\n## Zwei\ndrei')
  })
})

it('a place is replaced or confirmed', () => {
  const marked = parseMarked('Eins [?eine], zwei [?]')
  expect(writeMarked(replaced(marked, 0, 4, 'eine andere'))).toBe('eine andere, zwei [?]')
  expect(writeMarked(confirmed(marked, 0, 4))).toBe('Eins, zwei [?]')
  expect(writeMarked(confirmed(marked, 0, 10))).toBe('Eins, zwei')
})
