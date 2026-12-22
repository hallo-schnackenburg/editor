import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetAppTokens } from '@editor/lib/app-token'
import { forgetKeys } from '../src/id-token.js'
import { forgetIndexes } from '@editor/lib/index-read'
import { handle, type Env } from '../src/index.js'
import { authorOf, entryPath, nameOf, valuesOf, isSubmissionBranch, readObject, validateEntryYaml } from '@editor/core'
import { env as baseEnv, fakeGitHub } from './support.js'
import { makeKey, signToken } from './id-helpers.js'

const ISSUER = 'https://id.schnackenburg.de'
const ORIGIN = 'https://kalender.schnackenburg.de'
const SUB = '01m9' + 'a'.repeat(22)
const OTHER = '01m9' + 'b'.repeat(22)
const PLATZ = '01m9' + 'c'.repeat(22)
const STADT = '01m9' + 'd'.repeat(22)

const rsa = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', rsa.privateKey))
const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`
const key = await makeKey()

const env: Env = { ...baseEnv, ID_ISSUER: ISSUER, SUGGEST_ORIGINS: ORIGIN, GITHUB_APP_PRIVATE_KEY: pem }

let gh: ReturnType<typeof fakeGitHub>

function world(): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    if (url.origin === ISSUER) return new Response(JSON.stringify({ keys: [key.jwk] }))
    if (url.pathname === '/repos/o/r/installation') return new Response(JSON.stringify({ id: 7 }))
    if (url.pathname === '/app/installations/7/access_tokens') return new Response(JSON.stringify({ token: 'ghs_app', expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 })
    return gh.fn(input, init)
  }) as unknown as typeof fetch
}

async function token(sub = SUB, name: string | null = 'Anna Beispiel', handleName: string | null = 'anna') {
  const exp = Math.floor(Date.now() / 1000) + 3600
  return signToken(key, { iss: ISSUER, sub, iat: exp - 3600, exp, ...(handleName ? { handle: handleName } : {}), ...(name ? { name } : {}) })
}

async function suggest(body: unknown, options: { kind?: string; sub?: string; name?: string | null; handle?: string | null; origin?: string | null; cookie?: string | null } = {}) {
  forgetIndexes()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const origin = options.origin === undefined ? ORIGIN : options.origin
  if (origin) headers.origin = origin
  const cookie = options.cookie === undefined ? `id_token=${await token(options.sub, options.name, options.handle)}` : options.cookie
  if (cookie) headers.cookie = cookie
  const response = await handle(new Request(`http://worker/api/suggestions/${options.kind ?? 'event'}`, { method: 'POST', headers, body: JSON.stringify(body) }), env, world())
  return { status: response.status, body: (await response.json()) as any }
}

const event = (over: Record<string, unknown> = {}) => ({ title: 'Frühjahrsputz', start: '2027-04-03T10:00', ...over })
const submissions = () => [...gh.branches.keys()].filter(isSubmissionBranch)
const filesOf = (branch: string) => gh.branches.get(branch)!
const dataIn = (branch: string, type: string) => [...filesOf(branch)].map(([, text]) => readObject(text)!).filter((d) => d.type === type)

beforeEach(() => {
  forgetKeys()
  forgetAppTokens()
  gh = fakeGitHub({
    [entryPath('place', PLATZ)]: `id: ${PLATZ}\ntype: place:square\nname:\n  - value: Marktplatz\n`,
    [entryPath('organization', STADT)]: `id: ${STADT}\ntype: organization\nname:\n  - value: Stadt Schnackenburg\n`,
  })
})

// Whatever the Worker wrote (its writer quotes every text, the entries made here by hand do not) is right by the schema.
afterEach(() => {
  for (const files of gh.branches.values()) for (const [path, text] of files) if (text.startsWith('id: "')) expect({ path, issues: validateEntryYaml(text) }).toEqual({ path, issues: [] })
})

describe('who may suggest', () => {
  it('needs an allowed page, a token and a name', async () => {
    expect((await suggest(event(), { origin: null })).status).toBe(403)
    expect((await suggest(event(), { origin: 'https://evil.example' })).status).toBe(403)
    expect((await suggest(event(), { cookie: null })).status).toBe(401)
    expect((await suggest(event(), { cookie: 'id_token=garbage' })).status).toBe(401)
    expect((await suggest(event(), { name: null, handle: null })).status).toBe(403)
    expect(submissions()).toEqual([])
  })
})

