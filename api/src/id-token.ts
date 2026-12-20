// Who a request is from, for the pictures API: the token that the sign-in service (id.schnackenburg.de) puts into the cookie `id_token`.
// It is a JWT (ES256) that is checked against the public key the service publishes; nothing is asked of the service per request.

import { readDevPerson, type DevLoginEnv } from './dev-login.js'

export interface IdEnv extends DevLoginEnv {
  /** The address of the sign-in service, e.g. https://id.schnackenburg.de: the `iss` of its tokens. */
  ID_ISSUER?: string
  /** Where its public keys are; by default `<ID_ISSUER>/.well-known/jwks.json`. */
  ID_JWKS_URL?: string
}

export interface IdPerson {
  /** The id of the account: the same for ever, and the id of the person's entry in the data. */
  sub: string
  /** The name the person chose; null until they did. */
  handle: string | null
  /** The name of the person as they gave it; null until they did. */
  name: string | null
}

interface Jwk {
  kty: string
  crv: string
  x: string
  y: string
  kid?: string
}

const KEYS_FOR = 10 * 60 * 1000
const keyCache = new Map<string, { keys: Jwk[]; at: number }>()
/** For the tests. */
export const forgetKeys = () => keyCache.clear()

const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const encoder = new TextEncoder()

async function keysOf(url: string, fetchFn: typeof fetch, now: number, fresh: boolean): Promise<Jwk[]> {
  const known = keyCache.get(url)
  if (known && !fresh && now - known.at < KEYS_FOR) return known.keys
  const response = await fetchFn(url)
  if (!response.ok) throw new Error(`The keys could not be read from ${url} (${response.status}).`)
  const keys = ((await response.json()) as { keys?: Jwk[] }).keys ?? []
  keyCache.set(url, { keys, at: now })
  return keys
}

export async function verifyIdToken(token: string, env: IdEnv, fetchFn: typeof fetch, now = Date.now()): Promise<IdPerson | null> {
  if (!env.ID_ISSUER) {
    console.warn('id token: ID_ISSUER is not set')
    return null
  }
  try {
    const parts = token.split('.')
    if (parts.length !== 3 || parts.some((p) => !p)) return null
    const [header, payload, signature] = parts
    const head = JSON.parse(new TextDecoder().decode(fromBase64Url(header)))
    if (head.alg !== 'ES256' || typeof head.kid !== 'string') return null
    const url = env.ID_JWKS_URL ?? `${env.ID_ISSUER}/.well-known/jwks.json`
    let jwk = (await keysOf(url, fetchFn, now, false)).find((k) => k.kid === head.kid)
    // A key that is not known yet: the service may have a new one (asked again, but not more than once per request).
    if (!jwk) jwk = (await keysOf(url, fetchFn, now, true)).find((k) => k.kid === head.kid)
    if (!jwk) {
      console.warn(`id token: no key ${head.kid} at ${url}`)
      return null
    }
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64Url(signature), encoder.encode(`${header}.${payload}`)))) {
      console.warn('id token: the signature does not match')
      return null
    }
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as { iss?: unknown; sub?: unknown; exp?: unknown; handle?: unknown; name?: unknown }
    if (claims.iss !== env.ID_ISSUER || typeof claims.sub !== 'string' || typeof claims.exp !== 'number' || claims.exp * 1000 <= now) {
      console.warn(`id token: not accepted (iss ${String(claims.iss)}, expected ${env.ID_ISSUER}; exp ${String(claims.exp)})`)
      return null
    }
    return { sub: claims.sub, handle: typeof claims.handle === 'string' ? claims.handle : null, name: typeof claims.name === 'string' && claims.name ? claims.name : null }
  } catch (error) {
    console.warn(`id token: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

/** The person of a request, or null: no token, an expired one, one that is not from the service. */
export async function readIdPerson(request: Request, env: IdEnv, fetchFn: typeof fetch): Promise<IdPerson | null> {
  // The sign-in of the previews (dev only; see dev-login.ts): without it being switched on, this is always null.
  const dev = await readDevPerson(request, env)
  if (dev) return dev
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=')
    if (name === 'id_token') return verifyIdToken(value.join('='), env, fetchFn)
  }
  return null
}
