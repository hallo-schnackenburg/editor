import { beforeEach, describe, expect, it } from 'vitest'
import { buildIndex, entryPath, originalPath, variantPath } from '@editor/core'
import { forgetIndexes, readIndex } from '../src/index-read.js'
import { Repo } from '../src/repository.js'
import { GRACE_MS, MAX_OPEN, MAX_SWEPT, STAGED_BRANCH, deletePicture, filesInUse, sweepStore } from '../src/store.js'
import { fakeGitHub, fakeStore } from '../src/testing.js'
import { s3Config } from '../src/upload.js'

const config = { endpoint: 'https://nbg1.example.com', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's' }
const data = { token: 't', repo: 'o/r', base: 'main' }
const sha = (c: string) => c.repeat(64)
const id = (c: string) => '01m9' + c.repeat(22)
const path = (c: string) => entryPath('object', id(c))
const object = (c: string, file: string) => `id: ${id(c)}\ntype: object:image\ntitle: Bild\nfiles:\n  - role: main\n    sha256: ${sha(file)}\n`
const original = (c: string) => originalPath(sha(c), 'jpg')
const preview = (c: string) => variantPath(sha(c), 'preview-400', sha('9'), 'jpg')
const NOW = Date.parse('2026-12-20T03:00:00Z')
const RECENT = new Date(NOW - GRACE_MS + 60_000).toISOString()

let store: ReturnType<typeof fakeStore>
beforeEach(() => {
  forgetIndexes()
  store = fakeStore('nbg1.example.com')
})

/** A GitHub with these files on main, and the index CI made of them. */
function world(files: Record<string, string>, indexed = files) {
  const gh = fakeGitHub(files)
  const index = buildIndex(Object.entries(indexed).map(([p, text]) => ({ path: p, text })), 'base-snapshot', gh.blob)
  gh.branches.set('artifacts', new Map([['index.json', JSON.stringify(index)]]))
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => (await store.fn(input, init)) ?? gh.fn(input, init)) as typeof fetch
  return { gh, fn }
}
const pull = (gh: ReturnType<typeof fakeGitHub>, ref: string, files: Record<string, string>, state = 'open') => {
  gh.branches.set(ref, new Map([...gh.branches.get('main')!, ...Object.entries(files)]))
  gh.pulls.push({ number: gh.pulls.length + 1, state, head: { ref, sha: `head-${ref}` }, base: { ref: 'main', sha: 'base-snapshot' } })
}
const keys = () => [...store.files.keys()].sort()

describe('deletePicture', () => {
  it('deletes the original and every variant, and nothing of another picture', async () => {
    const { fn } = world({})
    for (const key of [original('a'), preview('a'), variantPath(sha('a'), 'web', sha('8'), 'jpg'), original('b')]) store.put(key)
    await deletePicture(config, sha('a'), fn)
    expect(keys()).toEqual([original('b')])
  })

  it('deletes nothing when the bucket is the one of dev', async () => {
    const { fn } = world({})
    store.put(original('a'))
    await deletePicture({ ...config, keep: true }, sha('a'), fn)
    expect(keys()).toEqual([original('a')])
    const env = { S3_ENDPOINT: 'https://e', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' }
    expect(s3Config({ ...env, KEEP_FILES: 'on' })?.keep).toBe(true)
    expect(s3Config(env)?.keep).toBe(false)
  })
})

describe('filesInUse', () => {
  it('knows main, the open submissions and the staged files, but not what was turned down', async () => {
    const { gh, fn } = world({ [path('a')]: object('a', 'a') })
    pull(gh, 'submission/anna/eins', { [path('b')]: object('b', 'b') })
    pull(gh, 'submission/anna/zwei', { [path('c')]: object('c', 'c') }, 'closed')
    gh.branches.set(STAGED_BRANCH, new Map([['anna.json', JSON.stringify({ files: [{ entry: { sha256: sha('d') } }] })], ['berta.json', JSON.stringify({ files: [{ entry: { sha256: sha('e') } }] })]]))
    expect([...(await filesInUse(data, fn))].sort()).toEqual(['a', 'b', 'd', 'e'].map(sha))
    expect([...(await filesInUse(data, fn, { login: 'anna', without: path('a') }))].sort()).toEqual(['b', 'e'].map(sha))
  })

  it('refuses when an entry cannot be read or there are too many submissions', async () => {
    await expect(filesInUse(data, world({ [path('a')]: 'kaputt: [' }).fn)).rejects.toThrow(/cannot be read/)
    forgetIndexes()
    const { gh, fn } = world({})
    for (let i = 0; i < 13; i++) pull(gh, `submission/anna/s${i}`, {})
    await expect(filesInUse(data, fn)).rejects.toThrow(/too many/)
  })
})

describe('the number of requests', () => {
  const counted = (fn: typeof fetch) => {
    const seen = { n: 0 }
    return { seen, fn: (async (input: RequestInfo | URL, init?: RequestInit) => (seen.n++, fn(input, init))) as typeof fetch }
  }

  it('of filesInUse does not grow with the open submissions, and it knows what each adds or changes, also with more than one answer lists', async () => {
    const one = world({ [path('a')]: object('a', 'a') })
    pull(one.gh, 'submission/anna/s0', { [path('b')]: object('b', 'b') })
    const few = counted(one.fn)
    await filesInUse(data, few.fn)
    forgetIndexes()
    const many = world({ [path('a')]: object('a', 'a') })
    // Letters only: a hash of digits alone would be a number in YAML.
    const ids = 'bcdeghjkmnpq'.split('')
    const shas = 'bcdef'.split('')
    for (let i = 0; i < MAX_OPEN; i++) pull(many.gh, `submission/anna/s${i}`, { [path(ids[i])]: object(ids[i], shas[i % shas.length]) })
    const all = counted(many.fn)
    expect([...(await filesInUse(data, all.fn))].sort()).toEqual(['a', ...shas].map(sha).sort())
    expect(all.seen.n).toBe(few.seen.n)
    forgetIndexes()
    const big = world({ [path('a')]: object('a', 'a') })
    const lots = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [entryPath('object', '01m9' + String(i).padStart(22, 'x')), object('x', i === 100 ? 'f' : 'e')]))
    pull(big.gh, 'submission/anna/gross', lots)
    expect([...(await filesInUse(data, big.fn))].sort()).toEqual(['a', 'e', 'f'].map(sha))
  })

  it('of a commit that removes many entries is a few, not one for each', async () => {
    const files = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [entryPath('object', '01m9' + String(i).padStart(22, 'x')), object('x', 'a')]))
    const { gh, fn } = world(files)
    const few = counted(fn)
    const removals = [...Object.keys(files), entryPath('object', id('z'))]
    expect(await new Repo('t', 'o/r', 'main', few.fn).save('main', [], removals, (gone) => `${gone.length} entfernt`)).toBeTruthy()
    expect(gh.branches.get('main')!.size).toBe(0)
    expect(few.seen.n).toBeLessThanOrEqual(8)
  })
})

