import { describe, expect, it } from 'vitest'
import { newContextFor, topicMove, topicOf } from '../src/logic.js'

const taken = (...folders: string[]) => (folder: string) => folders.includes(folder)

describe('topicMove', () => {
  it('moves a topic into another, or to the top', () => {
    expect(topicMove('contents/radfahren', { topic: 'natur' }, taken())).toEqual({ into: 'natur' })
    expect(topicMove('contents/natur/radfahren', { topic: '' }, taken())).toEqual({ into: '' })
  })
  it('does nothing into itself, below itself or where it is', () => {
    expect(topicMove('contents/natur', { topic: 'natur' }, taken())).toBeUndefined()
    expect(topicMove('contents/natur', { topic: 'natur/radfahren' }, taken())).toBeUndefined()
    expect(topicMove('contents/natur/radfahren', { topic: 'natur' }, taken())).toBeUndefined()
    expect(topicMove('contents/natur', { topic: '' }, taken())).toBeUndefined()
  })
  it('does nothing where a topic of that name is', () => {
    expect(topicMove('contents/radfahren', { topic: 'natur' }, taken('contents/natur/radfahren'))).toBeUndefined()
  })
  it('does nothing without a topic as target', () => {
    expect(topicMove('contents/natur', {}, taken())).toBeUndefined()
  })
})

describe('nested topics', () => {
  it('names the topic of a content below any folder', () => {
    expect(topicOf('contents/natur/radfahren/touren.yaml')).toBe('natur/radfahren')
    expect(topicOf('contents/natur/angeln.yaml')).toBe('natur')
  })
  it('a new content at a nested topic goes into it', () => {
    expect(newContextFor('contents/natur/radfahren')).toEqual({ type: 'content', folder: 'natur/radfahren' })
  })
})

import { formatRoute, parseRoute } from '../src/route.js'

describe('the address of a topic', () => {
  it('round-trips', () => {
    expect(formatRoute({ view: 'topic', path: 'contents/natur/radfahren' })).toBe('#/t/contents/natur/radfahren')
    expect(parseRoute('#/t/contents/natur/radfahren')).toEqual({ view: 'topic', path: 'contents/natur/radfahren' })
    expect(parseRoute('#/einreichung/3/t/contents/natur')).toEqual({ view: 'topic', path: 'contents/natur', submission: 3 })
  })
  it('knows no other folder', () => {
    expect(parseRoute('#/t/entities/places')?.view).toBe('none')
    expect(parseRoute('#/t/contents/../x')?.view).toBe('none')
  })
})
