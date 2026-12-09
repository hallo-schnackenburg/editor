import { describe, expect, it } from 'vitest'
import { changedConsumers, parseConsumers } from '../src/consumers.js'

const news = { repo: 'o/news', workflow: 'build.yml', reads: ['news.json'] }
const site = { repo: 'o/website', workflow: 'build.yml', reads: ['calendar.json', 'news.json'] }
const files = (entries: Record<string, string>) => new Map(Object.entries(entries))

describe('the clients to build again', () => {
  it('reads the list, without entries that are incomplete', () => {
    const text = 'consumers:\n  - repo: o/news\n    workflow: build.yml\n    reads: [news.json]\n  - repo: o/none\n    workflow: build.yml\n  - just text\n'
    expect(parseConsumers(text)).toEqual([news])
    expect(parseConsumers('')).toEqual([])
  })

  it('takes the clients that read what changed, not the time it was made', () => {
    const before = files({ 'news.json': '{"generated":"a","items":[1]}', 'calendar.json': '{"generated":"a","events":[]}' })
    const same = files({ 'news.json': '{"generated":"b","items":[1]}', 'calendar.json': '{"generated":"b","events":[]}' })
    expect(changedConsumers([news, site], before, same)).toEqual([])
    const more = files({ 'news.json': '{"generated":"b","items":[1,2]}', 'calendar.json': '{"generated":"b","events":[]}' })
    expect(changedConsumers([news, site], before, more)).toEqual([news, site])
    const events = files({ 'news.json': '{"generated":"b","items":[1]}', 'calendar.json': '{"generated":"b","events":[1]}' })
    expect(changedConsumers([news, site], before, events)).toEqual([site])
  })

  it('does not count the commit an index was made from', () => {
    const index = { repo: 'o/website', workflow: 'build.yml', reads: ['index.json'] }
    const before = files({ 'index.json': '{"version":4,"commit":"a","entries":[{"path":"x","sha":"1"}]}' })
    expect(changedConsumers([index], before, files({ 'index.json': '{"version":4,"commit":"b","entries":[{"path":"x","sha":"1"}]}' }))).toEqual([])
    expect(changedConsumers([index], before, files({ 'index.json': '{"version":4,"commit":"b","entries":[{"path":"x","sha":"2"}]}' }))).toEqual([index])
  })

  it('counts an artifact that is new or gone as a change', () => {
    expect(changedConsumers([news], files({}), files({ 'news.json': '{}' }))).toEqual([news])
    expect(changedConsumers([news], files({ 'news.json': '{}' }), files({}))).toEqual([news])
  })
})
