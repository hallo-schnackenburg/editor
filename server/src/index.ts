// The Worker of the editor: its sign-in and what only a signed-in editor does. Routes (an optional /api in front is ignored, so the app can reach it under /api):
//   GET /health   that this Worker is up (for the check after a deploy).
//   POST /hook/github  GitHub tells that something changed; passed on to everybody who has the app open (webhook.ts). Open to everyone, but only a signed call does anything.
//   /auth/*       sign in with GitHub, who am I, sign out (auth.ts). Open to everyone.
// and only for a signed-in person who may write to the data repository:
//   /repo/index, /repo/read, /repo/commit  read the entries, save and remove them (repo.ts).
//   /repo/submissions/*              the submissions (pull requests): list, look at, submit, accept, close, comments (submissions.ts).
//   POST /upload                 which files are not in the bucket yet, with signed URLs to put them there (upload.ts); the files go from the browser straight to the bucket.
//   GET  /label/image?url=       a picture of the bucket, passed on for shrinking (label.ts).
//   POST /label                  titles, captions, alternative texts and tags for pictures, one per call (label.ts).
//   POST /label/unify            makes the titles of a series that name one motif in different words say it the same way (label.ts).
//   POST /label/rewrite          changes texts (titles, captions, ...) of several entries as asked, without looking at the pictures (label.ts).
//   POST /transcribe             reads what is written on a picture, once (transcribe.ts).
//   POST /chat                   passes a chat message to the model and returns tool calls; the Anthropic key stays here (chat.ts).
//   GET  /live                   a WebSocket on which the browser hears that something changed (hub.ts).
//   /activity/*                  the activity lines of the hub (activity-api.ts).
//   GET  /album-link             the upload link of an album, made with the secret that only the Workers have.
// The pictures API and the suggestions of the sites are the api Worker's (../api).
//
// NOT YET THERE: a limit per person for the chat (until then the spending cap is set in the Anthropic workspace).

import { handleAuth, readSession, type AuthEnv } from './auth.js'
import { handleActivity } from './activity-api.js'
import { handleHook, type HookEnv } from './webhook.js'
import { handleAssist } from './assist.js'
import { handlePhrase } from './phrase.js'
import { handleLabel } from './label.js'
import { handleTranscribe } from './transcribe.js'
import { handleChat, type ChatEnv } from './chat.js'
import { handleSubmissions } from './submissions.js'
import { handleUpload, type UploadEnv } from '@editor/lib/upload'
import { handleRepo } from './repo.js'
import { handleStaged } from './staged.js'
import { readSealedSession, type Auth } from '@editor/lib/session'
import { hubOf } from '@editor/lib/hub'
import { albumLink, type AlbumLinkEnv } from '@editor/lib/album-link'

export { Hub } from './hub.js'

/** HUB (in HookEnv) is the hub that tells every open browser, a Durable Object of this Worker. */
export interface Env extends AuthEnv, ChatEnv, UploadEnv, AlbumLinkEnv, HookEnv {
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

  const hook = await handleHook(request, route, env)
  if (hook) return hook

  // What the hub answers is passed on as it is (its headers cannot be changed), so the session is only read here, never renewed.
  const told = await hubRoute(request, route, env)
  if (told) return told

  const auth = await handleAuth(request, route, env, fetchFn)
  if (auth) return auth

  // Everything else is for a signed-in person only. A renewed token goes back to the browser as a new cookie.
  const signed = await readSession(request, env, fetchFn)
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

/** The live connection and the activity lines: for a signed-in editor, answered by the hub. */
async function hubRoute(request: Request, route: string, env: Env): Promise<Response | null> {
  if (route !== '/live' && route !== '/activity' && route !== '/activity/seen') return null
  const session = await readSealedSession(request, env.SESSION_SECRET)
  if (!session) return json({ error: 'Nicht angemeldet.' }, 401, env)
  if (route === '/live') return request.method === 'GET' ? live(request, env, session) : null
  return handleActivity(request, route, session, env)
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

async function signedRoute(request: Request, route: string, session: Auth, env: Env, fetchFn: typeof fetch): Promise<Response> {
  // The link of an album for the editor to show (made with the secret, which only the Worker has).
  if (route === '/album-link' && request.method === 'GET') {
    const query = new URL(request.url).searchParams
    const link = await albumLink(env, query.get('id') ?? '', query.get('version') || '1', query.get('name') ?? '')
    return link ? json({ link }, 200, env) : json({ error: 'Der Server kann keinen Link bilden (UPLOAD_LINK_SECRET, PHOTOS_ORIGINS).' }, 503, env)
  }
  const response =
    (await handleRepo(request, route, session, env, fetchFn)) ?? (await handleStaged(request, route, session, env, fetchFn)) ?? (await handleSubmissions(request, route, session, env, fetchFn)) ?? (await handleUpload(request, route, env, fetchFn)) ?? (await handleAssist(request, route, session, env, fetchFn)) ?? (await handlePhrase(request, route, session, env, fetchFn)) ?? (await handleLabel(request, route, session, env, fetchFn)) ?? (await handleTranscribe(request, route, session, env, fetchFn)) ?? (await handleChat(request, route, env, fetchFn))
  return response ?? json({ error: 'Not found.' }, 404, env)
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
}
