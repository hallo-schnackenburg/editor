import { describe, expect, it } from 'vitest'
import { handle } from '../src/index.js'
import { env, fakeGitHub, request, signIn } from './support.js'

const PLACE_PATH = 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml'
const PLACE = 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\nname:\n  - value: Feuerwehrhaus\n'
const ORG_PATH = 'entities/b/b/01m8yr78b83bqy7jxhfs8fgfbb.yaml'
const ORG = 'id: 01m8yr78b83bqy7jxhfs8fgfbb\ntype: organization\nname:\n  - value: Feuerwehr\nrelations:\n  - kind: seat\n    with: 01m8yr78b83bqy7jxhfs8fgfaa\n'

async function setup() {
  const gh = fakeGitHub({ [PLACE_PATH]: PLACE, [ORG_PATH]: ORG })
  const cookie = await signIn(gh)
  const save = async (data: Record<string, unknown>) => {
    const response = await handle(request(cookie, '/api/repo/commit', { method: 'POST', body: JSON.stringify({ direct: true, writes: [], removals: [], message: 'Feuerwehrhaus', ...data }) }), env, gh.fn)
    return { status: response.status, data: (await response.json()) as any }
  }
  return { gh, cookie, save, main: gh.branches.get('main')! }
}

describe('saving straight into the base branch', () => {
  it('makes one commit on the base branch, no branch and no pull request', async () => {
    const { gh, save, main } = await setup()
    const text = `${PLACE}note: neu\n`
    const answer = await save({ writes: [{ path: PLACE_PATH, text }], saw: { [PLACE_PATH]: gh.blob(PLACE) } })
    expect(answer).toMatchObject({ status: 200, data: { branch: null, commit: expect.any(String) } })
    expect(main.get(PLACE_PATH)).toBe(text)
    expect([...gh.branches.keys()]).toEqual(['main'])
    expect(gh.pulls).toEqual([])
    expect(gh.calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/commits'))!.body.message).toBe('Feuerwehrhaus')
  })

  it('writes nothing when somebody else changed the entry, or made it, or removed it', async () => {
    const { gh, save, main } = await setup()
    const seen = gh.blob(PLACE)
    main.set(PLACE_PATH, `${PLACE}note: von Bernd\n`)
    const writes = [{ path: PLACE_PATH, text: `${PLACE}note: von Anna\n` }]
    expect((await save({ writes, saw: { [PLACE_PATH]: seen } })).status).toBe(412)
    expect((await save({ writes, saw: { [PLACE_PATH]: null } })).status).toBe(412)
    expect((await save({ removals: [PLACE_PATH], saw: { [PLACE_PATH]: seen } })).status).toBe(412)
    expect(main.get(PLACE_PATH)).toBe(`${PLACE}note: von Bernd\n`)
    main.delete(PLACE_PATH)
    expect((await save({ writes, saw: { [PLACE_PATH]: seen } })).status).toBe(412)
    expect(main.has(PLACE_PATH)).toBe(false)
  })

  it('takes a save again whose answer got lost', async () => {
    const { gh, save } = await setup()
    const data = { writes: [{ path: PLACE_PATH, text: `${PLACE}note: neu\n` }], saw: { [PLACE_PATH]: gh.blob(PLACE) } }
    expect((await save(data)).status).toBe(200)
    expect((await save(data)).status).toBe(200)
  })

  it('refuses an unfinished entry, and says what is missing', async () => {
    const { save, main } = await setup()
    const answer = await save({ writes: [{ path: PLACE_PATH, text: 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\n' }], saw: { [PLACE_PATH]: null } })
    expect(answer.status).toBe(422)
    expect(answer.data.issues).not.toHaveLength(0)
    expect(main.get(PLACE_PATH)).toBe(PLACE)
  })

  it('refuses to remove what is referred to, unless the reference goes with it', async () => {
    const { gh, save, main } = await setup()
    const refused = await save({ removals: [PLACE_PATH], saw: { [PLACE_PATH]: gh.blob(PLACE) } })
    expect(refused).toMatchObject({ status: 422, data: { error: expect.stringContaining('„Feuerwehr“ verweist darauf') } })
    expect(main.has(PLACE_PATH)).toBe(true)
    const without = 'id: 01m8yr78b83bqy7jxhfs8fgfbb\ntype: organization\nname:\n  - value: Feuerwehr\n'
    expect((await save({ writes: [{ path: ORG_PATH, text: without }], removals: [PLACE_PATH], saw: { [PLACE_PATH]: gh.blob(PLACE), [ORG_PATH]: gh.blob(ORG) } })).status).toBe(200)
    expect(main.has(PLACE_PATH)).toBe(false)
  })

  it('wants to know which version was seen of every path', async () => {
    const { save } = await setup()
    expect((await save({ writes: [{ path: PLACE_PATH, text: PLACE }] })).status).toBe(400)
  })

  it('looks again when the branch moves in the same moment', async () => {
    const { gh, cookie } = await setup()
    let raced = 0
    const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH' && String(input).includes('/git/refs/heads/main') && raced++ === 0) return new Response(JSON.stringify({ message: 'Update is not a fast forward' }), { status: 422 })
      return gh.fn(input as string, init)
    }) as typeof fetch
    const body = JSON.stringify({ direct: true, writes: [{ path: PLACE_PATH, text: `${PLACE}note: neu\n` }], removals: [], saw: { [PLACE_PATH]: gh.blob(PLACE) } })
    expect((await handle(request(cookie, '/api/repo/commit', { method: 'POST', body }), env, fn)).status).toBe(200)
    expect(raced).toBe(2)
  })
})

it('starts a new submission at the commit the app saw', async () => {
  const { gh, cookie } = await setup()
  const body = JSON.stringify({ branch: 'submission/anna/fest', name: 'Fest', from: 'abcdef1234567', writes: [{ path: PLACE_PATH, text: `${PLACE}note: neu\n` }], removals: [] })
  expect((await handle(request(cookie, '/api/repo/commit', { method: 'POST', body }), env, gh.fn)).status).toBe(200)
  expect(gh.calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/commits'))!.body.parents).toEqual(['abcdef1234567'])
})
