import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { handle } from '../src/index.js'
import { forgetIndexes } from '@editor/lib/index-read'
import { env, fakeGitHub, request, signIn } from './support.js'
import { linkToken } from '@editor/lib/album-link'

const fixture = (path: string) => readFileSync(new URL(`../../core/test/fixtures/examples/${path}`, import.meta.url), 'utf8')
const PERSON = fixture('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml')
const PLACE = 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\nname:\n  - value: Feuerwehrhaus\n'
const BRANCH = 'submission/anna/fest'

async function setup(initial: Record<string, string> = { 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml': PERSON, 'README.md': '# not an entry' }) {
  forgetIndexes()
  const gh = fakeGitHub(initial)
  return { gh, cookie: await signIn(gh) }
}
const get = async (gh: ReturnType<typeof fakeGitHub>, cookie: string, url: string) => {
  const response = await handle(request(cookie, url), env, gh.fn)
  return { status: response.status, data: (await response.json()) as any }
}
/** What CI would have put on the branch `artifacts`. */
const stored = (gh: ReturnType<typeof fakeGitHub>, commit: string, entries: unknown[]) => gh.branches.set('artifacts', new Map([['index.json', JSON.stringify({ version: 4, commit, entries })]]))

describe('the index', () => {
  it('is made from everything when CI has not made one yet', async () => {
    const { gh, cookie } = await setup()
    const { status, data } = await get(gh, cookie, '/api/repo/index')
    expect(status).toBe(200)
    expect(data).toMatchObject({ base: 'main', branch: null, exists: false, commit: 'head-main', head: 'head-main' })
    expect(data.entries).toEqual([{ path: 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', sha: gh.blob(PERSON), id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person', title: expect.any(String) }])
  })

  it('is the one of CI, without reading the entries, if it is current', async () => {
    const { gh, cookie } = await setup()
    const entry = { path: 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', sha: gh.blob(PERSON), id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person', title: 'Aus dem Index' }
    stored(gh, 'head-main', [entry])
    const { data } = await get(gh, cookie, '/api/repo/index')
    expect(data.entries).toEqual([entry])
    // One GraphQL request says where the branches and the index stand; no texts are read.
    expect(gh.calls.some((c) => c.url === '/graphql' && String(c.body.query).includes('text'))).toBe(false)
  })

  it('asks GitHub once where everything stands: the heads and the index of CI in one request, nothing more while nothing changed', async () => {
    const { gh, cookie } = await setup()
    stored(gh, 'head-main', [{ path: 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', sha: gh.blob(PERSON), id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person', title: 'Aus dem Index' }])
    await get(gh, cookie, '/api/repo/index')
    const before = gh.calls.length
    const { data } = await get(gh, cookie, '/api/repo/index')
    expect(data.entries[0].title).toBe('Aus dem Index')
    expect(gh.calls.slice(before).filter((c) => c.url !== '/user' && !c.url.startsWith('/repos/o/r?') && c.url !== '/repos/o/r')).toEqual([expect.objectContaining({ method: 'POST', url: '/graphql' })])
  })

  it('does not work out again what is newer than the index of CI while the base branch has not moved (CI lags behind for minutes)', async () => {
    const { gh, cookie } = await setup()
    stored(gh, 'base-snapshot', [])
    gh.branches.get('main')!.set('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', PLACE)
    const first = (await get(gh, cookie, '/api/repo/index')).data
    expect(first.entries.map((e: any) => e.id)).toEqual(['01m8yr78b83bqy7jxhfs8fgfaa'])
    const before = gh.calls.length
    const { data } = await get(gh, cookie, '/api/repo/index')
    expect(data.entries).toEqual(first.entries)
    expect(gh.calls.slice(before).some((c) => c.url.includes('/compare/') || c.url.includes('/git/blobs/'))).toBe(false)
  })

  it('does not download the index of CI again while it is the same blob', async () => {
    const { gh, cookie } = await setup()
    stored(gh, 'head-main', [{ path: 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', sha: gh.blob(PERSON), id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person', title: 'Aus dem Index' }])
    const blobs = () => gh.calls.filter((c) => c.url.includes('/git/blobs/')).length
    await get(gh, cookie, '/api/repo/index')
    const first = blobs()
    const { data } = await get(gh, cookie, '/api/repo/index')
    expect(first).toBe(1)
    expect(blobs()).toBe(first)
    expect(data.entries[0].title).toBe('Aus dem Index')
  })

  it('adds what is newer than the index of CI: new, changed and removed files', async () => {
    const { gh, cookie } = await setup({ 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml': PERSON, 'entities/a/f/01m8yr78b83bqy7jxhfs8fgfaf.yaml': 'id: 01m8yr78b83bqy7jxhfs8fgfaf\ntype: place\nname:\n  - value: Alt\n' })
    const old = [
      { path: 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', sha: 'old', id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person', title: 'Alt' },
      { path: 'entities/a/f/01m8yr78b83bqy7jxhfs8fgfaf.yaml', sha: 'x', id: '01m8yr78b83bqy7jxhfs8fgfaf', type: 'place', title: 'Alt' },
    ]
    stored(gh, 'base-snapshot', old)
    // main moves on: a place is new, the person is changed, `alt` is gone
    const main = gh.branches.get('main')!
    main.set('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', PLACE)
    main.set('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', PERSON + '# geändert\n')
    main.delete('entities/a/f/01m8yr78b83bqy7jxhfs8fgfaf.yaml')
    const { data } = await get(gh, cookie, '/api/repo/index')
    expect(data.entries.map((e: any) => e.path)).toEqual(['entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml'])
    expect(data.entries[0].sha).toBe(gh.blob(PERSON + '# geändert\n'))
    expect(data.entries[1]).toMatchObject({ id: '01m8yr78b83bqy7jxhfs8fgfaa', title: 'Feuerwehrhaus' })
  })

  it('is the base plus what the branch of a submission changes', async () => {
    const { gh, cookie } = await setup()
    gh.branches.set(BRANCH, new Map(gh.branches.get('main')!))
    gh.branches.get(BRANCH)!.set('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', PLACE)
    const { data } = await get(gh, cookie, `/api/repo/index?branch=${BRANCH}`)
    expect(data).toMatchObject({ branch: BRANCH, exists: true, commit: 'head-main', head: `head-${BRANCH}` })
    expect(data.entries.map((e: any) => e.path)).toEqual(['entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml'])
  })

  it('is the base while the submission has no branch, and takes only the branch of a submission', async () => {
    const { gh, cookie } = await setup()
    const before = await get(gh, cookie, `/api/repo/index?branch=${BRANCH}`)
    expect(before.data).toMatchObject({ exists: false, head: 'head-main' })
    expect((await get(gh, cookie, '/api/repo/index?branch=main')).status).toBe(400)
  })
})

describe('several entries at once', () => {
  const post = (cookie: string, body: unknown) => request(cookie, '/api/repo/read', { method: 'POST', body: JSON.stringify(body) })

  it('are read in one request, from the branch of the submission where it has the file, else from the base; what is not there is left out', async () => {
    const { gh, cookie } = await setup()
    gh.branches.set(BRANCH, new Map(gh.branches.get('main')!))
    gh.branches.get(BRANCH)!.set('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', PLACE)
    const paths = ['entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', 'entities/a/j/01m8yr78b83bqy7jxhfs8fgfaj.yaml']
    gh.calls.length = 0
    const response = await handle(post(cookie, { paths, branch: BRANCH }), env, gh.fn)
    const data = (await response.json()) as any
    expect(response.status).toBe(200)
    expect(data.entries).toEqual([
      { path: paths[0], sha: gh.blob(PERSON), text: PERSON },
      { path: paths[1], sha: gh.blob(PLACE), text: PLACE },
    ])
    // the base branch only for what the submission's branch lacks: two requests, not one for each entry
    expect(gh.calls.filter((c) => c.url === '/graphql')).toHaveLength(2)
  })

  it('takes only paths of entries, and a branch of a submission', async () => {
    const { gh, cookie } = await setup()
    expect((await handle(post(cookie, { paths: ['README.md'] }), env, gh.fn)).status).toBe(400)
    expect((await handle(post(cookie, { paths: [] }), env, gh.fn)).status).toBe(400)
    expect((await handle(post(cookie, { paths: ['entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml'], branch: 'main' }), env, gh.fn)).status).toBe(400)
  })
})

describe('the link of an album', () => {
  const ALBUM = '01m9' + 'c'.repeat(22)
  const withSecret = { ...env, UPLOAD_LINK_SECRET: 'link-secret', PHOTOS_ORIGINS: 'http://localhost:4001,https://fotos.example.de' }

  it('is made for the editor from the id and the version, on the address of the photo site', async () => {
    const { gh, cookie } = await setup()
    const answer = await (await handle(request(cookie, `/api/album-link?id=${ALBUM}&version=2`), withSecret, gh.fn)).json()
    expect(answer).toEqual({ link: `https://fotos.example.de/hochladen/#${await linkToken('link-secret', ALBUM, '2')}` })
    expect(((await (await handle(request(cookie, `/api/album-link?id=${ALBUM}&version=2&name=${encodeURIComponent('Lichterfest 2026')}`), withSecret, gh.fn)).json()) as any).link).toBe(`https://fotos.example.de/hochladen/#${await linkToken('link-secret', ALBUM, '2', 'Lichterfest 2026')}`)
    expect(((await (await handle(request(cookie, `/api/album-link?id=${ALBUM}`), withSecret, gh.fn)).json()) as any).link).toContain(await linkToken('link-secret', ALBUM, '1'))
  })

  it('is not made without the secret, for something that is no id, or for nobody who is signed in', async () => {
    const { gh, cookie } = await setup()
    expect((await handle(request(cookie, `/api/album-link?id=${ALBUM}`), env, gh.fn)).status).toBe(503)
    expect((await handle(request(cookie, '/api/album-link?id=x'), withSecret, gh.fn)).status).toBe(503)
    expect((await handle(request(undefined, `/api/album-link?id=${ALBUM}`), withSecret, gh.fn)).status).toBe(401)
  })
})
