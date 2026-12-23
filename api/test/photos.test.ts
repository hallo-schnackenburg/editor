import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetAppTokens } from '@editor/lib/app-token'
import { forgetKeys } from '../src/id-token.js'
import { forgetIndexes } from '@editor/lib/index-read'
import { linkToken } from '@editor/lib/album-link'
import { cleanUp, handle, type Env } from '../src/index.js'
import { PEOPLE_FOLDER_ID, entryPath, personAlbumId, readObject, validateEntryYaml } from '@editor/core'
import { fakeStore } from '@editor/lib/testing'
import { MAX_OPEN, SUBREQUESTS } from '@editor/lib/store'
import { MAX_PICTURES } from '../src/photos.js'
import { env as baseEnv, fakeGitHub } from './support.js'
import { makeKey, signToken } from './id-helpers.js'

const ISSUER = 'https://id.schnackenburg.de'
const ORIGIN = 'https://fotos.schnackenburg.de'
const SUB = '01m9' + 'a'.repeat(22)
const OTHER = '01m9' + 'b'.repeat(22)
const ALBUM = '01m9' + 'c'.repeat(22)
/** An archive picture a person lent (its owner), and one without an owner. */
const LENT = '01m9' + 'e'.repeat(22)
const ARCHIVE = '01m9' + 'f'.repeat(22)
/** A picture that only mentions a person. */
const ABOUT = '01m9' + 'g'.repeat(22)
const SECRET = 'link-secret'
const BATCH = 'f'.repeat(32)

const rsa = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', rsa.privateKey))
const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`
const key = await makeKey()

const env: Env = {
  ...baseEnv,
  ID_ISSUER: ISSUER,
  UPLOAD_LINK_SECRET: SECRET,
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
// Without an owner the shared folder, with one the folder of that person.
const folder = (s: string, owner?: string) => (owner ? `files/${owner}/${s}` : `files/${s.slice(0, 2)}/${s.slice(2, 4)}/${s}`)
const mainPath = (s: string, owner?: string) => `${folder(s, owner)}/original.jpg`
const previewPath = (s: string, v: string, owner?: string) => `${folder(s, owner)}/preview-400.${v.slice(0, 12)}.jpg`

let gh: ReturnType<typeof fakeGitHub>
let store: ReturnType<typeof fakeStore>

/** The most requests one run of the Worker made in this file: the tests below keep it under the limit of Cloudflare with room to spare. */
let most = 0
let made = 0
/** How often a run went over the limit: never, also where the Worker carries on after a failed request. */
let refused = 0

/**
 * All the services behind the Worker: the sign-in service's keys, GitHub (with the App's installation), the bucket. One world is one run of the Worker: like
 * Cloudflare it refuses more than SUBREQUESTS requests.
 */
function world(): typeof fetch {
  made = 0
  return vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (++made > SUBREQUESTS && ++refused) throw new Error('Too many subrequests.')
    const url = new URL(String(input))
    if (url.origin === ISSUER) return new Response(JSON.stringify({ keys: [key.jwk] }))
    const stored = await store.fn(input, init)
    if (stored) return stored
    if (url.pathname === '/repos/o/r/installation') return new Response(JSON.stringify({ id: 7 }))
    if (url.pathname === '/app/installations/7/access_tokens') return new Response(JSON.stringify({ token: 'ghs_app', expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 })
    return gh.fn(input, init)
  }) as unknown as typeof fetch
}

async function token(sub = SUB, handleName: string | null = 'anna', name: string | null = null) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  return signToken(key, { iss: ISSUER, sub, iat: exp - 3600, exp, ...(handleName ? { handle: handleName } : {}), ...(name ? { name } : {}) })
}

async function call(method: string, path: string, body?: unknown, options: { sub?: string; handle?: string | null; name?: string | null; origin?: string | null; cookie?: string | null } = {}) {
  forgetIndexes()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const origin = options.origin === undefined ? ORIGIN : options.origin
  if (origin) headers.origin = origin
  const cookie = options.cookie === undefined ? `id_token=${await token(options.sub, options.handle, options.name)}` : options.cookie
  if (cookie) headers.cookie = cookie
  const later: Promise<void>[] = []
  const response = await handle(new Request(`http://worker/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, world(), (work) => void later.push(work))
  await Promise.all(later)
  most = Math.max(most, made)
  return { status: response.status, body: (await response.json()) as any }
}

const main_ = () => gh.branches.get('main')!
const upload = (over: Record<string, unknown> = {}) => ({ pictures: [{ title: 'Hafen', file: { ...main(sha('a')), variants: [preview(sha('a'), sha('b'))] } }], ...over })
const albumYaml = (upload = 'upload: true\n') => `id: "${ALBUM}"\ntype: "folder:album"\nof: "object"\nname: "Lichterfest 2026"\n${upload}`
const withAlbum = (upload?: string) => main_().set(entryPath('folder', ALBUM), albumYaml(upload))
const batchHashOf = async (batch: string) => `${Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(batch))), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)}`
const dataOf = (path: string) => readObject(main_().get(path)!)!
const linkOf = (version = '1') => linkToken(SECRET, ALBUM, version, 'Lichterfest 2026')
const haveBucket = (path: string, bytes: number) => store.put(path, undefined, bytes)
/** The files of the picture of `upload` in the bucket: in the shared folder and in the folder of the person who is signed in by default. */
const ready = (...owners: (string | undefined)[]) => {
  for (const owner of owners.length > 0 ? owners : [undefined, SUB]) {
    haveBucket(mainPath(sha('a'), owner), 2000)
    haveBucket(previewPath(sha('a'), sha('b'), owner), 300)
  }
}