describe('the index of main', () => {
  it('is computed by every request itself: one that never gets an answer does not hold up the next (a Worker cannot wait for another request)', async () => {
    const { fn } = world({ [path('a')]: object('a', 'a') })
    const stuck = (() => new Promise<Response>(() => {})) as typeof fetch
    void readIndex('t', 'o/r', 'main', undefined, stuck)
    const next = readIndex('t', 'o/r', 'main', undefined, fn)
    const answer = await Promise.race([next, new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000))])
    expect(answer?.entries.map((e) => e.path)).toEqual([path('a')])
  })
})

describe('sweepStore', () => {
  it('deletes what nothing refers to, and leaves what is used, recent or not ours', async () => {
    const { gh, fn } = world({ [path('a')]: object('a', 'a') })
    pull(gh, 'submission/anna/eins', { [path('b')]: object('b', 'b') })
    for (const key of [original('a'), original('b'), original('c'), preview('c'), 'files/readme.txt']) store.put(key)
    store.put(original('d'), RECENT)
    // The picture is old, a variant was made a moment ago.
    store.put(original('e'))
    store.put(preview('e'), RECENT)
    const before = keys()
    expect(await sweepStore(config, data, fn, { now: NOW, dry: true })).toEqual({ deleted: [sha('c')], left: 0, total: 5 })
    expect(keys()).toEqual(before)
    await sweepStore(config, data, fn, { now: NOW })
    expect(keys()).toEqual(before.filter((key) => !key.includes(sha('c'))))
  })

  it('keeps what the index of CI has, even if the newest state of GitHub lacks it', async () => {
    const { gh, fn } = world({ [path('a')]: object('a', 'a') })
    gh.branches.get('main')!.delete(path('a'))
    store.put(original('a'))
    expect((await filesInUse(data, fn)).size).toBe(0)
    forgetIndexes()
    expect((await sweepStore(config, data, fn, { now: NOW })).deleted).toEqual([])
  })

  it('deletes nothing without an index, with an unreadable entry or when GitHub fails', async () => {
    store.put(original('a'))
    const none = world({})
    none.gh.branches.delete('artifacts')
    await expect(sweepStore(config, data, none.fn, { now: NOW })).rejects.toThrow(/no index/)
    forgetIndexes()
    await expect(sweepStore(config, data, world({ [path('b')]: 'kaputt: [' }).fn, { now: NOW })).rejects.toThrow(/cannot be read/)
    forgetIndexes()
    const { fn } = world({})
    const failing = (async (input: RequestInfo | URL, init?: RequestInit) => (String(init?.body ?? '').includes('pullRequests(') ? new Response('{}', { status: 502 }) : fn(input, init))) as typeof fetch
    await expect(sweepStore(config, data, failing, { now: NOW })).rejects.toThrow()
    expect(keys()).toEqual([original('a')])
  })

  it('goes on the next time when the store stops answering', async () => {
    const { fn } = world({})
    store.put(original('a'), '2026-01-01T00:00:00Z')
    store.put(original('b'), '2026-01-02T00:00:00Z')
    let deletions = 0
    const limited = (after: number) => (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE' && ++deletions > after) throw new Error('Too many subrequests.')
      return fn(input, init)
    }) as typeof fetch
    expect(await sweepStore(config, data, limited(1), { now: NOW })).toEqual({ deleted: [sha('a')], left: 1, total: 2 })
    expect(keys()).toEqual([original('b')])
    await expect(sweepStore(config, data, limited(0), { now: NOW })).rejects.toThrow(/subrequests/)
  })

  it('stops after a number of pictures, the oldest first', async () => {
    const { fn } = world({})
    for (let i = 0; i < MAX_SWEPT + 3; i++) store.put(originalPath(i.toString(16).padStart(64, '0'), 'jpg'), new Date(Date.parse('2026-01-01T00:00:00Z') + (MAX_SWEPT - i) * 1000).toISOString())
    const swept = await sweepStore(config, data, fn, { now: NOW })
    expect([swept.deleted.length, swept.left]).toEqual([MAX_SWEPT, 3])
    expect(keys()).toEqual([0, 1, 2].map((i) => originalPath(i.toString(16).padStart(64, '0'), 'jpg')))
  })
})
