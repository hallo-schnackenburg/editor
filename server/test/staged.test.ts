import { describe, expect, it } from 'vitest'
import { handle } from '../src/index.js'
import { forgetIndexes } from '@editor/lib/index-read'
import { STAGED_BRANCH } from '@editor/lib/store'
import { fakeStore } from '@editor/lib/testing'
import { applyChanges } from '../src/staged.js'
import { env, fakeGitHub, request, signIn } from './support.js'

const sha = (digit: string) => digit.repeat(64)
const entryOf = (digit: string, extra: Record<string, unknown> = {}) => {
  const original = sha(digit)
  const dir = `files/${original.slice(0, 2)}/${original.slice(2, 4)}/${original}`
  const preview = 'f'.repeat(64)
  return {
    role: 'main',
    original_name: `${digit}.png`,
    path: `${dir}/original.png`,
    sha256: original,
    mime: 'image/png',
    bytes: 1200,
    width: 600,
    height: 400,
    variants: [{ kind: 'preview', path: `${dir}/preview-400.${preview.slice(0, 12)}.jpg`, sha256: preview, mime: 'image/jpeg', bytes: 90, width: 400, height: 267 }],
    ...extra,
  }
}
const itemOf = (digit: string, extra: Record<string, unknown> = {}) => ({ name: `${digit}.png`, added: '2026-12-02T12:00:00.000Z', entry: entryOf(digit), ...extra })

const post = (cookie: string, data: unknown) => request(cookie, '/api/repo/staged', { method: 'POST', body: JSON.stringify(data) })

async function setup() {
  const gh = fakeGitHub({ 'README.md': 'x' })
  return { gh, cookie: await signIn(gh) }
}

