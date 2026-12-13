import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appJwt, forgetAppTokens, installationToken, privateKeyDer } from '../src/app-token.js'

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const pem = (label: string, der: Uint8Array) => `-----BEGIN ${label}-----\n${b64(der).replace(/(.{64})/g, '$1\n')}\n-----END ${label}-----\n`
const fromB64Url = (t: string) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const pair = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
// The inner PKCS#1 key of a 2048-bit PKCS#8 key starts after a fixed 26-byte header: this is what GitHub's .pem files hold.
const pkcs1 = pkcs8.slice(26)

beforeEach(() => forgetAppTokens())

describe('privateKeyDer', () => {
  it('takes a PKCS#8 key as it is', () => {
    expect([...privateKeyDer(pem('PRIVATE KEY', pkcs8))]).toEqual([...pkcs8])
  })
  it('wraps a PKCS#1 key (what GitHub gives) into PKCS#8', () => {
    expect([...privateKeyDer(pem('RSA PRIVATE KEY', pkcs1))]).toEqual([...pkcs8])
  })
  it('reads a key with its line breaks written as \\n (as a one-line secret has them)', () => {
    expect([...privateKeyDer(pem('RSA PRIVATE KEY', pkcs1).replace(/\n/g, '\\n'))]).toEqual([...pkcs8])
  })
  it('refuses anything else', () => {
    expect(() => privateKeyDer('nonsense')).toThrow('PEM')
  })
})

describe('appJwt', () => {
  it('is signed with the key and names the App', async () => {
    const env = { GITHUB_CLIENT_ID: 'Iv1.abc', GITHUB_APP_PRIVATE_KEY: pem('RSA PRIVATE KEY', pkcs1) }
    const jwt = await appJwt(env, 1_800_000_000_000)
    const [head, body, signature] = jwt.split('.')
    expect(JSON.parse(atob(head))).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(JSON.parse(new TextDecoder().decode(fromB64Url(body)))).toEqual({ iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: 'Iv1.abc' })
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, fromB64Url(signature), new TextEncoder().encode(`${head}.${body}`))).toBe(true)
  })
  it('needs the key', async () => {
    await expect(appJwt({ GITHUB_CLIENT_ID: 'x' })).rejects.toThrow('GITHUB_APP_PRIVATE_KEY')
  })
})

describe('installationToken', () => {
  const env = { GITHUB_CLIENT_ID: 'Iv1.abc', GITHUB_APP_PRIVATE_KEY: pem('RSA PRIVATE KEY', pkcs1), DATA_REPO: 'o/r' }
  const github = (expires: string) =>
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname
      if (path === '/repos/o/r/installation') return new Response(JSON.stringify({ id: 7 }))
      if (path === '/app/installations/7/access_tokens' && init.method === 'POST') return new Response(JSON.stringify({ token: 'ghs_x', expires_at: expires }), { status: 201 })
      return new Response('{}', { status: 404 })
    }) as unknown as typeof fetch & ReturnType<typeof vi.fn>

  it('asks for a token for the repository only, and keeps it until shortly before it ends', async () => {
    const fetchFn = github('2027-01-15T09:00:00Z')
    const now = Date.parse('2027-01-15T08:00:00Z')
    expect(await installationToken(env, fetchFn, now)).toBe('ghs_x')
    expect(await installationToken(env, fetchFn, now + 30 * 60_000)).toBe('ghs_x')
    expect(fetchFn).toHaveBeenCalledTimes(2)
    const made = JSON.parse(String(fetchFn.mock.calls[1][1].body))
    expect(made).toEqual({ repositories: ['r'] })
    // Within the last minutes it asks again.
    await installationToken(env, fetchFn, now + 57 * 60_000)
    expect(fetchFn).toHaveBeenCalledTimes(4)
  })
})
