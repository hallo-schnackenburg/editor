// The central Worker: what every component of the data can ask for and be told, not only the editor. Routes (an optional /api in front is ignored):
//   /photos/*     the pictures API for the people of the sign-in service: upload, list, change, remove their own pictures (photos.ts).
//   /suggestions/*  suggestions of the people of the sign-in service (a date for the calendar): each becomes a submission of its own (suggestions.ts).
//   POST /hook/github  GitHub tells that something changed; passed on to everybody who has the app open (webhook.ts). Open to everyone, but only a signed call does anything.
//   /dev-id/*     the sign-in of the previews of pull requests (dev only: dev-login.ts).
//   GET /health   that this Worker is up (for the check after a deploy).
// and only for a signed-in editor (the cookie of the editor's server, read here but never renewed):
//   GET /live     a WebSocket on which the browser hears that something changed (hub.ts).
//   /activity/*   the activity lines of the hub (activity-api.ts).

import { readSealedSession } from '@editor/lib/session'
import type { Auth } from '@editor/lib/session'
import { handleActivity } from './activity-api.js'
import { handleDevLogin } from './dev-login.js'
import { hubOf, type HubNamespace } from './hub.js'
import { handleHook } from './webhook.js'
import { handlePhotos } from './photos.js'
import { handleSuggestions, type SuggestEnv } from './suggestions.js'

export { Hub } from './hub.js'

export interface Env extends SuggestEnv {
  ALLOWED_ORIGIN?: string
  /** The key of the sessions of the editor's server: here only to read who is signed in. */
  SESSION_SECRET?: string
  /** The secret of the GitHub App's webhook. */
  WEBHOOK_SECRET?: string
  /** The hub that tells every open browser (a Durable Object). */
  HUB?: HubNamespace
}

function json(body: unknown, status: number, env: Env): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': env.ALLOWED_ORIGIN ?? '', vary: 'origin' },
  })
}

/** `fetchFn` is the network; tests pass a fake. */
export async function handle(request: Request, env: Env, fetchFn: typeof fetch = fetch): Promise<Response> {
  const route = new URL(request.url).pathname.replace(/^\/api(?=\/)/, '')

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': env.ALLOWED_ORIGIN ?? '',
        'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '600',
      },
    })
  }

  if (route === '/health' && request.method === 'GET') return json({ ok: true }, 200, env)

  // The sign-in of the previews: only in dev (dev-login.ts), a 404 everywhere else.
  const devLogin = await handleDevLogin(request, route, env)
  if (devLogin) return devLogin

  const hook = await handleHook(request, route, env)
  if (hook) return hook

  // The pictures API is for the people of the sign-in service (id_token), not for the editor's GitHub sessions.
  const photos = await handlePhotos(request, route, env, fetchFn)
  if (photos) return photos

  // The suggestions are for the people of the sign-in service too (a date for the calendar, a piece of news): they become submissions.
  const suggestions = await handleSuggestions(request, route, env, fetchFn)
  if (suggestions) return suggestions

  // The rest is for a signed-in editor only.
  const session = await readSealedSession(request, env.SESSION_SECRET)
  if (!session) return json({ error: 'Nicht angemeldet.' }, 401, env)
  if (route === '/live' && request.method === 'GET') return live(request, env, session)
  const activity = await handleActivity(request, route, session, env)
  return activity ?? json({ error: 'Not found.' }, 404, env)
}

/** The WebSocket on which the browser hears that something changed (see hub.ts). */
async function live(request: Request, env: Env, session: Auth): Promise<Response> {
  if (!env.HUB) return json({ error: 'The server has no hub (HUB).' }, 503, env)
  if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket.' }, 426, env)
  // A WebSocket is not held back by the browser's cross-origin rules: only our own app may open one.
  if (!env.ALLOWED_ORIGIN || request.headers.get('origin') !== env.ALLOWED_ORIGIN) return json({ error: 'Wrong origin.' }, 403, env)
  // The hub is told who it is by us (from the session): what the browser sends in these headers is dropped.
  const headers = new Headers(request.headers)
  headers.set('x-login', session.login)
  headers.set('x-name', session.name)
  headers.set('x-avatar', session.avatar)
  return hubOf(env.HUB).fetch(new Request(request, { headers }))
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
}