describe('the staged files', () => {
  it('starts with an empty list, and no branch', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(request(cookie, '/api/repo/staged'), env, gh.fn)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ files: [] })
    expect(gh.branches.has(STAGED_BRANCH)).toBe(false)
  })

  it('keeps the list on a branch of its own, without the files of the base branch, in one file per person', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(post(cookie, { add: [itemOf('a'), itemOf('b')] }), env, gh.fn)
    expect(response.status).toBe(200)
    const { files } = (await response.json()) as { files: { name: string }[] }
    expect(files.map((f) => f.name)).toEqual(['a.png', 'b.png'])
    const branch = gh.branches.get(STAGED_BRANCH)!
    expect([...branch.keys()]).toEqual(['anna.json'])
    expect(JSON.parse(branch.get('anna.json')!).files).toHaveLength(2)
    // a root commit: no parent
    const commit = gh.calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/commits'))!
    expect(commit.body.parents).toEqual([])
    expect(gh.calls.some((c) => c.method === 'POST' && c.url.endsWith('/pulls'))).toBe(false)
    expect((await (await handle(request(cookie, '/api/repo/staged'), env, gh.fn)).json() as { files: unknown[] }).files).toHaveLength(2)
  })

  it('adds to what is there, and a file that is there already keeps its object', async () => {
    const { gh, cookie } = await setup()
    await handle(post(cookie, { add: [itemOf('a')] }), env, gh.fn)
    await handle(post(cookie, { assign: [{ sha256: sha('a'), object: '01ABC' }] }), env, gh.fn)
    const response = await handle(post(cookie, { add: [itemOf('a'), itemOf('c')] }), env, gh.fn)
    const { files } = (await response.json()) as { files: { name: string; object?: string }[] }
    expect(files.map((f) => [f.name, f.object])).toEqual([['a.png', '01ABC'], ['c.png', undefined]])
  })

  it('assigns, frees and removes files', async () => {
    const { gh, cookie } = await setup()
    await handle(post(cookie, { add: [itemOf('a'), itemOf('b')] }), env, gh.fn)
    await handle(post(cookie, { assign: [{ sha256: sha('a'), object: '01ABC' }] }), env, gh.fn)
    let list = (await (await handle(post(cookie, { remove: [sha('b')] }), env, gh.fn)).json()) as { files: { object?: string }[] }
    expect(list.files).toHaveLength(1)
    expect(list.files[0].object).toBe('01ABC')
    list = (await (await handle(post(cookie, { assign: [{ sha256: sha('a'), object: null }] }), env, gh.fn)).json()) as typeof list
    expect(list.files[0].object).toBeUndefined()
  })

  describe('the object store', () => {
    const s3 = { ...env, S3_ENDPOINT: 'https://nbg1.example.com', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' }
    const objectOn = (digit: string) => `id: 01m8yr78b83bqy7jxhfs8fgfam\ntype: object\nkind: image\ntitle: Winterbild\nfiles:\n  - role: main\n    path: x/original.png\n    sha256: ${sha(digit)}\n    mime: image/png\n    bytes: 5\n`
    async function withStore(initial: Record<string, string> = {}) {
      const gh = fakeGitHub({ 'README.md': 'x', ...initial })
      const store = fakeStore('nbg1.example.com')
      for (const digit of ['a', 'b']) for (const file of [entryOf(digit), ...entryOf(digit).variants]) store.put(file.path)
      const deleted: string[] = []
      const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (init?.method === 'DELETE' && url.host.endsWith('nbg1.example.com')) deleted.push(url.pathname)
        return (await store.fn(input, init)) ?? gh.fn(input, init)
      }) as typeof fetch
      return { gh, fn, deleted, cookie: await signIn(gh) }
    }

    it('deletes the file and its pictures from the store when it is taken off the list', async () => {
      const { fn, deleted, cookie } = await withStore()
      await handle(post(cookie, { add: [itemOf('a'), itemOf('b')] }), s3, fn)
      const answer = (await (await handle(post(cookie, { remove: [sha('a')] }), s3, fn)).json()) as { files: unknown[]; deleted: number }
      expect(answer.files).toHaveLength(1)
      expect(answer.deleted).toBe(1)
      expect(deleted).toHaveLength(2)
      expect(deleted.some((p) => p.endsWith('original.png'))).toBe(true)
      expect(deleted.some((p) => p.endsWith('.jpg'))).toBe(true)
    })

    it('keeps the file in the store when "release" takes it off the list', async () => {
      const { fn, deleted, cookie } = await withStore()
      await handle(post(cookie, { add: [itemOf('a')] }), s3, fn)
      const answer = (await (await handle(post(cookie, { release: [sha('a')] }), s3, fn)).json()) as { files: unknown[]; deleted: number }
      expect(answer.files).toHaveLength(0)
      expect(deleted).toEqual([])
    })

    it('keeps a file that the list of another person has', async () => {
      const { gh, fn, deleted, cookie } = await withStore()
      await handle(post(cookie, { add: [itemOf('a')] }), s3, fn)
      gh.branches.get(STAGED_BRANCH)!.set('berta.json', JSON.stringify({ files: [{ name: 'a.png', added: '2026-12-02T12:00:00.000Z', entry: entryOf('a') }] }))
      const answer = (await (await handle(post(cookie, { remove: [sha('a')] }), s3, fn)).json()) as { files: unknown[]; deleted: number }
      expect(answer.files).toHaveLength(0)
      expect(answer.deleted).toBe(0)
      expect(deleted).toEqual([])
    })

    it('does not list a file that an object on main has, and says which object', async () => {
      const { fn, deleted, cookie } = await withStore({ 'objects/a/m/01m8yr78b83bqy7jxhfs8fgfam.yaml': objectOn('a') })
      const answer = (await (await handle(post(cookie, { add: [itemOf('a'), itemOf('b')] }), s3, fn)).json()) as { files: { name: string }[]; duplicates: Record<string, string> }
      expect(answer.files.map((f) => f.name)).toEqual(['b.png'])
      expect(answer.duplicates).toEqual({ [sha('a')]: 'Winterbild' })
      expect(deleted).toEqual([])
    })

    it('keeps a file that an object on main got in the meantime', async () => {
      const { gh, fn, deleted, cookie } = await withStore()
      await handle(post(cookie, { add: [itemOf('a')] }), s3, fn)
      gh.branches.get('main')!.set('objects/a/m/01m8yr78b83bqy7jxhfs8fgfam.yaml', objectOn('a'))
      forgetIndexes() // the fake keeps the head of main the same; a real commit would move it
      const answer = (await (await handle(post(cookie, { remove: [sha('a')] }), s3, fn)).json()) as { deleted: number }
      expect(answer.deleted).toBe(0)
      expect(deleted).toEqual([])
    })
  })

  it('refuses what is not a staged file', async () => {
    const { gh, cookie } = await setup()
    for (const bad of [
      { add: [{ name: 'x.png', entry: { ...entryOf('a'), sha256: 'zz' } }] },
      { add: [{ name: 'x.png', entry: { ...entryOf('a'), path: 'files/aa/aa/other/original.png' } }] },
      { add: [{ name: '', entry: entryOf('a') }] },
      { add: [{ name: 'x.png', entry: { ...entryOf('a'), mime: 'nonsense' } }] },
      { assign: [{ sha256: sha('a'), object: '../x' }] },
      {},
    ]) {
      expect((await handle(post(cookie, bad), env, gh.fn)).status).toBe(400)
    }
    expect(gh.branches.has(STAGED_BRANCH)).toBe(false)
  })

  it('needs somebody who is signed in', async () => {
    const { gh } = await setup()
    expect((await handle(request(undefined, '/api/repo/staged'), env, gh.fn)).status).toBe(401)
  })

  it('applies changes to a list', () => {
    const list = applyChanges([], { add: [itemOf('a')] })
    expect(list).toHaveLength(1)
    expect(() => applyChanges(list, { add: Array.from({ length: 101 }, () => itemOf('a')) })).toThrow()
  })
})

describe('what the camera wrote', () => {
  it('is kept with the file, only the known tags and only in their form', () => {
    const exif = { taken: '2026-11-28', at: '2026-11-28T17:36:50', camera: 'Canon EOS 750D', serial: '103032007716', gps: '53.03833, 11.56250', pitch: -87.3, yaw: 169.2, height: 98.8, owner: 'somebody' }
    const [kept] = applyChanges([], { add: [itemOf('1', { exif })] })
    expect(kept.exif).toEqual({ taken: '2026-11-28', at: '2026-11-28T17:36:50', camera: 'Canon EOS 750D', serial: '103032007716', gps: '53.03833, 11.56250', pitch: -87.3, yaw: 169.2, height: 98.8 })
  })

  it('leaves out what is odd, and everything when nothing is left', () => {
    const [odd] = applyChanges([], { add: [itemOf('1', { exif: { at: 'yesterday', camera: 'a\nb', gps: 'here', pitch: 'steep', yaw: Infinity, height: 1e9 } })] })
    expect(odd.exif).toBeUndefined()
    expect('exif' in odd).toBe(false)
    const [none] = applyChanges([], { add: [itemOf('2', { exif: 'x' })] })
    expect('exif' in none).toBe(false)
  })

  it('stays when the file is put in again without it', () => {
    const first = applyChanges([], { add: [itemOf('1', { exif: { at: '2026-11-28T17:36:50' } })] })
    const again = applyChanges(first, { add: [itemOf('1')] })
    expect(again[0].exif).toEqual({ at: '2026-11-28T17:36:50' })
  })
})
