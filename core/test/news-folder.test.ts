import { describe, expect, it } from 'vitest'
import { checkParents, type GroupLookup } from '../src/index.js'

const folders: Record<string, Record<string, unknown>> = {
  n: { id: 'n', type: 'folder', subtype: 'news', of: 'content' },
  p: { id: 'p', type: 'folder', of: 'content' },
}
const find: GroupLookup = (id) => (folders[id] ? { type: 'folder', data: folders[id] } : undefined)
const content = (parent: string | undefined, kind?: string) => ({ id: 'c', type: 'content', ...(kind ? { kind } : {}), ...(parent ? { parent } : {}) })

describe('the folder of news', () => {
  it('holds news and only news', () => {
    expect(checkParents(content('n', 'news'), find)).toEqual([])
    expect(checkParents(content('p', 'news'), find)).toEqual([{ path: '/parent', message: '"p" is not a folder of news' }])
    expect(checkParents(content('n', 'article'), find)).toEqual([{ path: '/parent', message: '"n" is a folder of news; only news lie in it' }])
    expect(checkParents(content('n'), find)).toEqual([{ path: '/parent', message: '"n" is a folder of news; only news lie in it' }])
    expect(checkParents(content('p', 'article'), find)).toEqual([])
    expect(checkParents(content('p'), find)).toEqual([])
  })

  it('needs a news item to lie in a folder, and the folder to hold contents', () => {
    expect(checkParents(content(undefined, 'news'), find)).toEqual([{ path: '/parent', message: 'a news item lies in a folder of news' }])
    expect(checkParents(content(undefined, 'article'), find)).toEqual([])
    expect(checkParents({ id: 'f', type: 'folder', subtype: 'news', of: 'object' }, find)).toContainEqual({ path: '/subtype', message: 'a folder of news holds contents' })
  })
})
