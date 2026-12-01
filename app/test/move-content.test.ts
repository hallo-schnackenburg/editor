import { describe, expect, it } from 'vitest'
import { contentMove, makeEntry, moveOf, placeMove } from '../src/logic.js'

const content = makeEntry('contents/natur/angeln.yaml', 'id: angeln\ntype: content\ntitle: Angeln\n', 'sha')
const place = makeEntry('entities/places/gummern.yaml', 'id: gummern\ntype: place\nname: Gummern\nkind: locality\nparent: schnackenburg\n', 'sha')

describe('contentMove', () => {
  it('moves a content to another topic', () => {
    expect(contentMove(content, { topic: 'geschichte' })).toEqual({ topic: 'geschichte' })
    expect(moveOf(content, { topic: 'geschichte' }, [])).toEqual({ topic: 'geschichte' })
  })
  it('does nothing in the topic it is in, or without a topic', () => {
    expect(contentMove(content, { topic: 'natur' })).toBeUndefined()
    expect(contentMove(content, {})).toBeUndefined()
  })
  it('does not take a place, and a topic is no place to put one', () => {
    expect(contentMove(place, { topic: 'natur' })).toBeUndefined()
    expect(placeMove(place, { topic: 'natur' }, [])).toBeUndefined()
  })
})
