import { describe, expect, it } from 'vitest'
import { makeEntry, planRemoval, setValue } from '../src/logic.js'

const place = makeEntry('entities/places/hafen.yaml', 'id: hafen\ntype: place\nname:\n  - value: Hafen\nkind: locality\n', 'sha')
const thing = makeEntry('entities/things/kran.yaml', 'id: kran\ntype: thing\nname:\n  - value: Kran\nformer_places:\n  - with: hafen\n    period: 1950/1990\n', 'sha')

describe('former places', () => {
  it('are taken out when the place is deleted', () => {
    const [change] = planRemoval(place, [place, thing])
    expect(change.after.data?.former_places).toBeUndefined()
  })
  it('are written without the empty rows', () => {
    const text = setValue(thing, 'former_places', 'former', [{ with: 'hafen', period: '1950/1990' }, {}, { with: '' }])
    expect(makeEntry(thing.path, text).data?.former_places).toEqual([{ with: 'hafen', period: '1950/1990' }])
    expect(makeEntry(thing.path, setValue(thing, 'former_places', 'former', [{}])).data?.former_places).toBeUndefined()
  })
})
