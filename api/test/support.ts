import { handle, type Env } from '../src/index.js'
import { fakeGitHub as baseGitHub } from '@editor/lib/testing'
import { forgetIndexes } from '@editor/lib/index-read'

/** The fake GitHub, with what the Worker keeps between calls forgotten. */
export function fakeGitHub(...args: Parameters<typeof baseGitHub>) {
  forgetIndexes()
  return baseGitHub(...args)
}

export const env: Env = {
  GITHUB_CLIENT_ID: 'cid',
  DATA_REPO: 'o/r',
  BASE_BRANCH: 'main',
  ALLOWED_ORIGIN: 'http://localhost:5174',
}

export const request = (cookie: string | undefined, path: string, init: RequestInit = {}) =>
  new Request(`http://worker${path}`, { ...init, headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers as Record<string, string>) } })

export { handle }
