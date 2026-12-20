// The api Worker: what the sites of Schnackenburg (photos, calendar, news) let their visitors do with the data. Routes (an optional /api in front is ignored):
//   /photos/*     the pictures API for the people of the sign-in service: upload, list, change, remove their own pictures (photos.ts).
//   /suggestions/*  suggestions of the people of the sign-in service (a date for the calendar): each becomes a submission of its own (suggestions.ts).
//   /dev-id/*     the sign-in of the previews of pull requests (dev only: dev-login.ts).
//   GET /health   that this Worker is up (for the check after a deploy).
// What belongs to the editor (its sign-in, the submissions, the webhook of GitHub, the live connection) is in the editor's own Worker (../server).

import { handleDevLogin } from './dev-login.js'
import { handlePhotos } from './photos.js'
import { handleSuggestions, type SuggestEnv } from './suggestions.js'

export interface Env extends SuggestEnv {
  ALLOWED_ORIGIN?: string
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

  // The pictures API is for the people of the sign-in service (id_token), not for the editor's GitHub sessions.
  const photos = await handlePhotos(request, route, env, fetchFn)
  if (photos) return photos

  // The suggestions are for the people of the sign-in service too (a date for the calendar, a piece of news): they become submissions.
  const suggestions = await handleSuggestions(request, route, env, fetchFn)
  if (suggestions) return suggestions

  return json({ error: 'Not found.' }, 404, env)
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
}