beforeEach(() => {
  forgetKeys()
  forgetAppTokens()
  gh = fakeGitHub()
  store = fakeStore('your-objectstorage.com')
})

// Whatever the Worker wrote (its writer quotes every text, the entries made here by hand do not) is right by the schema.
afterEach(() => {
  for (const files of gh.branches.values()) for (const [path, text] of files) if (text.startsWith('id: "')) expect({ path, issues: validateEntryYaml(text) }).toEqual({ path, issues: [] })
})

describe('who may call', () => {
  it('needs an allowed page for everything that changes something', async () => {
    withAlbum()
    expect((await call('POST', '/photos/album/info', { token: await linkOf() }, { origin: null })).status).toBe(403)
    expect((await call('POST', '/photos/album/info', { token: await linkOf() }, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await call('POST', '/photos/album/info', { token: await linkOf() })).status).toBe(200)
  })

  it('needs a token and a name for the pictures of a person', async () => {
    expect((await call('GET', '/photos/mine', undefined, { cookie: null })).status).toBe(401)
    expect((await call('GET', '/photos/mine', undefined, { cookie: 'id_token=garbage' })).status).toBe(401)
    expect((await call('GET', '/photos/mine', undefined, { handle: null })).status).toBe(403)
  })

  it('asks the sign-in service for its keys through the service binding when there is one, not over the network', async () => {
    const asked: string[] = []
    const withBinding: Env = { ...env, ID: { fetch: async (request: Request) => (asked.push(request.url), new Response(JSON.stringify({ keys: [key.jwk] }))) } }
    forgetKeys()
    const rest = world()
    const network = (async (input: RequestInfo | URL, init?: RequestInit) => (new URL(String(input)).origin === ISSUER ? new Response('', { status: 522 }) : rest(input, init))) as typeof fetch
    const response = await handle(new Request('http://worker/api/photos/mine', { headers: { cookie: `id_token=${await token()}`, origin: ORIGIN } }), withBinding, network)
    expect(response.status).toBe(200)
    expect(asked).toEqual([`${ISSUER}/.well-known/jwks.json`])
  })

  it('has none of the routes of the editor', async () => {
    for (const path of ['/repo/index', '/live', '/activity']) expect((await call('GET', path)).status, path).toBe(404)
    expect((await call('POST', '/hook/github', {})).status).toBe(404)
  })
})

describe('the link of an album', () => {
  it('is the name of the album and a code of four letters (the first bytes of the HMAC-SHA256 of album and version)', async () => {
    expect(await linkOf('2')).toBe('lichterfest-2026-86mh')
    expect(await linkToken(SECRET, ALBUM, '2')).toBe('86mh')
    expect(await linkToken(SECRET, ALBUM, '2', 'Größe & Ärger!')).toBe('groesse-aerger-86mh')
  })

  it('opens the album whatever stands in front of the code, and whatever its case', async () => {
    withAlbum()
    for (const token of ['kx2c', 'anything-kx2c', 'LICHTERFEST-2026-KX2C']) {
      expect((await call('POST', '/photos/album/info', { token }, { cookie: null })).body.album.name).toBe('Lichterfest 2026')
    }
  })

  it('stops somebody who keeps trying codes', async () => {
    withAlbum()
    forgetIndexes()
    const attempt = () => handle(new Request('http://worker/api/photos/album/info', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7' }, body: JSON.stringify({ token: 'zzzz' }) }), env, world())
    for (let i = 0; i < 20; i++) expect((await attempt()).status).toBe(404)
    expect((await attempt()).status).toBe(429)
  })

  it('opens the album it is made for, as often as it is used and by whoever has it', async () => {
    withAlbum()
    const first = await call('POST', '/photos/album/info', { token: await linkOf() }, { cookie: null })
    expect(first.body.album).toEqual({ id: ALBUM, name: 'Lichterfest 2026' })
    expect((await call('POST', '/photos/album/info', { token: await linkOf() }, { cookie: null })).status).toBe(200)
  })

  const refused = async (token: unknown) => {
    const answer = await call('POST', '/photos/album/info', { token }, { cookie: null })
    return [answer.status, answer.body.error]
  }

  it('does not open for a wrong mac or something that is no link, and says it is invalid', async () => {
    withAlbum()
    const token = await linkOf()
    const wrong = `lichterfest-2026-${token.endsWith('aaaa') ? 'bbbb' : 'aaaa'}`
    for (const bad of [wrong, token.slice(0, -1), 'x', 'lichterfest-2026.kx2c', undefined]) {
      expect(await refused(bad)).toEqual([404, 'Der Link ist leider ungültig.'])
    }
  })

  it('does not open an album that is not on main', async () => {
    const other = '01m9' + 'd'.repeat(22)
    expect(await refused(await linkToken(SECRET, other, '1', 'Anderes'))).toEqual([404, 'Der Link ist leider ungültig.'])
    expect(await refused(await linkToken(SECRET, other, '2', 'Anderes'))).toEqual([404, 'Der Link ist leider ungültig.'])
  })

  it('says why a link stopped working: ended, after its last day, or renewed', async () => {
    const token = await linkOf()
    withAlbum('')
    expect(await refused(token)).toEqual([404, 'Das Hochladen ist beendet.'])
    withAlbum('upload: false\n')
    expect(await refused(token)).toEqual([404, 'Das Hochladen ist beendet.'])
    withAlbum('upload: true\nupload_until: "2020-01-01"\n')
    expect(await refused(token)).toEqual([404, 'Der Link ist abgelaufen.'])
    withAlbum('upload: true\nupload_until: "2999-12-31"\n')
    expect((await call('POST', '/photos/album/info', { token }, { cookie: null })).status).toBe(200)
    withAlbum('upload: true\nupload_links:\n  - version: "1"\n    ended: "2026-12-15"\n  - version: "2"\n    from: "2026-12-15"\n    by: sven\n')
    expect(await refused(token)).toEqual([404, 'Der Link wurde erneuert.'])
    expect((await call('POST', '/photos/album/info', { token: await linkOf('2') }, { cookie: null })).status).toBe(200)
    expect(await refused(await linkOf('3'))).toEqual([404, 'Der Link ist leider ungültig.'])
  })
})

describe('POST /photos/album/files', () => {
  it('signs uploads for what is not in the bucket, and only for pictures', async () => {
    withAlbum()
    const token = await linkOf()
    haveBucket(mainPath(sha('a')), 1)
    const answer = await call('POST', '/photos/album/files', { token, files: [{ path: mainPath(sha('a')), mime: 'image/jpeg', bytes: 1 }, { path: previewPath(sha('a'), sha('b')), mime: 'image/jpeg', bytes: 300 }] }, { cookie: null })
    expect(answer.status).toBe(200)
    expect(answer.body.files[1].exists).toBe(false)
    expect(answer.body.files[1].url).toContain('X-Amz-Signature')
    expect((await call('POST', '/photos/album/files', { token, files: [{ path: mainPath(sha('a')), mime: 'application/pdf', bytes: 5 }] }, { cookie: null })).status).toBe(400)
    expect((await call('POST', '/photos/album/files', { token, files: [{ path: 'files/x', mime: 'image/jpeg', bytes: 5 }] }, { cookie: null })).status).toBe(400)
    expect((await call('POST', '/photos/album/files', { token, files: [{ path: mainPath(sha('a')), mime: 'image/jpeg', bytes: 50 * 1024 ** 2 }] }, { cookie: null })).status).toBe(400)
    expect((await call('POST', '/photos/album/files', { token: 'nope', files: [] }, { cookie: null })).status).toBe(404)
  })
})

describe('POST /photos/album/pictures', () => {
  it('adds a picture to the album for somebody without an account, marked by the hash of their batch and by nobody', async () => {
    withAlbum()
    ready()
    const answer = await call('POST', '/photos/album/pictures', upload({ token: await linkOf(), batch: BATCH }), { cookie: null })
    expect(answer.status).toBe(201)
    const picture = main_().get(entryPath('object', answer.body.ids[0]))!
    expect(picture).toContain('type: "object:image"')
    expect(picture).toContain(`parent: "${ALBUM}"`)
    const uploaded = dataOf(entryPath('object', answer.body.ids[0])).uploaded
    expect(uploaded).toEqual({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), link: '1', batch: await batchHashOf(BATCH) })
    expect(picture).not.toContain('tags')
    expect(picture).not.toContain(BATCH)
    expect(picture).not.toContain('owner')
    expect(picture).toContain(`path: "${previewPath(sha('a'), sha('b'))}"`)
    expect(main_().has(entryPath('account', SUB))).toBe(false)
    expect(gh.calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/git/refs/heads/main'))).toBe(true)
  })

  it('works for several people with the same link, and again and again', async () => {
    withAlbum()
    ready()
    const token = await linkOf()
    const a = await call('POST', '/photos/album/pictures', upload({ token, batch: BATCH }), { cookie: null })
    const b = await call('POST', '/photos/album/pictures', upload({ token, batch: 'e'.repeat(32) }), { cookie: null })
    expect([a.status, b.status]).toEqual([201, 201])
    expect(a.body.ids[0]).not.toBe(b.body.ids[0])
  })

  it('makes the person the owner when they are signed in, and makes their account if there is none, never a person', async () => {
    withAlbum()
    ready()
    const answer = await call('POST', '/photos/album/pictures', upload({ token: await linkOf() }))
    expect(answer.status).toBe(201)
    const picture = main_().get(entryPath('object', answer.body.ids[0]))!
    expect(picture).toContain(`owner: "${SUB}"`)
    expect(dataOf(entryPath('object', answer.body.ids[0])).uploaded).toEqual({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), link: '1' })
    const person = main_().get(entryPath('account', SUB))!
    expect(person).toContain('handle: "anna"')
    expect([...main_().values()].some((file) => /type: "?person/.test(file))).toBe(false)
  })

  it('does not write the person again, so what was changed in them stays', async () => {
    withAlbum()
    ready()
    const token = await linkOf()
    await call('POST', '/photos/album/pictures', upload({ token }))
    const personPath = entryPath('account', SUB)
    main_().set(personPath, main_().get(personPath)!.replace('name: "anna"', 'name: "Anna Müller"'))
    await call('POST', '/photos/album/pictures', upload({ token }))
    expect(main_().get(personPath)).toContain('name: "Anna Müller"')
  })

  it('wants a batch when nobody is signed in, the files in the bucket, and valid input', async () => {
    withAlbum()
    const token = await linkOf()
    ready()
    expect((await call('POST', '/photos/album/pictures', upload({ token }), { cookie: null })).status).toBe(400)
    expect((await call('POST', '/photos/album/pictures', upload({ token, batch: 'short' }), { cookie: null })).status).toBe(400)
    expect((await call('POST', '/photos/album/pictures', { token, batch: BATCH, pictures: [] }, { cookie: null })).status).toBe(400)
    expect((await call('POST', '/photos/album/pictures', { token, batch: BATCH, pictures: [{ file: { ...main(sha('a')), mime: 'application/pdf' } }] }, { cookie: null })).status).toBe(400)
    store = fakeStore('your-objectstorage.com')
    haveBucket(mainPath(sha('a')), 2000)
    expect((await call('POST', '/photos/album/pictures', upload({ token, batch: BATCH }), { cookie: null })).status).toBe(409)
    expect([...main_().keys()].filter((k) => k.includes('objects'))).toEqual([])
  })

  it('takes the title from the file name when there is none', async () => {
    withAlbum()
    ready()
    const answer = await call('POST', '/photos/album/pictures', { token: await linkOf(), batch: BATCH, pictures: [{ file: { ...main(sha('a')), variants: [preview(sha('a'), sha('b'))] } }] }, { cookie: null })
    expect(main_().get(entryPath('object', answer.body.ids[0]))).toContain('title: "Hafen"')
  })

  it('does not add to an album whose link is wrong', async () => {
    withAlbum()
    ready()
    expect((await call('POST', '/photos/album/pictures', upload({ token: 'lichterfest-2026-zzzz', batch: BATCH }), { cookie: null })).status).toBe(404)
  })
})

describe('POST /photos/album/mine', () => {
  it('lists what this browser and this person put into the album, and nothing else', async () => {
    withAlbum()
    ready()
    const anonymous = (await call('POST', '/photos/album/pictures', upload({ token: await linkOf(), batch: BATCH }), { cookie: null })).body.ids[0] as string
    const other = (await call('POST', '/photos/album/pictures', upload({ token: await linkOf(), batch: 'e'.repeat(32) }), { cookie: null })).body.ids[0] as string
    const own = (await call('POST', '/photos/album/pictures', upload({ token: await linkOf() }))).body.ids[0] as string
    const batch = await call('POST', '/photos/album/mine', { token: await linkOf(), batch: BATCH }, { cookie: null })
    expect(batch.body.pictures.map((p: { id: string }) => p.id)).toEqual([anonymous])
    expect(batch.body.pictures[0].preview).toContain('preview-400')
    const person = await call('POST', '/photos/album/mine', { token: await linkOf() })
    expect(person.body.pictures.map((p: { id: string }) => p.id)).toEqual([own])
    expect(other).not.toBe(anonymous)
    expect((await call('POST', '/photos/album/mine', { token: 'x.y' }, { cookie: null })).status).toBe(404)
  })
})

describe('POST /photos/album/remove', () => {
  it('takes a picture out again for whoever put it there, and for nobody else', async () => {
    withAlbum()
    ready()
    const token = await linkOf()
    const anonymous = (await call('POST', '/photos/album/pictures', upload({ token, batch: BATCH }), { cookie: null })).body.ids[0] as string
    const own = (await call('POST', '/photos/album/pictures', upload({ token }))).body.ids[0] as string
    expect((await call('POST', '/photos/album/remove', { token, id: anonymous }, { cookie: null })).status).toBe(404)
    expect((await call('POST', '/photos/album/remove', { token, id: anonymous, batch: 'e'.repeat(32) }, { cookie: null })).status).toBe(404)
    expect((await call('POST', '/photos/album/remove', { token, id: own }, { cookie: null })).status).toBe(404)
    expect((await call('POST', '/photos/album/remove', { token, id: anonymous, batch: BATCH }, { cookie: null })).status).toBe(200)
    expect(main_().has(entryPath('object', anonymous))).toBe(false)
    expect((await call('POST', '/photos/album/remove', { token, id: anonymous, batch: BATCH }, { cookie: null })).status).toBe(404)
    expect((await call('POST', '/photos/album/remove', { token, id: own })).status).toBe(200)
    expect(main_().has(entryPath('object', own))).toBe(false)
    expect((await call('POST', '/photos/album/mine', { token, batch: BATCH }, { cookie: null })).body.pictures).toEqual([])
  })

  it('does not remove what is no picture of this album, or with a wrong link', async () => {
    withAlbum()
    ready()
    const token = await linkOf()
    expect((await call('POST', '/photos/album/remove', { token, id: ALBUM, batch: BATCH }, { cookie: null })).status).toBe(404)
    expect((await call('POST', '/photos/album/remove', { token: 'x.y', id: 'a'.repeat(20), batch: BATCH }, { cookie: null })).status).toBe(404)
    expect(main_().has(entryPath('folder', ALBUM))).toBe(true)
  })
})

describe('the open editors are told', () => {
  it('hears of a change to a picture at once', async () => {
    withAlbum()
    ready()
    const sent: unknown[] = []
    const hubbed = { ...env, HUB: { idFromName: () => 'hub', get: () => ({ fetch: async (request: Request) => (sent.push(JSON.parse(await request.text())), new Response(null, { status: 204 })) }) } } as unknown as Env
    forgetIndexes()
    const id = (await call('POST', '/photos/album/pictures', upload({ token: await linkOf(), batch: BATCH }))).body.ids[0] as string
    const before = sent.length
    forgetIndexes()
    const answer = await handle(
      new Request(`http://worker/api/photos/pictures/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `id_token=${await token()}` }, body: JSON.stringify({ title: 'Neu' }) }),
      hubbed,
      world(),
    )
    expect(answer.status).toBeLessThan(300)
    expect(sent.length).toBeGreaterThan(before)
    expect(sent.at(-1)).toMatchObject({ type: 'push', ref: 'refs/heads/main' })
  })
})

describe('POST /photos/claim', () => {
  const addAnonymous = async (batch = BATCH) => {
    ready()
    return (await call('POST', '/photos/album/pictures', upload({ token: await linkOf(), batch }), { cookie: null })).body.ids[0] as string
  }

  it('makes the pictures of a batch the signed-in person’s', async () => {
    withAlbum()
    const id = await addAnonymous()
    const answer = await call('POST', '/photos/claim', { batch: BATCH })
    expect(answer.body.claimed).toBe(1)
    expect(answer.body.pictures.map((p: { id: string }) => p.id)).toEqual([id])
    expect(dataOf(entryPath('object', id)).owner).toBe(SUB)
    expect(dataOf(entryPath('account', SUB)).handle).toBe('anna')
    // without a name from the sign-in service the person file falls back to the handle
    expect(dataOf(entryPath('account', SUB)).name).toBe('anna')
  })

  it('takes only the pictures of that batch, not other pictures without an owner', async () => {
    withAlbum()
    const id = await addAnonymous()
    const other = await addAnonymous('e'.repeat(32))
    main_().set(entryPath('object', ARCHIVE), `id: "${ARCHIVE}"\ntype: "object:image"\ntitle: "Archiv"\nparent: "${ALBUM}"\n`)
    const answer = await call('POST', '/photos/claim', { batch: BATCH })
    expect(answer.body.pictures.map((p: { id: string }) => p.id)).toEqual([id])
    expect([dataOf(entryPath('object', other)).owner, dataOf(entryPath('object', ARCHIVE)).owner]).toEqual([undefined, undefined])
  })

it('writes the real name into the person file, and follows a change of it; nothing else of the profile goes there', async () => {
  withAlbum()
  await addAnonymous()
  await call('POST', '/photos/claim', { batch: BATCH }, { name: 'Anna Müller' })
  expect(dataOf(entryPath('account', SUB)).name).toBe('Anna Müller')
  expect(main_().get(entryPath('account', SUB))).not.toMatch(/phone|email|last_seen/)
  await addAnonymous()
  await call('POST', '/photos/claim', { batch: BATCH }, { name: 'Anna Meier' })
  expect(dataOf(entryPath('account', SUB)).name).toBe('Anna Meier')
  expect(dataOf(entryPath('account', SUB)).handle).toBe('anna')
})

  it('does not take what already is somebody’s, and does nothing for a batch without pictures', async () => {
    withAlbum()
    const id = await addAnonymous()
    await call('POST', '/photos/claim', { batch: BATCH })
    const other = await call('POST', '/photos/claim', { batch: BATCH }, { sub: OTHER, handle: 'berta' })
    expect(other.body).toEqual({ claimed: 0, pictures: [] })
    expect(dataOf(entryPath('object', id)).owner).toBe(SUB)
    expect((await call('POST', '/photos/claim', { batch: 'd'.repeat(32) })).body).toEqual({ claimed: 0, pictures: [] })
    expect((await call('POST', '/photos/claim', { batch: 'x' })).status).toBe(400)
    expect((await call('POST', '/photos/claim', { batch: BATCH }, { cookie: null })).status).toBe(401)
  })
})

describe('the pictures of a person', () => {
  const addAs = async (sub: string, handleName: string) => {
    ready(sub)
    return (await call('POST', '/photos/album/pictures', upload({ token: await linkOf() }), { sub, handle: handleName })).body.ids[0] as string
  }

  it('lists the pictures a person is the owner of, and not those of others or those that only mention them', async () => {
    withAlbum()
    const mine = await addAs(SUB, 'anna')
    const theirs = await addAs(OTHER, 'berta')
    main_().set(entryPath('object', ABOUT), `id: "${ABOUT}"\ntype: "object:image"\ntitle: "Über Anna"\nparent: "${ALBUM}"\nabout:\n  - value: "${SUB}"\n`)
    const answer = await call('GET', '/photos/mine')
    expect(answer.status).toBe(200)
    expect(answer.body.handle).toBe('anna')
    expect(answer.body.pictures.map((p: any) => p.id)).toEqual([mine])
    expect(answer.body.pictures[0]).toMatchObject({ title: 'Hafen', album: 'Lichterfest 2026', preview: previewPath(sha('a'), sha('b'), SUB), sha256: sha('a') })
    expect(theirs).not.toBe(mine)
  })

  it('leaves out an archive picture the person lent (owner, but it did not come in on the photo site): it is no picture of theirs to change', async () => {
    withAlbum()
    ready()
    main_().set(entryPath('object', LENT), `id: "${LENT}"\ntype: "object:image"\ntitle: "Geliehen"\nparent: "${ALBUM}"\nowner: "${SUB}"\n`)
    expect((await call('GET', '/photos/mine')).body.pictures).toEqual([])
    expect((await call('PATCH', `/photos/pictures/${LENT}`, { title: 'Anders' })).status).toBe(404)
    expect(dataOf(entryPath('object', LENT)).title).toBe('Geliehen')
  })

  it('reads the file of a picture only once while it does not change, and shows a change at once', async () => {
    withAlbum()
    const id = await addAs(SUB, 'anna')
    const reads = vi.spyOn(gh, 'fn')
    // The reads of the picture alone (each request here also reads and indexes everything, as a new Worker without the index of CI does).
    const readsOfPicture = () =>
      reads.mock.calls.map(([, init]) => String(init?.body ?? '')).filter((body) => body.includes(entryPath('object', id)) && !body.includes(entryPath('folder', ALBUM))).length
    expect((await call('GET', '/photos/mine')).body.pictures[0].title).toBe('Hafen')
    const first = readsOfPicture()
    expect((await call('GET', '/photos/mine')).body.pictures[0].title).toBe('Hafen')
    expect(readsOfPicture()).toBe(first)
    await call('PATCH', `/photos/pictures/${id}`, { title: 'Hafen am Abend' })
    expect((await call('GET', '/photos/mine')).body.pictures[0].title).toBe('Hafen am Abend')
  })

  it('brings the file of the person up to date when the person opens their page: handle and name from the sign-in service', async () => {
    withAlbum()
    main_().set(entryPath('account', SUB), `id: "${SUB}"\ntype: "account"\nname: "Anna Müller"\n`)
    const answer = await call('GET', '/photos/mine', undefined, { name: 'Anna Müller' })
    expect(answer.status).toBe(200)
    expect(dataOf(entryPath('account', SUB)).handle).toBe('anna')
    expect(dataOf(entryPath('account', SUB)).name).toBe('Anna Müller')
    // nothing to write the second time
    const before = main_().get(entryPath('account', SUB))
    await call('GET', '/photos/mine', undefined, { name: 'Anna Müller' })
    expect(main_().get(entryPath('account', SUB))).toBe(before)
  })

  it('follows a new handle, and takes it from another account that still has it in the data', async () => {
    withAlbum()
    main_().set(entryPath('account', SUB), `id: "${SUB}"\ntype: "account"\nname: "Anna Müller"\nhandle: "anna-alt"\n`)
    main_().set(entryPath('account', OTHER), `id: "${OTHER}"\ntype: "account"\nname: "Anna Meier"\nhandle: "anna"\n`)
    expect((await call('GET', '/photos/mine', undefined, { name: 'Anna Müller' })).status).toBe(200)
    expect(dataOf(entryPath('account', SUB)).handle).toBe('anna')
    expect(dataOf(entryPath('account', OTHER))).toEqual({ id: OTHER, type: 'account', name: 'Anna Meier' })
  })

  it('changes a picture of the person: title, caption, alt text', async () => {
    withAlbum()
    const id = await addAs(SUB, 'anna')
    const done = await call('PATCH', `/photos/pictures/${id}`, { title: 'Hafen am Abend', caption: 'Die Lichter', alt: 'Boote' })
    expect(done.status).toBe(200)
    expect(dataOf(entryPath('object', id))).toMatchObject({ title: 'Hafen am Abend', caption: 'Die Lichter', alt: 'Boote' })
    expect((await call('PATCH', `/photos/pictures/${id}`, { title: '' })).status).toBe(400)
  })

  it('changes the license of a picture, only to a known one; new pictures start with CC BY', async () => {
    withAlbum()
    const id = await addAs(SUB, 'anna')
    expect(dataOf(entryPath('object', id))).toMatchObject({ license: 'cc_by' })
    expect((await call('PATCH', `/photos/pictures/${id}`, { license: 'cc0' })).status).toBe(200)
    expect(dataOf(entryPath('object', id))).toMatchObject({ license: 'cc0' })
    expect((await call('PATCH', `/photos/pictures/${id}`, { license: 'wtfpl' })).status).toBe(400)
  })

  it('removes a picture of the person, and nobody else’s', async () => {
    withAlbum()
    const id = await addAs(SUB, 'anna')
    const theirs = await addAs(OTHER, 'berta')
    expect((await call('DELETE', `/photos/pictures/${theirs}`)).status).toBe(404)
    expect((await call('PATCH', `/photos/pictures/${theirs}`, { title: 'x' })).status).toBe(404)
    expect(main_().has(entryPath('object', theirs))).toBe(true)
    expect((await call('DELETE', `/photos/pictures/${id}`)).status).toBe(200)
    expect(main_().has(entryPath('object', id))).toBe(false)
  })

  it('leaves what the team has transcribed from a picture when that is changed, and removes it with the picture', async () => {
    withAlbum()
    const id = await addAs(SUB, 'anna')
    const path = entryPath('object', id)
    const digest = 'a1'.repeat(20)
    main_().set(path, main_().get(path)!.replace(/( +)(sha256: "?([0-9a-f]{12})[^\n]*)/, (_, pad, line) => `${pad}${line}\n${pad}transcript:\n${pad}  digest: "${digest}"`))
    const text = path.replace('.yaml', `.${/sha256: "?([0-9a-f]{12})/.exec(main_().get(path)!)![1]}.txt`)
    main_().set(text, 'Gruß\n')
    expect((await call('PATCH', `/photos/pictures/${id}`, { title: 'Neu' })).status).toBe(200)
    expect(main_().get(path)).toContain(digest)
    expect(main_().get(text)).toBe('Gruß\n')
    expect((await call('DELETE', `/photos/pictures/${id}`)).status).toBe(200)
    expect([main_().has(path), main_().has(text)]).toEqual([false, false])
  })
})

describe('the own stream: POST /photos/files and /photos/pictures', () => {
  it('needs a person with a handle, and the files in the bucket first', async () => {
    expect((await call('POST', '/photos/pictures', upload(), { cookie: null })).status).toBe(401)
    expect((await call('POST', '/photos/files', { files: [{ path: mainPath(sha('a')), mime: 'image/jpeg', bytes: 2000 }] }, { handle: null })).status).toBe(403)
    const missing = await call('POST', '/photos/pictures', upload())
    expect(missing.status).toBe(409)
  })

  it('makes the entries of the person in the album of their stream, that the person can change and see in their list', async () => {
    ready()
    const made = await call('POST', '/photos/pictures', { pictures: [{ title: 'Hafen', caption: 'Am Abend', file: { ...main(sha('a')), variants: [preview(sha('a'), sha('b'))] } }] })
    expect(made.status).toBe(201)
    const [id] = made.body.ids
    const data = dataOf(entryPath('object', id))
    expect(data).toMatchObject({ title: 'Hafen', caption: 'Am Abend', owner: SUB, license: 'cc_by' })
    expect(data.parent).toBe(personAlbumId(SUB))
    expect(data.uploaded).toEqual({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    expect(data.tags).toBeUndefined()
    const mine = await call('GET', '/photos/mine')
    expect(mine.body.pictures.map((p: { id: string }) => p.id)).toEqual([id])
    expect(mine.body.pictures[0].album).toBeUndefined()
  })

  it('makes Alben › Personen › the person when they are missing, all in the one commit with the pictures', async () => {
    ready()
    const made = await call('POST', '/photos/pictures', upload(), { name: 'Anna Beispiel' })
    expect(made.status).toBe(201)
    const album = dataOf(entryPath('folder', personAlbumId(SUB)))
    expect(album).toEqual({ id: personAlbumId(SUB), type: 'folder', subtype: 'album', parent: PEOPLE_FOLDER_ID, of: 'object', name: 'Anna Beispiel' })
    const people = dataOf(entryPath('folder', PEOPLE_FOLDER_ID))
    expect(people).toMatchObject({ type: 'folder', of: 'object', name: 'Personen' })
    expect(dataOf(entryPath('folder', people.parent as string))).toMatchObject({ type: 'folder', of: 'object', name: 'Alben' })
    expect(personAlbumId(SUB)).not.toBe(SUB)
    expect(personAlbumId(SUB)).toMatch(/^[0-7][0-9a-hjkmnp-tv-z]{25}$/)
  })

  it('puts Personen into the Alben that are there, and leaves folders alone that are there, renamed or moved', async () => {
    ready()
    main_().set(entryPath('folder', ALBUM), `id: "${ALBUM}"\ntype: "folder"\nof: "object"\nname: "Alben"\n`)
    await call('POST', '/photos/pictures', upload())
    expect(dataOf(entryPath('folder', PEOPLE_FOLDER_ID)).parent).toBe(ALBUM)
    main_().set(entryPath('folder', PEOPLE_FOLDER_ID), `id: "${PEOPLE_FOLDER_ID}"\ntype: "folder"\nof: "object"\nname: "Leute"\n`)
    main_().set(entryPath('folder', personAlbumId(SUB)), `id: "${personAlbumId(SUB)}"\ntype: "folder:album"\nparent: "${PEOPLE_FOLDER_ID}"\nof: "object"\nname: "Annas Stream"\n`)
    haveBucket(mainPath(sha('c'), SUB), 2000)
    const second = await call('POST', '/photos/pictures', { pictures: [{ file: main(sha('c')) }] })
    expect(second.status).toBe(201)
    expect(dataOf(entryPath('folder', PEOPLE_FOLDER_ID)).name).toBe('Leute')
    expect(dataOf(entryPath('folder', personAlbumId(SUB))).name).toBe('Annas Stream')
    expect(dataOf(entryPath('object', second.body.ids[0])).parent).toBe(personAlbumId(SUB))
  })

  it('puts the files of the person into their own folder, and signs no other', async () => {
    const own = await call('POST', '/photos/files', { files: [{ path: mainPath(sha('a'), SUB), mime: 'image/jpeg', bytes: 2000 }] })
    expect(own.status).toBe(200)
    expect((await call('POST', '/photos/files', { files: [{ path: mainPath(sha('a')), mime: 'image/jpeg', bytes: 2000 }] })).status).toBe(400)
    expect((await call('POST', '/photos/files', { files: [{ path: mainPath(sha('a'), OTHER), mime: 'image/jpeg', bytes: 2000 }] })).status).toBe(400)
    ready(SUB)
    const made = await call('POST', '/photos/pictures', upload())
    const file = (dataOf(entryPath('object', made.body.ids[0])).files as any[])[0]
    expect(file.path).toBe(mainPath(sha('a'), SUB))
    expect(file.variants[0].path).toBe(previewPath(sha('a'), sha('b'), SUB))
  })

  it('refuses a picture the person has put up already, also twice at once, and in an album', async () => {
    withAlbum()
    ready(SUB)
    expect((await call('POST', '/photos/pictures', upload())).status).toBe(201)
    const again = await call('POST', '/photos/pictures', upload())
    expect([again.status, again.body.error]).toEqual([409, '„Hafen.jpg“: schon hochgeladen.'])
    expect((await call('POST', '/photos/album/pictures', upload({ token: await linkOf() }))).status).toBe(409)
    haveBucket(mainPath(sha('c'), SUB), 2000)
    expect((await call('POST', '/photos/pictures', { pictures: [{ file: main(sha('c')) }, { file: main(sha('c')) }] })).status).toBe(409)
    // somebody else may put up the same picture: it is their copy
    ready(OTHER)
    expect((await call('POST', '/photos/pictures', upload(), { sub: OTHER, handle: 'berta' })).status).toBe(201)
  })

  it('takes the file name as the title when there is none', async () => {
    ready()
    const made = await call('POST', '/photos/pictures', upload({ pictures: [{ file: { ...main(sha('a')), variants: [preview(sha('a'), sha('b'))] } }] }))
    expect(dataOf(entryPath('object', made.body.ids[0])).title).toBe('Hafen')
  })
})

describe('the files of a removed picture', () => {
  const stored = () => [...store.files.keys()].sort()
  const files = (owner?: string) => [mainPath(sha('a'), owner), previewPath(sha('a'), sha('b'), owner)].sort()

  it('leave the store when the person removes the picture: from their own folder, at once, without asking anything else', async () => {
    withAlbum()
    ready(SUB)
    const { body } = await call('POST', '/photos/pictures', upload())
    expect(stored()).toEqual(files(SUB))
    const before = gh.calls.length
    expect((await call('DELETE', `/photos/pictures/${body.ids[0]}`)).status).toBe(200)
    expect(stored()).toEqual([])
    expect(gh.calls.slice(before).some((c) => c.url.includes('/pulls') || JSON.stringify(c.body ?? '').includes('pullRequests('))).toBe(false) // the open submissions are not asked
  })

  it('leave the store when it is taken out of an album', async () => {
    withAlbum()
    ready(undefined)
    const link = await linkOf()
    const { body } = await call('POST', '/photos/album/pictures', { ...upload(), token: link, batch: BATCH }, { cookie: null })
    expect((await call('POST', '/photos/album/remove', { token: link, batch: BATCH, id: body.ids[0] }, { cookie: null })).status).toBe(200)
    expect(stored()).toEqual([])
  })

  it('are a copy of their own for every person who puts the same picture up: one goes, the other stays', async () => {
    withAlbum()
    ready(SUB, OTHER)
    const first = (await call('POST', '/photos/pictures', upload())).body.ids[0]
    const second = (await call('POST', '/photos/pictures', upload(), { sub: OTHER, handle: 'berta' })).body.ids[0]
    await call('DELETE', `/photos/pictures/${first}`)
    expect(stored()).toEqual(files(OTHER))
    await call('DELETE', `/photos/pictures/${second}`, undefined, { sub: OTHER, handle: 'berta' })
    expect(stored()).toEqual([])
  })

  it('of the shared folder stay while another entry has the same file, and go with the last one', async () => {
    withAlbum()
    ready(undefined)
    const link = await linkOf()
    const first = (await call('POST', '/photos/album/pictures', { ...upload(), token: link, batch: BATCH }, { cookie: null })).body.ids[0]
    const second = (await call('POST', '/photos/album/pictures', { ...upload(), token: link, batch: 'e'.repeat(32) }, { cookie: null })).body.ids[0]
    await call('POST', '/photos/album/remove', { token: link, batch: BATCH, id: first }, { cookie: null })
    expect(stored()).toEqual(files())
    await call('POST', '/photos/album/remove', { token: link, batch: 'e'.repeat(32), id: second }, { cookie: null })
    expect(stored()).toEqual([])
  })

  it('are no reason to refuse the removal when it cannot be told whether they are used', async () => {
    withAlbum()
    ready()
    const { body } = await call('POST', '/photos/pictures', upload())
    main_().set(entryPath('object', OTHER), 'kaputt: [')
    expect((await call('DELETE', `/photos/pictures/${body.ids[0]}`)).status).toBe(200)
    expect(main_().has(entryPath('object', body.ids[0]))).toBe(false)
    expect(stored()).toEqual(files(undefined))
  })

  it('are found by the clean-up at night', async () => {
    ready()
    gh.branches.set('artifacts', new Map([['index.json', JSON.stringify({ version: 4, commit: 'base-snapshot', entries: [] })]]))
    forgetIndexes()
    await cleanUp(env, world())
    expect(stored()).toEqual([])
    await expect(cleanUp({ ...env, S3_BUCKET: undefined }, world())).rejects.toThrow(/storage/)
  })
})

describe('within the limit of requests of Cloudflare', () => {
  const hex = (i: number) => i.toString(16).padStart(64, '0')
  const stored = () => [...store.files.keys()].sort()
  // A real bucket lists 1000 keys at a time.
  beforeEach(() => {
    store = fakeStore('your-objectstorage.com', 1000)
  })
  /** Open submissions that each change a few pictures, as many as are looked into. */
  const submissions = () => {
    for (let n = 1; n <= MAX_OPEN; n++) {
      const ref = `vorschlag-${n}`
      const changed = [1, 2, 3].map((k) => [entryPath('object', '01m9' + String(n * 10 + k).padStart(22, 'x')), `id: x\ntype: object:image\ntitle: Bild\nfiles:\n  - role: main\n    sha256: ${hex(9000 + n * 10 + k)}\n`] as const)
      gh.branches.set(ref, new Map([...main_(), ...changed]))
      gh.pulls.push({ number: n, state: 'open', head: { ref, sha: `head-${ref}` }, base: { ref: 'main', sha: 'base-snapshot' } })
    }
  }

  it('puts a full lot of pictures into the stream of a person in one run', async () => {
    const pictures = Array.from({ length: MAX_PICTURES }, (_, i) => {
      haveBucket(mainPath(hex(i), SUB), 2000)
      haveBucket(previewPath(hex(i), hex(i + 500), SUB), 300)
      return { title: `Bild ${i}`, file: { ...main(hex(i)), variants: [preview(hex(i), hex(i + 500))] } }
    })
    const made = await call('POST', '/photos/pictures', { pictures })
    expect(made.status).toBe(201)
    expect(made.body.ids).toHaveLength(MAX_PICTURES)
  })

  it('takes a picture of the shared folder out of an album while the most submissions are open, and its files go', async () => {
    withAlbum()
    ready(undefined)
    const link = await linkOf()
    const { body } = await call('POST', '/photos/album/pictures', { ...upload(), token: link, batch: BATCH }, { cookie: null })
    submissions()
    expect((await call('POST', '/photos/album/remove', { token: link, batch: BATCH, id: body.ids[0] }, { cookie: null })).status).toBe(200)
    expect(stored()).toEqual([])
  })

  it('cleans up as much as one run may at night, and the rest the nights after', async () => {
    for (let i = 0; i < 40; i++) {
      haveBucket(mainPath(hex(i)), 2000)
      haveBucket(previewPath(hex(i), hex(i + 500)), 300)
    }
    gh.branches.set('artifacts', new Map([['index.json', JSON.stringify({ version: 4, commit: 'base-snapshot', entries: [] })]]))
    submissions()
    forgetIndexes()
    await cleanUp(env, world())
    expect(refused).toBe(0)
    const left = stored().length
    expect(left).toBeGreaterThan(0)
    expect(left).toBeLessThan(80)
    forgetIndexes()
    await cleanUp(env, world())
    expect(stored().length).toBeLessThan(left)
  })

  it('needs at most 40 of the 50 requests in any run of the tests in this file, and no run went over the limit', () => {
    expect(refused).toBe(0)
    expect(most).toBeGreaterThan(10)
    expect(most).toBeLessThanOrEqual(40)
  })
})
