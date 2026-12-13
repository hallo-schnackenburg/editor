import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetAppTokens } from '../src/app-token.js'
import { forgetKeys } from '../src/id-token.js'
import { forgetIndexes } from '../src/index-read.js'
import { derivedId, toYaml } from '../src/photos.js'
import { handle, type Env } from '../src/index.js'
import { entryPath } from '@editor/core'
import { env as baseEnv, fakeGitHub } from './support.js'
import { makeKey, signToken } from './id-helpers.js'

const ISSUER = 'https://id.schnackenburg.de'
const ORIGIN = 'https://fotos.schnackenburg.de'
const SUB = '01m9' + 'a'.repeat(22)
const OTHER = '01m9' + 'b'.repeat(22)

const rsa = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', rsa.privateKey))
const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`
const key = await makeKey()

const env: Env = {
  ...baseEnv,
  ID_ISSUER: ISSUER,
  PHOTOS_ORIGINS: ORIGIN,
  GITHUB_APP_PRIVATE_KEY: pem,
  S3_ENDPOINT: 'https://nbg1.your-objectstorage.com',
  S3_BUCKET: 'archive',
  S3_ACCESS_KEY_ID: 'KEY',
  S3_SECRET_ACCESS_KEY: 'SECRET',
}

const sha = (c: string) => c.repeat(64)
const main = (s: string) => ({ role: 'main', original_name: 'Hafen.jpg', sha256: s, mime: 'image/jpeg', bytes: 2000, width: 3000, height: 2000 })
const preview = (s: string, v: string) => ({ kind: 'preview', sha256: v, bytes: 300, width: 400, height: 267 })
const mainPath = (s: string) => `files/${s.slice(0, 2)}/${s.slice(2, 4)}/${s}/original.jpg`
const previewPath = (s: string, v: string) => `files/${s.slice(0, 2)}/${s.slice(2, 4)}/${s}/preview-400.${v.slice(0, 12)}.jpg`

let gh: ReturnType<typeof fakeGitHub>
/** What the bucket holds: path and size. */
let inBucket: Map<string, number>

/** All the services behind the Worker: the sign-in service's keys, GitHub (with the App's installation), the bucket. */
function world(): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    if (url.origin === ISSUER) return new Response(JSON.stringify({ keys: [key.jwk] }))
    if (url.host.endsWith('your-objectstorage.com')) {
      const path = decodeURIComponent(url.pathname.slice(1))
      return inBucket.has(path) ? new Response(null, { status: 200, headers: { 'content-length': String(inBucket.get(path)) } }) : new Response(null, { status: 404 })
    }
    if (url.pathname === '/repos/o/r/installation') return new Response(JSON.stringify({ id: 7 }))
    if (url.pathname === '/app/installations/7/access_tokens') return new Response(JSON.stringify({ token: 'ghs_app', expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 })
    return gh.fn(input, init)
  }) as unknown as typeof fetch
}

async function token(sub = SUB, handleName: string | null = 'anna') {
  const exp = Math.floor(Date.now() / 1000) + 3600
  return signToken(key, { iss: ISSUER, sub, iat: exp - 3600, exp, ...(handleName ? { handle: handleName } : {}) })
}

async function call(method: string, path: string, body?: unknown, options: { sub?: string; handle?: string | null; origin?: string | null; cookie?: string | null } = {}) {
  forgetIndexes()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const origin = options.origin === undefined ? ORIGIN : options.origin
  if (origin) headers.origin = origin
  const cookie = options.cookie === undefined ? `id_token=${await token(options.sub, options.handle)}` : options.cookie
  if (cookie) headers.cookie = cookie
  const response = await handle(new Request(`http://worker/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, world())
  return { status: response.status, body: (await response.json()) as any }
}

const main_ = () => gh.branches.get('main')!
const upload = (over: Record<string, unknown> = {}) => ({ pictures: [{ title: 'Hafen', file: { ...main(sha('a')), variants: [preview(sha('a'), sha('b'))] } }], ...over })
const haveBucket = (path: string, bytes: number) => inBucket.set(path, bytes)
const ready = () => {
  haveBucket(mainPath(sha('a')), 2000)
  haveBucket(previewPath(sha('a'), sha('b')), 300)
}

beforeEach(() => {
  forgetKeys()
  forgetAppTokens()
  gh = fakeGitHub()
  inBucket = new Map()
})

