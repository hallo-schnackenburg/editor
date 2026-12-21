import { describe, expect, it, vi } from 'vitest'
import { handle, type Env } from '../src/index.js'
import { MAX_FILE_BYTES } from '@editor/lib/upload'
import { fakeStore } from '@editor/lib/testing'
import { env as baseEnv, fakeGitHub, signIn } from './support.js'

const sha = '9f2c' + '0'.repeat(60)
const original = `files/9f/2c/${sha}/original.tif`
const preview = `files/9f/2c/${sha}/preview-400.abcdef012345.jpg`
const cookie = await signIn(fakeGitHub())
const env: Env = {
  ...baseEnv,
  S3_ENDPOINT: 'https://nbg1.your-objectstorage.com',
  S3_BUCKET: 'archive',
  S3_ACCESS_KEY_ID: 'KEY',
  S3_SECRET_ACCESS_KEY: 'SECRET',
}
const post = (data: unknown) => new Request('http://worker/api/upload', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: typeof data === 'string' ? data : JSON.stringify(data) })
const asFetch = (fn: unknown) => fn as typeof fetch
const item = { path: original, mime: 'image/tiff', bytes: 1000 }

/** A bucket that has the given paths (with the given sizes). */
const bucket = (have: Record<string, number> = {}) => {
  const store = fakeStore('your-objectstorage.com')
  for (const [path, bytes] of Object.entries(have)) store.put(path, undefined, bytes)
  return vi.fn(async (url: string) => (await store.fn(url)) ?? new Response(null, { status: 404 }))
}

describe('POST /upload', () => {
  it('signs an upload for a file that is not in the bucket yet', async () => {
    const response = await handle(post({ files: [item] }), env, asFetch(bucket()))
    expect(response.status).toBe(200)
        const { files } = (await response.json()) as { files: { path: string; exists: boolean; url?: string; headers?: Record<string, string> }[] }
    expect(files).toHaveLength(1)
    expect(files[0].exists).toBe(false)
    expect(files[0].headers).toEqual({ 'content-type': 'image/tiff', 'cache-control': 'public, max-age=31536000, immutable' })
    const url = new URL(files[0].url!)
    expect(url.origin).toBe('https://archive.nbg1.your-objectstorage.com')
    expect(url.pathname).toBe('/' + original)
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('cache-control;content-type;host')
    expect(url.searchParams.get('X-Amz-Credential')).toContain('KEY/')
    expect(JSON.stringify(files)).not.toContain('SECRET')
  })

  it('does not sign what is there already', async () => {
    const response = await handle(post({ files: [item, { path: preview, mime: 'image/jpeg', bytes: 50 }] }), env, asFetch(bucket({ [original]: 1000 })))
    const { files } = (await response.json()) as { files: { exists: boolean }[] }
    expect(files.map((f) => f.exists)).toEqual([true, false])
  })

  it('never signs over a stored file that has another size: that is a conflict', async () => {
    const response = await handle(post({ files: [item] }), env, asFetch(bucket({ [original]: 999 })))
    const { files } = (await response.json()) as { files: { exists: boolean; conflict?: boolean; url?: string }[] }
    expect(files[0]).toEqual({ path: original, exists: true, conflict: true })
    expect(files[0].url).toBeUndefined()
  })

  it('refuses paths, types and sizes it should not sign', async () => {
    const fake = bucket()
    const bad = [
      { files: [] },
      { files: [{ ...item, path: 'files/../secret' }] },
      { files: [{ ...item, path: `files/aa/2c/${sha}/original.tif` }] },
      { files: [{ ...item, mime: 'TEXT' }] },
      { files: [{ ...item, bytes: 0 }] },
      { files: [{ ...item, bytes: MAX_FILE_BYTES + 1 }] },
      { files: Array(9).fill(item) },
      'not json',
    ]
    for (const body of bad) expect((await handle(post(body), env, asFetch(fake))).status).toBe(400)
    expect(fake).not.toHaveBeenCalled()
  })

  it('says so when the storage is not set up or not reachable', async () => {
    expect((await handle(post({ files: [item] }), baseEnv, asFetch(bucket()))).status).toBe(500)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = vi.fn(async () => new Response(null, { status: 503 }))
    expect((await handle(post({ files: [item] }), env, asFetch(down))).status).toBe(502)
  })
})

describe('the sign-in answer', () => {
  it('tells where the bucket\'s files can be read from, if there is a bucket', async () => {
    const me = (e: Env) => handle(new Request('http://worker/api/auth/me', { headers: { cookie } }), e, asFetch(vi.fn(async () => new Response('{}'))))
    expect(((await (await me(env)).json()) as { files?: string }).files).toBe('https://archive.nbg1.your-objectstorage.com')
    expect(((await (await me(baseEnv)).json()) as { files?: string }).files).toBeUndefined()
  })
})
