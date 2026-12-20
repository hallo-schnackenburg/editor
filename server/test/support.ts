import { handle, type Env } from '../src/index.js'
import { fakeGitHub as baseGitHub } from '@editor/lib/testing'
import { forgetIndexes } from '@editor/lib/index-read'
import { forgetItems } from '../src/submissions.js'

export const env: Env = {
  GITHUB_CLIENT_ID: 'cid',
  GITHUB_CLIENT_SECRET: 'secret',
  SESSION_SECRET: 'test-secret-test-secret',
  DATA_REPO: 'o/r',
  BASE_BRANCH: 'main',
  APP_URL: 'http://localhost:5174',
  ALLOWED_ORIGIN: 'http://localhost:5174',
}

/** The fake GitHub, with what the server keeps between calls forgotten. */
export function fakeGitHub(...args: Parameters<typeof baseGitHub>) {
  forgetIndexes()
  forgetItems()
  return baseGitHub(...args)
}

/** Signs Anna in through the whole flow and returns the cookie of her session. */
export async function signIn(gh = fakeGitHub()) {
  const login = await handle(new Request('http://worker/api/auth/login'), env, gh.fn)
  const state = new URL(login.headers.get('location')!).searchParams.get('state')
  const waiting = login.headers.getSetCookie()[0].split(';')[0]
  const back = await handle(new Request(`http://worker/api/auth/callback?code=good&state=${state}`, { headers: { cookie: waiting } }), env, gh.fn)
  return back.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('contents_editor_session='))!
}

export const request = (cookie: string | undefined, path: string, init: RequestInit = {}) =>
  new Request(`http://worker${path}`, { ...init, headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers as Record<string, string>) } })
