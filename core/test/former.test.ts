import { describe, expect, it } from 'vitest'
import { checkRefs, entryPath, indexEntry, refsOf, validateEntryYaml } from '../src/index.js'
import { uid } from './fixtures.js'

const [hafen, kai, verein, anna, kran, nowhere] = ['hafen', 'kai', 'verein', 'anna', 'kran', 'gibts-nicht'].map(uid)
const lookup = (id: string) => ({ [hafen]: { type: 'place' }, [kai]: { type: 'place' }, [verein]: { type: 'organization' }, [anna]: { type: 'person' } } as Record<string, { type: string }>)[id]

const thing = (extra: string) => `id: ${kran}\ntype: thing\nname:\n  - value: Kran\n${extra}`

describe('former places and owners', () => {
  it('are lists of a counterpart with an optional period', () => {
    expect(validateEntryYaml(thing(`former_places:\n  - with: ${hafen}\n    period: 1950/1990\n  - with: ${kai}\nformer_owners:\n  - with: ${verein}\n    period: /1980\n`))).toEqual([])
    expect(validateEntryYaml(thing('former_places:\n  - period: 1950/1990\n'))).not.toEqual([])
    expect(validateEntryYaml(thing(`former_places:\n  - with: ${hafen}\n    nope: 1\n`))).not.toEqual([])
  })

  it('refer to entries of the right type', () => {
    const entry = { id: kran, type: 'thing', name: [{ value: 'Kran' }], former_places: [{ with: hafen }], former_owners: [{ with: anna }, { with: hafen }, { with: nowhere }] }
    expect(checkRefs(entry, lookup).map((i) => i.path)).toEqual(['/former_owners/1/with', '/former_owners/2/with'])
    expect(refsOf(entry)).toEqual(expect.arrayContaining([hafen, anna]))
  })

  it('count as who an entry is related to, in the index', () => {
    const line = indexEntry({ path: entryPath('thing', kran), text: thing(`former_places:\n  - with: ${hafen}\nformer_owners:\n  - with: ${verein}\n`) }, 'sha')
    expect(line?.relates).toEqual([hafen, verein])
  })
})
