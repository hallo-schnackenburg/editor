import { describe, expect, it } from 'vitest'
import { render } from 'svelte/server'
import Tree from '../src/Tree.svelte'
import { makeEntry } from '../src/logic.js'

const place = (id: string, name: string, kind: string, parent?: string) => makeEntry(`entities/places/${id}.yaml`, `id: ${id}\ntype: place\nname:\n  - value: ${name}\nkind: ${kind}\n${parent ? `parent: ${parent}\n` : ''}`)
const places = [
  place('schnackenburg', 'Schnackenburg', 'locality'),
  place('schnackenburg/am-markt', 'Am Markt', 'street', 'schnackenburg'),
  place('schnackenburg/am-markt/3', 'Am Markt 3', 'building', 'schnackenburg/am-markt'),
  place('schnackenburg/am-markt/10', 'Am Markt 10', 'building', 'schnackenburg/am-markt'),
  place('schnackenburg/elbstrasse', 'Elbstraße', 'street', 'schnackenburg'),
  place('gummern', 'Gummern', 'locality', 'schnackenburg'),
  place('gummern/5', 'Gummern 5', 'building', 'gummern'),
  place('elberadweg', 'Elberadweg', 'other'),
]

/** What the tree shows as rows: indentation by depth, the text, the class of the row. A search opens all folders. */
function rows(filter: string, entries = places): string[] {
  const { body } = render(Tree, { props: { entries, filter, onselect: () => {} } })
  const row = /<button class="(\w+)[^"]*"[^>]*style="padding-left: (\d+)px;"[^>]*>(.*?)<\/button>(.*?)<\/div>/g
  return [...body.matchAll(row)].map((m) => `${' '.repeat((Number(m[2]) - 20) / 14)}${`${m[3].replace(/<[^>]+>/g, ' ')} ${/class="num[^"]*"[^>]*>(\d+)/.exec(m[4])?.[1] ?? ''}`.replace(/\s+/g, ' ').trim()}`)
}

/** The contexts the "+" buttons hand over, by the title of the row: render with a collector that is called for every button. */
function contexts(filter: string): Record<string, unknown> {
  const { body } = render(Tree, { props: { entries: places, filter, onselect: () => {}, oncreate: () => {} } })
  return Object.fromEntries([...body.matchAll(/title="Neu: ([^"]*)"/g)].map((m) => [m[1], true]))
}

describe('files that cannot be read', () => {
  it('are listed last under "Defekt" by their file name', () => {
    const bad = makeEntry('contents/y/p/01m9dx8b85h4ty1bfww1fjk1yp.yaml', 'id: a\nid: b\n')
    const body = render(Tree, { props: { entries: [...places, bad], filter: '', onselect: () => {} } }).body
    expect(body).toContain('Defekt')
    const open = render(Tree, { props: { entries: [...places, bad], filter: 'yp', onselect: () => {} } }).body
    expect(open).toContain('01m9dx8b85h4ty1bfww1fjk1yp.yaml')
    expect(render(Tree, { props: { entries: places, filter: '', onselect: () => {} } }).body).not.toContain('Defekt')
  })
})

describe('the tree of folders', () => {
  it('shows the places by their parents: Gummern lies in Schnackenburg, whatever its file', () => {
    // "e" is in the id of every place here (and a search opens all folders). Places with others in them and the others are in name order.
    expect(rows('e')).toEqual([
      'Entitäten 8',
      ' Orte 8',
      '  Elberadweg',
      '  Schnackenburg 6',
      '   Am Markt 2',
      '    Nr. 3',
      '    Nr. 10',
      '   Elbstraße',
      '   Gummern 1',
      '    Nr. 5',
    ])
  })

  it('shows what is found with the places it lies in', () => {
    expect(rows('Elbstraße')).toEqual(['Entitäten 2', ' Orte 2', '  Schnackenburg 1', '   Elbstraße'])
  })

  it('keeps an entry beside a folder out of the list of its parent', () => {
    // schnackenburg.yaml is not listed in "Orte" as well as being the folder "Schnackenburg".
    expect(rows('e').filter((r) => r.trim().startsWith('Schnackenburg'))).toHaveLength(1)
  })

  it('has a plus at every folder and at every place that could hold others, and at "Orte" (for localities), but not at "Entitäten"', () => {
    // Orte (a new locality), Gummern, Schnackenburg, Am Markt (a folder with an entry), Elbstraße (a street without houses: no folder yet).
    expect(Object.keys(contexts('e')).sort()).toEqual(['Am Markt', 'Elbstraße', 'Gummern', 'Orte', 'Schnackenburg'].sort())
    })
})
