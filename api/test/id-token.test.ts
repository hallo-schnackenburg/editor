import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetKeys, readIdPerson, verifyIdToken } from '../src/id-token.js'

const ISSUER = 'https://id.schnackenburg.de'
const env = { ID_ISSUER: ISSUER }
import { makeKey, signToken } from './id-helpers.js'

const NOW = 1_800_000_000_000
const claims = (over = {}) => ({ iss: ISSUER, sub: 'abc', iat: NOW / 1000, exp: NOW / 1000 + 3600, handle: 'anna', ...over })
const keysFetch = (...keys: unknown[]) => vi.fn(async () => new Response(JSON.stringify({ keys }))) as unknown as typeof fetch & ReturnType<typeof vi.fn>

beforeEach(() => forgetKeys())

describe('verifyIdToken', () => {
  it('accepts a token of the service and says who it is', async () => {
    const key = await makeKey()
    expect(await verifyIdToken(await signToken(key, claims()), env, keysFetch(key.jwk), NOW)).toEqual({ sub: 'abc', handle: 'anna', name: null })
  })

  it('carries the name of the person when it has one', async () => {
    const key = await makeKey()
    expect((await verifyIdToken(await signToken(key, claims({ name: 'Anna Müller' })), env, keysFetch(key.jwk), NOW))?.name).toBe('Anna Müller')
  })

  it('does not need a handle', async () => {
    const key = await makeKey()
    const { handle: _, ...bare } = claims()
    expect((await verifyIdToken(await signToken(key, bare), env, keysFetch(key.jwk), NOW))?.handle).toBeNull()
  })

  it('refuses an expired one, one of another issuer, and one that is signed with another key', async () => {
    const key = await makeKey()
    const other = await makeKey()
    const fetchFn = keysFetch(key.jwk)
    expect(await verifyIdToken(await signToken(key, claims({ exp: NOW / 1000 - 1 })), env, fetchFn, NOW)).toBeNull()
    expect(await verifyIdToken(await signToken(key, claims({ iss: 'https://evil.example' })), env, fetchFn, NOW)).toBeNull()
    expect(await verifyIdToken(await signToken({ ...other, kid: key.kid }, claims()), env, fetchFn, NOW)).toBeNull()
  })

  it('refuses another algorithm, garbage and a missing issuer setting', async () => {
    const key = await makeKey()
    const fetchFn = keysFetch(key.jwk)
    expect(await verifyIdToken(await signToken(key, claims(), { alg: 'none' }), env, fetchFn, NOW)).toBeNull()
    expect(await verifyIdToken('garbage', env, fetchFn, NOW)).toBeNull()
    expect(await verifyIdToken(await signToken(key, claims()), {}, fetchFn, NOW)).toBeNull()
  })

  it('keeps the keys for a while, and asks again for a key it does not know', async () => {
    const first = await makeKey('k1')
    const second = await makeKey('k2')
    const fetchFn = keysFetch(first.jwk)
    await verifyIdToken(await signToken(first, claims()), env, fetchFn, NOW)
    await verifyIdToken(await signToken(first, claims()), env, fetchFn, NOW + 1000)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    // The service has a new key: unknown kid, so the keys are fetched again.
    fetchFn.mockImplementation(async () => new Response(JSON.stringify({ keys: [first.jwk, second.jwk] })))
    expect(await verifyIdToken(await signToken(second, claims()), env, fetchFn, NOW + 2000)).not.toBeNull()
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('reads the token from the cookie', async () => {
    const key = await makeKey()
    const request = new Request('https://x', { headers: { cookie: `other=1; id_token=${await signToken(key, claims({ exp: 1 }))}` } })
    // A fresh one is valid for an hour from the real clock.
    const fresh = await signToken(key, claims({ exp: Math.floor(Date.now() / 1000) + 3600 }))
    expect(await readIdPerson(new Request('https://x', { headers: { cookie: `id_token=${fresh}` } }), env, keysFetch(key.jwk))).toEqual({ sub: 'abc', handle: 'anna', name: null })
    expect(await readIdPerson(request, env, keysFetch(key.jwk))).toBeNull()
    expect(await readIdPerson(new Request('https://x'), env, keysFetch(key.jwk))).toBeNull()
  })
})
