import { describe, expect, it } from 'vitest'
import { handle } from '../src/index.js'
import { handleDevLogin, readDevPerson } from '../src/dev-login.js'
import { readIdPerson } from '../src/id-token.js'

const NOW = 1_800_000_000_000
const on = { DEV_LOGIN: 'on', DEV_LOGIN_PASSWORD: 'correct horse' }
const ORIGIN = 'https://preview.pages.dev'
const post = (path: string, fields: Record<string, string>) =>
  new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) })
const cookieOf = (response: Response) => (response.headers.get('set-cookie') ?? '').split(';')[0]

async function signIn(env = on, handleName = 'anna') {
  const response = await handleDevLogin(post('/dev-id/', { handle: handleName, password: env.DEV_LOGIN_PASSWORD, return: `${ORIGIN}/kalender/` }), '/dev-id/', env, NOW)
  return response as Response
}

describe('the sign-in of the previews', () => {
  it('is a 404 for every route where it is not switched on, and there is no cookie of it that counts', async () => {
    for (const env of [{}, { DEV_LOGIN: 'on' }, { DEV_LOGIN_PASSWORD: 'correct horse' }, { DEV_LOGIN: 'off', DEV_LOGIN_PASSWORD: 'correct horse' }]) {
      for (const [method, route] of [['GET', '/dev-id/session'], ['GET', '/dev-id/'], ['POST', '/dev-id/'], ['POST', '/dev-id/logout']]) {
        const response = await handleDevLogin(new Request(`${ORIGIN}${route}`, { method }), route, env, NOW)
        expect(response?.status, `${method} ${route} ${JSON.stringify(env)}`).toBe(404)
      }
    }
    const token = cookieOf(await signIn())
    expect(await readDevPerson(new Request(ORIGIN, { headers: { cookie: token } }), {}, NOW)).toBeNull()
  })

  it('is a 404 through the Worker too when it is not switched on (production)', async () => {
    const response = await handle(new Request(`${ORIGIN}/api/dev-id/session`), {} as never, (async () => new Response('{}')) as typeof fetch)
    expect(response.status).toBe(404)
  })

  it('does not touch other routes', async () => {
    expect(await handleDevLogin(new Request(`${ORIGIN}/auth/me`), '/auth/me', on, NOW)).toBeNull()
    expect(await handleDevLogin(new Request(`${ORIGIN}/dev-identity`), '/dev-identity', on, NOW)).toBeNull()
  })

  it('shows the form, with the address to go back to', async () => {
    const response = await handleDevLogin(new Request(`${ORIGIN}/api/dev-id/?return=${encodeURIComponent(`${ORIGIN}/kalender/`)}`), '/dev-id/', on, NOW)
    expect(response?.status).toBe(200)
    expect(await response?.text()).toContain(`name="return" value="${ORIGIN}/kalender/"`)
  })

  it('signs in with the password, goes back to the page, and then says who it is', async () => {
    const response = await signIn()
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`${ORIGIN}/kalender/`)
    const cookie = response.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/^dev_id_token=.+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=28800$/)

    const request = () => new Request(`${ORIGIN}/api/dev-id/session`, { headers: { cookie: cookieOf(response) } })
    const session = await handleDevLogin(request(), '/dev-id/session', on, NOW + 1000)
    expect(session?.status).toBe(200)
    expect(await session?.json()).toMatchObject({ sub: 'dev-anna', handle: 'anna', name: 'anna' })
  })

  it('is read as a person like one of the service by the routes that need one', async () => {
    const response = await signIn()
    // The cookie is valid for 8 hours from NOW; readIdPerson uses the real clock, so one made now.
    const live = await handleDevLogin(post('/dev-id/', { handle: 'anna', password: on.DEV_LOGIN_PASSWORD, return: '/' }), '/dev-id/', on)
    const person = await readIdPerson(new Request(ORIGIN, { headers: { cookie: cookieOf(live as Response) } }), on, (async () => new Response('{}')) as typeof fetch)
    expect(person).toEqual({ sub: 'dev-anna', handle: 'anna', name: 'anna' })
    expect(response.status).toBe(303)
  })

  it('refuses a wrong password and a bad name, and sets no cookie', async () => {
    const wrong = await handleDevLogin(post('/dev-id/', { handle: 'anna', password: 'nope', return: '/' }), '/dev-id/', on, NOW)
    expect(wrong?.status).toBe(401)
    expect(wrong?.headers.get('set-cookie')).toBeNull()
    expect(await wrong?.text()).toContain('Passwort falsch.')
    const bad = await handleDevLogin(post('/dev-id/', { handle: 'A B!', password: on.DEV_LOGIN_PASSWORD, return: '/' }), '/dev-id/', on, NOW)
    expect(bad?.status).toBe(401)
    expect(bad?.headers.get('set-cookie')).toBeNull()
  })

  it('only goes back to its own origin', async () => {
    for (const evil of ['https://evil.example/', '//evil.example/x', 'javascript:alert(1)']) {
      const response = await handleDevLogin(post('/dev-id/', { handle: 'anna', password: on.DEV_LOGIN_PASSWORD, return: evil }), '/dev-id/', on, NOW)
      expect(new URL(response?.headers.get('location') ?? '').origin, evil).toBe(ORIGIN)
    }
  })

  it('refuses a cookie that is expired, forged or made with another password', async () => {
    const response = await signIn()
    const request = (cookie: string) => new Request(ORIGIN, { headers: { cookie } })
    const token = cookieOf(response)
    expect(await readDevPerson(request(token), on, NOW + 1000)).toMatchObject({ handle: 'anna' })
    expect(await readDevPerson(request(token), on, NOW + 8 * 3600 * 1000 + 1000)).toBeNull()
    expect(await readDevPerson(request(token), { ...on, DEV_LOGIN_PASSWORD: 'another' }, NOW + 1000)).toBeNull()
    const [name, value] = token.split('=')
    const [payload, signature] = value.split('.')
    const forged = btoa(JSON.stringify({ sub: 'dev-root', handle: 'root', name: 'root', exp: NOW / 1000 + 99999 })).replace(/=+$/, '')
    expect(await readDevPerson(request(`${name}=${forged}.${signature}`), on, NOW + 1000)).toBeNull()
    expect(payload).not.toBe(forged)
    expect(await readDevPerson(request(`${name}=garbage`), on, NOW + 1000)).toBeNull()
  })

  it('signs out', async () => {
    const response = await handleDevLogin(new Request(`${ORIGIN}/api/dev-id/logout`, { method: 'POST' }), '/dev-id/logout', on, NOW)
    expect(response?.status).toBe(204)
    expect(response?.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  })
})