describe('who may call', () => {
  it('needs a token, a name and an allowed page for everything that changes something', async () => {
    expect((await call('GET', '/photos/mine', undefined, { cookie: null })).status).toBe(401)
    expect((await call('GET', '/photos/mine', undefined, { cookie: 'id_token=garbage' })).status).toBe(401)
    expect((await call('GET', '/photos/mine', undefined, { handle: null })).status).toBe(403)
    expect((await call('POST', '/photos/albums', { name: 'x' }, { origin: 'https://evil.schnackenburg.de' })).status).toBe(403)
    expect((await call('POST', '/photos/albums', { name: 'x' }, { origin: null })).status).toBe(403)
    // nothing was written
    expect([...main_().keys()]).toEqual([])
  })

  it('does not take the editor sessions for it', async () => {
    expect((await call('GET', '/repo/index', undefined, { cookie: null })).status).toBe(401)
  })
})

describe('POST /photos/files', () => {
  it('signs uploads for what is not in the bucket, and only for pictures', async () => {
    haveBucket(mainPath(sha('a')), 1)
    const answer = await call('POST', '/photos/files', { files: [{ path: mainPath(sha('a')), mime: 'image/jpeg', bytes: 0 + 1 }, { path: previewPath(sha('a'), sha('b')), mime: 'image/jpeg', bytes: 300 }] })
    expect(answer.status).toBe(200)
    expect(answer.body.files[1].exists).toBe(false)
    expect(answer.body.files[1].url).toContain('X-Amz-Signature')
    expect((await call('POST', '/photos/files', { files: [{ path: mainPath(sha('a')), mime: 'application/pdf', bytes: 5 }] })).status).toBe(400)
    expect((await call('POST', '/photos/files', { files: [{ path: 'files/x', mime: 'image/jpeg', bytes: 5 }] })).status).toBe(400)
    expect((await call('POST', '/photos/files', { files: [{ path: mainPath(sha('a')), mime: 'image/jpeg', bytes: 50 * 1024 ** 2 }] })).status).toBe(400)
  })
})

