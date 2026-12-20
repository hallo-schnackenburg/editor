// What the Worker does for people who have no GitHub account (the people of the sign-in service): it acts as the GitHub App itself,
// with an installation token. The App needs `Contents: write` on the data repository, and must be allowed to push to the protected
// base branch (the ruleset's bypass list). The private key of the App is the secret GITHUB_APP_PRIVATE_KEY (the .pem file GitHub
// gives, as it is); the App is told by its client id (GITHUB_CLIENT_ID).

import { call } from './github.js'

export interface AppEnv {
  GITHUB_CLIENT_ID?: string
  GITHUB_APP_PRIVATE_KEY?: string
  DATA_REPO?: string
}

const toBase64Url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const encoder = new TextEncoder()

function der(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, p) => sum + p.length, 0)
  const header = length < 128 ? [tag, length] : length < 256 ? [tag, 0x81, length] : [tag, 0x82, length >> 8, length & 255]
  const out = new Uint8Array(header.length + length)
  out.set(header)
  let at = header.length
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** The private key of the App as WebCrypto wants it (PKCS#8). GitHub gives PKCS#1 (`BEGIN RSA PRIVATE KEY`), which is wrapped here. */
export function privateKeyDer(pem: string): Uint8Array<ArrayBuffer> {
  const text = pem.replace(/\\n/g, '\n')
  const label = /-----BEGIN ([A-Z ]+)-----/.exec(text)?.[1]
  if (label !== 'RSA PRIVATE KEY' && label !== 'PRIVATE KEY') throw new Error('GITHUB_APP_PRIVATE_KEY is not a private key in PEM form.')
  const body = Uint8Array.from(atob(text.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0))
  if (label === 'PRIVATE KEY') return body
  const rsa = new Uint8Array([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00])
  const wrapped = der(0x30, new Uint8Array([0x02, 0x01, 0x00]), der(0x30, rsa), der(0x04, body))
  return Uint8Array.from(wrapped)
}

/** The token that proves to GitHub that we are the App (valid for a few minutes). */
export async function appJwt(env: AppEnv, now = Date.now()): Promise<string> {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_APP_PRIVATE_KEY) throw new Error('The server has no GITHUB_APP_PRIVATE_KEY.')
  const key = await crypto.subtle.importKey('pkcs8', privateKeyDer(env.GITHUB_APP_PRIVATE_KEY), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const seconds = Math.floor(now / 1000)
  const head = toBase64Url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))
  const body = toBase64Url(encoder.encode(JSON.stringify({ iat: seconds - 60, exp: seconds + 9 * 60, iss: env.GITHUB_CLIENT_ID })))
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(`${head}.${body}`)))
  return `${head}.${body}.${toBase64Url(signature)}`
}

const tokens = new Map<string, { token: string; expires: number }>()
/** For the tests. */
export const forgetAppTokens = () => tokens.clear()

/** A token to act on the data repository as the App, kept until shortly before it ends (an hour). */
export async function installationToken(env: AppEnv, fetchFn: typeof fetch, now = Date.now()): Promise<string> {
  const repo = env.DATA_REPO
  if (!repo) throw new Error('The server has no DATA_REPO.')
  const known = tokens.get(repo)
  if (known && known.expires - now > 5 * 60 * 1000) return known.token
  const jwt = await appJwt(env, now)
  const installation = await call<{ id: number }>(fetchFn, jwt, 'GET', `/repos/${repo}/installation`)
  const made = await call<{ token: string; expires_at: string }>(fetchFn, jwt, 'POST', `/app/installations/${installation.id}/access_tokens`, { repositories: [repo.split('/')[1]] })
  tokens.set(repo, { token: made.token, expires: Date.parse(made.expires_at) })
  return made.token
}