describe('a suggested event', () => {
  it('becomes a submission that is waiting for review, in the name of the person, and changes nothing on main', async () => {
    const before = new Map(gh.branches.get('main')!)
    const { status, body } = await suggest(event({ end: '2027-04-04', places: [{ id: PLATZ }], organizers: [{ id: STADT }], description: 'Wir putzen.\n\nBis mittags.' }))
    expect(status).toBe(200)
    expect(body.name).toBe('Neuer Termin (Anna Beispiel): Frühjahrsputz')
    expect(gh.branches.get('main')).toEqual(before)

    const [branch] = submissions()
    expect(authorOf(branch)).toBe(`id-${SUB}`)
    expect(gh.pulls).toHaveLength(1)
    expect(gh.pulls[0]).toMatchObject({ title: 'Neuer Termin (Anna Beispiel): Frühjahrsputz', draft: false, state: 'open', head: { ref: branch } })

    const [made] = dataIn(branch, 'event')
    expect(made).toMatchObject({ name: [{ value: 'Frühjahrsputz' }], dates: [{ start: '2027-04-03T10:00', end: '2027-04-04' }], place: [{ value: PLATZ }], organizer: [{ value: STADT }], description: 'Wir putzen.\n\nBis mittags.' })
  })

  it('uses the entry of the same name for a typed place or organizer, and makes one entry for a name that is typed twice', async () => {
    const { status } = await suggest(event({ places: [{ name: ' marktplatz ' }, { name: 'Dorfgemeinschaftshaus' }, { name: 'Dorfgemeinschaftshaus' }], organizers: [{ name: 'Stadt Schnackenburg' }, { name: 'Feuerwehr' }] }))
    expect(status).toBe(200)
    const [branch] = submissions()
    const [made] = dataIn(branch, 'event')
    const newPlaces = dataIn(branch, 'place').filter((p) => nameOf(p) === 'Dorfgemeinschaftshaus')
    const newOrganizations = dataIn(branch, 'organization').filter((o) => nameOf(o) === 'Feuerwehr')
    expect(newPlaces).toHaveLength(1)
    expect(newOrganizations).toHaveLength(1)
    expect(valuesOf(made, 'place')).toEqual([PLATZ, newPlaces[0].id])
    expect(valuesOf(made, 'organizer')).toEqual([STADT, newOrganizations[0].id])
    expect(dataIn(branch, 'place').filter((p) => nameOf(p) === 'Marktplatz')).toHaveLength(1)
  })

  it('refuses what is not valid, and makes nothing', async () => {
    const refused = async (body: unknown, status = 400) => expect((await suggest(body)).status).toBe(status)
    await refused(event({ title: '' }))
    await refused({ start: '2027-04-03' })
    await refused(event({ start: '3. April' }))
    await refused(event({ start: '2027-02-30' }))
    await refused(event({ start: '2027-04-03T25:00' }))
    await refused(event({ end: '2027-04-02' }))
    await refused(event({ places: [{ id: OTHER }] }), 404)
    await refused(event({ organizers: [{ id: PLATZ }] }), 404)
    await refused(event({ places: [{ id: 'nope' }] }))
    await refused(event({ places: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }] }))
    await refused(event({ title: 'x'.repeat(101) }))
    expect(submissions()).toEqual([])
    expect(gh.pulls).toEqual([])
  })

  it('lets a person have three suggestions open, and not more; others are not held back', async () => {
    for (const title of ['Eins', 'Zwei', 'Drei']) expect((await suggest(event({ title }))).status).toBe(200)
    const fourth = await suggest(event({ title: 'Vier' }))
    expect(fourth.status).toBe(429)
    expect(fourth.body.error).toContain('3 Vorschläge offen')
    expect((await suggest(event({ title: 'Vier' }), { sub: OTHER })).status).toBe(200)
    expect(gh.pulls).toHaveLength(4)
    // once one is closed, the next can go
    gh.pulls[0].state = 'closed'
    expect((await suggest(event({ title: 'Fünf' }))).status).toBe(200)
  })

  it('keeps two suggestions of the same title apart', async () => {
    await suggest(event())
    await suggest(event())
    expect(new Set(submissions()).size).toBe(2)
  })
})

describe('a suggested piece of news', () => {
  const news = (over: Record<string, unknown> = {}) => ({ title: 'Neue Bank am Hafen', text: 'Die Bank steht.\n\nSetzt euch.', ...over })

  it('becomes a submission without an author (the account is no person the team knows), makes no person, and changes nothing on main', async () => {
    const ANNA = '01m9' + 'e'.repeat(22)
    gh.branches.get('main')!.set(entryPath('person', ANNA), `id: ${ANNA}\ntype: person\nname:\n  - value: Anna Beispiel\n`)
    gh.branches.get('main')!.set(entryPath('account', SUB), `id: ${SUB}\ntype: account\nname: Anna Beispiel\nhandle: anna\n`)
    const before = new Map(gh.branches.get('main')!)
    const { status, body } = await suggest(news(), { kind: 'news' })
    expect(status).toBe(200)
    expect(body.name).toBe('Neue Neuigkeit (Anna Beispiel): Neue Bank am Hafen')
    expect(gh.branches.get('main')).toEqual(before)
    const [branch] = submissions()
    expect(authorOf(branch)).toBe(`id-${SUB}`)
    const [made] = dataIn(branch, 'content')
    expect(dataIn(branch, 'person').map((p) => p.id)).toEqual([ANNA])
    expect(made).toMatchObject({ kind: 'news', title: 'Neue Bank am Hafen', text: { body: 'Die Bank steht.\n\nSetzt euch.' } })
    expect(made.author).toBeUndefined()
    expect(made.published_at).toBeUndefined()
  })

  it('has the person as author that the team connected the account with, whatever the account is called', async () => {
    const ANNA = '01m9' + 'e'.repeat(22)
    gh.branches.get('main')!.set(entryPath('person', ANNA), `id: ${ANNA}\ntype: person\nname:\n  - value: Anna Müller\n`)
    gh.branches.get('main')!.set(entryPath('account', SUB), `id: ${SUB}\ntype: account\nname: Anna Beispiel\nhandle: anna\nperson: ${ANNA}\n`)
    expect((await suggest(news(), { kind: 'news' })).status).toBe(200)
    expect(dataIn(submissions()[0], 'content')[0].author).toEqual([{ value: ANNA }])
  })

  it('needs a title and a text', async () => {
    expect((await suggest(news({ title: '' }), { kind: 'news' })).status).toBe(400)
    expect((await suggest(news({ text: '  ' }), { kind: 'news' })).status).toBe(400)
    expect((await suggest(news({ text: 'x'.repeat(4001) }), { kind: 'news' })).status).toBe(400)
    expect(submissions()).toEqual([])
  })
})