describe('POST /photos/pictures', () => {
  it('makes the person, the personal folder and the picture at the first upload, in one commit on the base branch', async () => {
    ready()
    const answer = await call('POST', '/photos/pictures', upload())
    expect(answer.status).toBe(201)
    const folderId = await derivedId(SUB, 'personal')
    const person = main_().get(entryPath('person', SUB))!
    const folder = main_().get(entryPath('folder', folderId))!
    const picture = main_().get(entryPath('object', answer.body.ids[0]))!
    expect(person).toContain('handle: "anna"')
    expect(person).toContain('profile: true')
    expect(folder).toContain('type: "folder:personal"')
    expect(folder).toContain(`owner: "${SUB}"`)
    expect(picture).toContain('type: "object:image"')
    expect(picture).toContain(`parent: "${folderId}"`)
    expect(picture).toContain(`path: "${mainPath(sha('a'))}"`)
    expect(picture).toContain(`path: "${previewPath(sha('a'), sha('b'))}"`)
    // acted as the App, on main
    expect(gh.calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/git/refs/heads/main'))).toBe(true)
  })

  it('does not write the person and the folder again, so what was changed in them stays', async () => {
    ready()
    await call('POST', '/photos/pictures', upload())
    const personPath = entryPath('person', SUB)
    main_().set(personPath, main_().get(personPath)!.replace('name: "anna"', 'name: "Anna Müller"'))
    await call('POST', '/photos/pictures', upload())
    expect(main_().get(personPath)).toContain('name: "Anna Müller"')
  })

  it('wants the files to be in the bucket first', async () => {
    haveBucket(mainPath(sha('a')), 2000)
    const answer = await call('POST', '/photos/pictures', upload())
    expect(answer.status).toBe(409)
    expect([...main_().keys()]).toEqual([])
  })

  it('takes the title from the file name when there is none, and refuses invalid input', async () => {
    ready()
    const unnamed = await call('POST', '/photos/pictures', { pictures: [{ file: { ...main(sha('a')), variants: [preview(sha('a'), sha('b'))] } }] })
    expect(main_().get(entryPath('object', unnamed.body.ids[0]))).toContain('title: "Hafen"')
    expect((await call('POST', '/photos/pictures', { pictures: [] })).status).toBe(400)
    expect((await call('POST', '/photos/pictures', { pictures: [{ file: { ...main('zz'), sha256: 'zz' } }] })).status).toBe(400)
    expect((await call('POST', '/photos/pictures', { pictures: [{ file: { ...main(sha('a')), mime: 'application/pdf' } }] })).status).toBe(400)
    expect((await call('POST', '/photos/pictures', { pictures: [{ title: 'x'.repeat(500), file: main(sha('a')) }] })).status).toBe(400)
  })

  it('puts the pictures into an album of the person, and not into one of somebody else or one that is not there', async () => {
    ready()
    const album = await call('POST', '/photos/albums', { name: 'Lichterfest' })
    expect(album.status).toBe(201)
    const into = await call('POST', '/photos/pictures', upload({ album: album.body.id }))
    expect(main_().get(entryPath('object', into.body.ids[0]))).toContain(`parent: "${album.body.id}"`)

    const foreign = await derivedId(OTHER, 'personal')
    const theirs = await call('POST', '/photos/albums', { name: 'Fremd' }, { sub: OTHER, handle: 'bert' })
    expect((await call('POST', '/photos/pictures', upload({ album: theirs.body.id }))).status).toBe(404)
    expect((await call('POST', '/photos/pictures', upload({ album: foreign }))).status).toBe(404)
  })
})

describe('GET /photos/mine', () => {
  it('lists the albums and pictures of the person only', async () => {
    ready()
    const album = await call('POST', '/photos/albums', { name: 'Lichterfest' })
    await call('POST', '/photos/pictures', upload({ album: album.body.id }))
    await call('POST', '/photos/pictures', upload())
    await call('POST', '/photos/pictures', upload(), { sub: OTHER, handle: 'bert' })
    const mine = await call('GET', '/photos/mine')
    expect(mine.body.handle).toBe('anna')
    expect(mine.body.albums).toEqual([{ id: album.body.id, name: 'Lichterfest' }])
    expect(mine.body.pictures).toHaveLength(2)
    expect(mine.body.pictures.map((p: any) => p.album).sort()).toEqual([album.body.id, null].sort())
    expect(mine.body.pictures[0].preview).toBe(previewPath(sha('a'), sha('b')))
    const theirs = await call('GET', '/photos/mine', undefined, { sub: OTHER, handle: 'bert' })
    expect(theirs.body.pictures).toHaveLength(1)
  })

  it('is empty for somebody who has not uploaded anything', async () => {
    const mine = await call('GET', '/photos/mine')
    expect(mine.body).toEqual({ handle: 'anna', albums: [], pictures: [] })
  })
})

describe('changing and removing', () => {
  async function one() {
    ready()
    const made = await call('POST', '/photos/pictures', upload())
    return made.body.ids[0] as string
  }

  it('changes title, caption and alt text', async () => {
    const id = await one()
    expect((await call('PATCH', `/photos/pictures/${id}`, { title: 'Hafen im Nebel', caption: 'Morgens', alt: 'Boote' })).status).toBe(200)
    const text = main_().get(entryPath('object', id))!
    expect(text).toContain('Hafen im Nebel')
    expect(text).toContain('Morgens')
    expect(text).toContain('Boote')
    expect((await call('PATCH', `/photos/pictures/${id}`, { title: '' })).status).toBe(400)
  })

  it('moves it into an album and back', async () => {
    const id = await one()
    const album = await call('POST', '/photos/albums', { name: 'A' })
    await call('PATCH', `/photos/pictures/${id}`, { album: album.body.id })
    expect(main_().get(entryPath('object', id))).toContain(album.body.id)
    await call('PATCH', `/photos/pictures/${id}`, { album: null })
    expect(main_().get(entryPath('object', id))).toContain(await derivedId(SUB, 'personal'))
    expect((await call('PATCH', `/photos/pictures/${id}`, { album: await derivedId(OTHER, 'personal') })).status).toBe(404)
  })

  it('removes it', async () => {
    const id = await one()
    expect((await call('DELETE', `/photos/pictures/${id}`)).status).toBe(200)
    expect(main_().has(entryPath('object', id))).toBe(false)
  })

  it('does not touch what is not the person\'s own', async () => {
    const id = await one()
    expect((await call('PATCH', `/photos/pictures/${id}`, { title: 'Meins' }, { sub: OTHER, handle: 'bert' })).status).toBe(404)
    expect((await call('DELETE', `/photos/pictures/${id}`, undefined, { sub: OTHER, handle: 'bert' })).status).toBe(404)
    expect(main_().has(entryPath('object', id))).toBe(true)
    // nor entries that are not pictures at all: the person's own entry, the editor's content
    expect((await call('DELETE', `/photos/pictures/${SUB}`)).status).toBe(404)
  })
})

describe('toYaml', () => {
  it('writes what the entries need, and reads back as the same data', async () => {
    const { parse } = await import('yaml')
    const data = { id: 'x', title: 'Ein "Titel": mit # Zeichen', n: 5, ok: true, skipped: undefined, files: [{ a: 'b', variants: [{ k: 'v', n: 1 }], z: 'z' }], tags: ['a', 'b'] }
    expect(parse(toYaml(data as any))).toEqual({ id: 'x', title: 'Ein "Titel": mit # Zeichen', n: 5, ok: true, files: [{ a: 'b', variants: [{ k: 'v', n: 1 }], z: 'z' }], tags: ['a', 'b'] })
  })
})
