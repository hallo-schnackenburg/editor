// The Worker. Routes (an optional /api in front is ignored, so the app can reach it under /api):
//   /auth/*       sign in with GitHub, who am I, sign out (auth.ts). Open to everyone.
//   POST /hook/github  GitHub tells that something changed; passed on to everybody who has the app open (webhook.ts).
// and only for a signed-in person who may write to the data repository:
//   /repo/index, /repo/read, /repo/entry   read the entries, save and remove one (repo.ts).
//   /repo/submissions/*              the submissions (pull requests): list, look at, submit, accept, close, comments (submissions.ts).
//   POST /upload                 which files are not in the bucket yet, with signed URLs to put them there (upload.ts); the files go from the browser straight to the bucket.
//   GET  /label/image?url=       a picture of the bucket, passed on for shrinking (label.ts).
//   POST /label                  titles, captions, alternative texts and tags for pictures, one per call (label.ts).
//   POST /label/unify            makes the titles of a series that name one motif in different words say it the same way (label.ts).
//   POST /label/rewrite          changes texts (titles, captions, ...) of several entries as asked, without looking at the pictures (label.ts).
//   POST /chat                   passes a chat message to the model and returns tool calls; the Anthropic key stays here (chat.ts).
//   /suggestions/*  suggestions of the people of the sign-in service (a date for the calendar): each becomes a submission of its own (suggestions.ts).
//   /photos/*     the pictures API for the people of the sign-in service: upload, list, change, remove their own pictures (photos.ts).
//   /dev-id/*     the sign-in of the previews of pull requests (dev only: dev-login.ts).
//   GET /live                    a WebSocket on which the browser hears that something changed (hub.ts).
//
// NOT YET THERE: a limit per person for the chat (until then the spending cap is set in the Anthropic workspace).

import { handleAuth, readSession, type AuthEnv } from './auth.js'
import { handleAssist } from './assist.js'
import { handlePhrase } from './phrase.js'
import { handleLabel } from './label.js'
import { handleChat, type ChatEnv } from './chat.js'
import { handleSubmissions } from './submissions.js'
import { handleUpload, type UploadEnv } from './upload.js'
import { hubOf, type HubNamespace } from './hub.js'
import { handleRepo } from './repo.js'
import { handleStaged } from './staged.js'
import type { Auth } from './session.js'
import { handleActivity } from './activity-api.js'
import { handleHook } from './webhook.js'
import { albumLink, handlePhotos, type PhotosEnv } from './photos.js'
import { handleSuggestions, type SuggestEnv } from './suggestions.js'
import { handleDevLogin } from './dev-login.js'

export { Hub } from './hub.js'

export interface Env extends AuthEnv, ChatEnv, UploadEnv, PhotosEnv, SuggestEnv {
  ALLOWED_ORIGIN?: string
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

  // The sign-in of the previews: only in dev (dev-login.ts), a 404 everywhere else.
  const devLogin = await handleDevLogin(request, route, env)
  if (devLogin) return devLogin

  const auth = await handleAuth(request, route, env, fetchFn)
  if (auth) return auth

  const hook = await handleHook(request, route, env)
  if (hook) return hook

  // The pictures API is for the people of the sign-in service (id_token), not for the editor's GitHub sessions.
  const photos = await handlePhotos(request, route, env, fetchFn)
  if (photos) return photos

  // The suggestions are for the people of the sign-in service too (a date for the calendar, a piece of news): they become submissions.
  const suggestions = await handleSuggestions(request, route, env, fetchFn)
  if (suggestions) return suggestions

  // Everything else is for a signed-in person only. A renewed token goes back to the browser as a new cookie.
  // (A WebSocket cannot carry one, and needs no token: its session is only read.)
  const signed = await readSession(request, env, fetchFn, { renew: route !== '/live' })
  if (!signed) return json({ error: 'Nicht angemeldet.' }, 401, env)
  // A request that changes something must come from our own app: a page of another origin (also another subdomain) is refused.
  // Without an Origin header it is not a browser page (the cookie is needed anyway).
  const origin = request.headers.get('origin')
  if (!['GET', 'HEAD'].includes(request.method) && origin && origin !== env.ALLOWED_ORIGIN && origin !== new URL(request.url).origin) {
    return json({ error: 'Wrong origin.' }, 403, env)
  }
  const response = await signedRoute(request, route, signed.session, env, fetchFn)
  if (signed.cookie) response.headers.append('set-cookie', signed.cookie)
  return response
}

async function signedRoute(request: Request, route: string, session: Auth, env: Env, fetchFn: typeof fetch): Promise<Response> {
  if (route === '/live' && request.method === 'GET') return live(request, env, session)
  // The link of an album for the editor to show (made with the secret, which only the Worker has).
  if (route === '/album-link' && request.method === 'GET') {
    const query = new URL(request.url).searchParams
    const link = await albumLink(env, query.get('id') ?? '', query.get('version') || '1', query.get('name') ?? '')
    return link ? json({ link }, 200, env) : json({ error: 'Der Server kann keinen Link bilden (UPLOAD_LINK_SECRET, PHOTOS_ORIGINS).' }, 503, env)
  }
  const response =
    (await handleRepo(request, route, session, env, fetchFn)) ?? (await handleStaged(request, route, session, env, fetchFn)) ?? (await handleSubmissions(request, route, session, env, fetchFn)) ?? (await handleUpload(request, route, env, fetchFn)) ?? (await handleActivity(request, route, session, env)) ?? (await handleAssist(request, route, session, env, fetchFn)) ?? (await handlePhrase(request, route, session, env, fetchFn)) ?? (await handleLabel(request, route, session, env, fetchFn)) ?? (await handleChat(request, route, env, fetchFn))
  return response ?? json({ error: 'Not found.' }, 404, env)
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
