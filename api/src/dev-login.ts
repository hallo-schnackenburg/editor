// A sign-in for the previews of pull requests, which the sign-in service (id) cannot serve: its cookie only works on hosts under schnackenburg.de,
// and a preview lives on <something>.pages.dev. Only the Worker of dev has it: it needs DEV_LOGIN=on and the secret DEV_LOGIN_PASSWORD, which
// the Worker of production has neither of, so there every route below is a 404 and no cookie of it is ever read.
//
// The previews are built with ID_BASE_URL=/api/dev-id (the Worker, same origin as the page), so the sites talk to it as they talk to the service:
//   GET  /dev-id/session   who is signed in (the same answer as the service's /session)
//   POST /dev-id/logout    signs out
//   GET  /dev-id/?return=  the form (a name and the password); POST of it signs in and goes back to `return` (an address of the same origin)
// The sign-in is the cookie `dev_id_token`: the person, signed with the password (HMAC), so it is gone when the password changes.

import type { IdPerson } from './id-token.js'

export interface DevLoginEnv {
  /** `on` in dev; not set anywhere else. */
  DEV_LOGIN?: string
  /** What the people of the team type to sign in; also the key of the cookie. A secret. */
  DEV_LOGIN_PASSWORD?: string
}

const COOKIE = 'dev_id_token'
const TTL = 8 * 3600
const HANDLE = /^[a-z0-9][a-z0-9-]{1,29}$/
const encoder = new TextEncoder()

const enabled = (env: DevLoginEnv): env is DevLoginEnv & { DEV_LOGIN_PASSWORD: string } => env.DEV_LOGIN === 'on' && !!env.DEV_LOGIN_PASSWORD

const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const keyOf = (password: string) => crypto.subtle.importKey('raw', encoder.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

async function issue(person: IdPerson, password: string, now: number): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ ...person, exp: Math.floor(now / 1000) + TTL })))
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await keyOf(password), encoder.encode(payload)))
  return `${payload}.${toBase64Url(signature)}`
}

async function verify(token: string, password: string, now: number): Promise<(IdPerson & { exp: number }) | null> {
  try {
    const [payload, signature, ...rest] = token.split('.')
    if (!payload || !signature || rest.length) return null
    if (!(await crypto.subtle.verify('HMAC', await keyOf(password), fromBase64Url(signature), encoder.encode(payload)))) return null
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as { sub?: unknown; handle?: unknown; name?: unknown; exp?: unknown }
    if (typeof claims.sub !== 'string' || typeof claims.handle !== 'string' || typeof claims.name !== 'string' || typeof claims.exp !== 'number' || claims.exp * 1000 <= now) return null
    return { sub: claims.sub, handle: claims.handle, name: claims.name, exp: claims.exp }
  } catch {
    return null
  }
}

/** The person of the cookie `dev_id_token`, or null (also always where the sign-in is not switched on). */
export async function readDevPerson(request: Request, env: DevLoginEnv, now = Date.now()): Promise<IdPerson | null> {
  if (!enabled(env)) return null
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=')
    if (name === COOKIE) {
      const claims = await verify(value.join('='), env.DEV_LOGIN_PASSWORD, now)
      return claims && { sub: claims.sub, handle: claims.handle, name: claims.name }
    }
  }
  return null
}

const cookie = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`

/** Only an address of the same origin: the form must not send anybody elsewhere. */
function safeReturn(value: unknown, request: Request): string {
  try {
    const origin = new URL(request.url).origin
    const target = new URL(typeof value === 'string' ? value : '/', origin)
    return target.origin === origin ? target.href : `${origin}/`
  } catch {
    return `${new URL(request.url).origin}/`
  }
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

function form(returnTo: string, handle: string, error: string): Response {
  const html = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Anmelden</title>
<style>body{font:16px/1.4 system-ui,sans-serif;margin:3rem auto;max-width:20rem;padding:0 1rem}h1{font-size:1.25rem}label{display:block;margin:1rem 0 .25rem}input{box-sizing:border-box;width:100%;font:inherit;padding:.5rem}button{font:inherit;margin-top:1.25rem;padding:.5rem 1rem}.error{color:#b00020}</style>
<h1>Anmelden</h1>${error ? `<p class="error">${escape(error)}</p>` : ''}
<form method="post"><input type="hidden" name="return" value="${escape(returnTo)}">
<label for="handle">Name</label><input id="handle" name="handle" value="${escape(handle)}" autocomplete="off" autocapitalize="none" required autofocus>
<label for="password">Passwort</label><input id="password" name="password" type="password" autocomplete="off" required>
<button>Anmelden</button></form></html>`
  return new Response(html, { status: error ? 401 : 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}

const same = async (a: string, b: string) => {
  const [x, y] = await Promise.all([a, b].map(async (t) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(t)))))
  return x.every((byte, i) => byte === y[i])
}

/** The routes of /dev-id (after the optional /api), or null for any other. */
export async function handleDevLogin(request: Request, route: string, env: DevLoginEnv, now = Date.now()): Promise<Response | null> {
  const match = /^\/dev-id(\/.*)?$/.exec(route)
  if (!match) return null
  if (!enabled(env)) return new Response('Not found', { status: 404 })
  const path = match[1] ?? '/'
  const headers = { 'cache-control': 'no-store' }

  if (request.method === 'GET' && path === '/session') {
    const person = await readDevPerson(request, env, now)
    if (!person) return new Response('{}', { status: 401, headers: { ...headers, 'content-type': 'application/json' } })
    // The same answer as the service's: the day it ends in seconds.
    return new Response(JSON.stringify({ ...person, exp: Math.floor(now / 1000) + TTL }), { status: 200, headers: { ...headers, 'content-type': 'application/json' } })
  }

  if (request.method === 'POST' && path === '/logout') {
    const isForm = (request.headers.get('content-type') ?? '').includes('form')
    const out = new Headers({ ...headers, 'set-cookie': cookie('', 0) })
    if (!isForm) return new Response(null, { status: 204, headers: out })
    out.set('location', safeReturn((await request.formData()).get('return'), request))
    return new Response(null, { status: 303, headers: out })
  }

  if (path === '/' && request.method === 'GET') return form(safeReturn(new URL(request.url).searchParams.get('return'), request), '', '')

  if (path === '/' && request.method === 'POST') {
    const data = await request.formData()
    const returnTo = safeReturn(data.get('return'), request)
    const handle = String(data.get('handle') ?? '').trim().toLowerCase()
    if (!(await same(String(data.get('password') ?? ''), env.DEV_LOGIN_PASSWORD))) return form(returnTo, handle, 'Passwort falsch.')
    if (!HANDLE.test(handle)) return form(returnTo, handle, 'Name: 2 bis 30 Zeichen, Kleinbuchstaben, Ziffern und Bindestriche.')
    const person: IdPerson = { sub: `dev-${handle}`, handle, name: handle }
    return new Response(null, { status: 303, headers: { ...headers, location: returnTo, 'set-cookie': cookie(await issue(person, env.DEV_LOGIN_PASSWORD, now), TTL) } })
  }

  return new Response('Not found', { status: 404 })
}
