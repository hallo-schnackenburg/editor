import { blobSha } from '../../core/src/blob-sha.js'
import { splitEntry, textPath } from '@editor/core'
import { describe, expect, it } from 'vitest'
import { handle } from '../src/index.js'
import { env, fakeGitHub, request, signIn } from './support.js'

// What is written on a file is in a file of its own in the repository; the app only sees whole entries.
const PATH = 'objects/z/z/01m9zzzzzzzzzzzzzzzzzzzzzz.yaml'
const [A, B] = ['a'.repeat(64), 'b'.repeat(64)]
const [TA, TB] = [textPath(PATH, A), textPath(PATH, B)]
const card = (a?: string, b?: string) =>
  `id: 01m9zzzzzzzzzzzzzzzzzzzzzz\ntype: object:document\ntitle: Karte\nfiles:\n${[[A, a], [B, b]].map(([sha, said]) => `  - role: page\n    path: files/${sha!.slice(0, 2)}/${sha!.slice(2, 4)}/${sha}/original.jpg\n    sha256: ${sha}\n    mime: image/jpeg\n    bytes: 1\n${said ? `    transcript:\n      text: |-\n${said.split('\n').map((l) => `        ${l}`).join('\n')}\n      model: m\n` : ''}`).join('')}`
const BRANCH = 'submission/anna/fest'

async function setup(whole = card('Gruß\nAnna', 'Zwei\nDrei')) {
  const { text, files } = await splitEntry(PATH, whole)
  const gh = fakeGitHub({ [PATH]: text, ...Object.fromEntries(files.map((f) => [f.path, f.text])) })
  const cookie = await signIn(gh)
  const post = async (path: string, body: unknown) => {
    const response = await handle(request(cookie, `/api${path}`, { method: 'POST', body: JSON.stringify(body) }), env, gh.fn)
    return { status: response.status, data: (await response.json()) as any }
  }
  const save = (text?: string, more = {}) => post('/repo/commit', { branch: BRANCH, name: 'Fest', writes: text ? [{ path: PATH, text }] : [], removals: text ? [] : [PATH], ...more })
  return { gh, cookie, post, save, stored: text, tree: (branch = BRANCH) => Object.fromEntries(gh.branches.get(branch)!) }
}

describe('what is written on the files of an entry', () => {
  it('is given out with the entry, under the version of the stored entry', async () => {
    const { gh, post, stored } = await setup()
    const { data } = await post('/repo/read', { paths: [PATH] })
    expect(data.entries).toEqual([{ path: PATH, sha: gh.blob(stored), text: card('Gruß\nAnna', 'Zwei\nDrei') }])
  })
  it('is marked in the index, without the text', async () => {
    const { gh, cookie } = await setup()
    const { entries } = (await (await handle(request(cookie, '/api/repo/index'), env, gh.fn)).json()) as any
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ path: PATH, written: true })
  })
  it('is saved as a file of its own, in one commit with the entry', async () => {
    const { gh, save, tree } = await setup(card())
    expect((await save(card('Gruß\nBerta'))).status).toBe(200)
    expect(tree()[TA]).toBe('Gruß\nBerta\n')
    expect(tree()[PATH]).toContain(`digest: "${blobSha('Gruß\nBerta\n')}"`)
    expect(tree()[PATH]).not.toContain('Berta')
    expect(gh.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/git/commits'))).toHaveLength(1)
  })
  it('goes with its page, and with the entry', async () => {
    const { save, tree } = await setup()
    await save(card('Gruß\nAnna'))
    expect(Object.keys(tree()).sort()).toEqual([TA, PATH].sort())
    await save()
    expect(tree()).toEqual({})
  })
  it('is compared whole in the submission', async () => {
    const { gh, cookie, save } = await setup()
    await save(card('Gruß\nBerta', 'Zwei\nDrei'))
    const { items } = (await (await handle(request(cookie, '/api/repo/submissions/1'), env, gh.fn)).json()) as any
    expect(items).toEqual([{ path: PATH, kind: 'modified', before: card('Gruß\nAnna', 'Zwei\nDrei'), after: card('Gruß\nBerta', 'Zwei\nDrei') }])
  })
  it('is saved straight into the base branch, again too when the answer got lost', async () => {
    const { gh, save, stored, tree } = await setup()
    const [first, second] = [card('Gruß\nBerta', 'Zwei\nDrei'), card('Gruß\nCarla', 'Zwei\nDrei')]
    const direct = (text: string, saw: string) => save(text, { direct: true, saw: { [PATH]: saw } })
    expect((await direct(first, gh.blob(stored))).status).toBe(200)
    expect(tree('main')[TA]).toBe('Gruß\nBerta\n')
    expect((await direct(first, gh.blob(stored))).status).toBe(200)
    expect((await direct(second, gh.blob(stored))).status).toBe(412)
  })
})
