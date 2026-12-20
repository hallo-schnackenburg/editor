import { handle, type Env } from '../src/index.js'
import { fakeGitHub as baseGitHub } from '@editor/lib/testing'
import { forgetIndexes } from '@editor/lib/index-read'
import { SESSION_COOKIE, seal } from '@editor/lib/session'

/** The fake GitHub, with what the Worker keeps between calls forgotten. */
export function fakeGitHub(...args: Parameters<typeof baseGitHub>) {
  forgetIndexes()
  return baseGitHub(...args)
}

export const env: Env = {
  GITHUB_CLIENT_ID: 'cid',
  SESSION_SECRET: 'test-secret-test-secret',
  DATA_REPO: 'o/r',
  BASE_BRANCH: 'main',
  ALLOWED_ORIGIN: 'http://localhost:5174',
}

/** The cookie of a signed-in editor (the server makes it; the worker only reads it). */
export async function signIn(secret = env.SESSION_SECRET!, login = 'anna') {
  const session = { login, name: 'Anna', avatar: '', role: 'write', access: 'token', accessExpires: Date.now() + 3_600_000 }
  return `${SESSION_COOKIE}=${await seal(session, secret)}`
}

export const request = (cookie: string | undefined, path: string, init: RequestInit = {}) =>
  new Request(`http://worker${path}`, { ...init, headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers as Record<string, string>) } })

export { handle }
