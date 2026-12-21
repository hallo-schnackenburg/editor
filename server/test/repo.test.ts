import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { handle } from '../src/index.js'
import { checkBeforeSaving } from '@editor/lib/checks'
import { entryPath } from '@editor/core'
import { env, fakeGitHub, request, signIn } from './support.js'

const fixture = (path: string) => readFileSync(new URL(`../../core/test/fixtures/examples/${path}`, import.meta.url), 'utf8')
const PERSON = fixture('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml')

async function setup(initial: Record<string, string> = { 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml': PERSON, 'README.md': '# not an entry' }) {
  const gh = fakeGitHub(initial)
  return { gh, cookie: await signIn(gh) }
}
const BRANCH = 'submission/anna/fest'
/** A save of one entry to a submission called "Fest" (one commit); `data` adds to or replaces what is sent. */
const put = (cookie: string, { path, text, ...data }: Record<string, unknown>, headers: Record<string, string> = {}) =>
  request(cookie, '/api/repo/commit', { method: 'POST', body: JSON.stringify({ branch: BRANCH, name: 'Fest', writes: [{ path, text }], removals: [], ...data }), headers })

describe('the entries (as the index lists them)', () => {
  it('lists the entries of the base branch, and only entries', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(request(cookie, '/api/repo/index'), env, gh.fn)
    const data = await response.json() as any
    expect(response.status).toBe(200)
    expect(data).toMatchObject({ base: 'main', branch: null, exists: false })
    expect(data.entries).toEqual([{ path: 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', sha: gh.blob(PERSON), id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person', title: expect.any(String) }])
  })

  it('knows no folder files: a .folder.yaml is not an entry, neither in the index nor in a commit', async () => {
    const { gh, cookie } = await setup({ 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml': PERSON, 'contents/kunst/.folder.yaml': 'title: Kunst\n' })
    const data = await (await handle(request(cookie, '/api/repo/index'), env, gh.fn)).json() as any
    expect(data.entries.map((e: { path: string }) => e.path)).toEqual(['entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml'])
    const commit = await handle(request(cookie, '/api/repo/commit', { method: 'POST', body: JSON.stringify({ writes: [{ path: 'contents/kunst/.folder.yaml', text: 'title: Kunst\n' }], removals: [], branch: 'submission/anna/fest', name: 'Fest' }) }), env, gh.fn)
    expect(commit.status).toBe(400)
  })

  it('asks GitHub for the texts with variables, not by putting paths into the query', async () => {
    const { gh, cookie } = await setup()
    await handle(request(cookie, '/api/repo/index'), env, gh.fn)
    const query = gh.calls.find((c) => c.url === '/graphql' && String(c.body.query).includes('text'))!.body
    expect(query.query).not.toContain('erika')
    expect(query.variables.e0).toBe('head-main:entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml')
  })
})

describe('reading a submission', () => {
  it('reads the base branch while the submission has no branch, and the branch once it has', async () => {
    const { gh, cookie } = await setup()
    const before = await (await handle(request(cookie, `/api/repo/index?branch=${BRANCH}`), env, gh.fn)).json() as any
    expect(before).toMatchObject({ branch: BRANCH, exists: false })
    expect(before.entries).toHaveLength(1)
    await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\nname: Feuerwehrhaus\n' }), env, gh.fn)
    const after = await (await handle(request(cookie, `/api/repo/index?branch=${BRANCH}`), env, gh.fn)).json() as any
    expect(after.exists).toBe(true)
    expect(after.entries.map((e: any) => e.path)).toEqual(['entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml'])
  })

  it('takes only the branch of a submission', async () => {
    const { gh, cookie } = await setup()
    for (const branch of ['main', 'edit/anna', 'submission/anna', 'submission/anna/A b']) {
      const response = await handle(request(cookie, `/api/repo/index?branch=${encodeURIComponent(branch)}`), env, gh.fn)
      expect(response.status, branch).toBe(400)
    }
  })
})

describe('saving an entry', () => {
  const NEW = 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\nname: Feuerwehrhaus\n'

  it('makes the branch of the submission on the first save and commits there, never on the base branch', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)
    expect(await response.json()).toMatchObject({ branch: BRANCH, commit: expect.any(String), pull: 1 })
    expect(gh.branches.get(BRANCH)!.get('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml')).toBe(NEW)
    expect(gh.branches.get('main')!.has('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml')).toBe(false)
    const created = gh.calls.find((c) => c.method === 'POST' && c.url === '/repos/o/r/git/refs')!.body
    // made at the new commit (whose parent is the head of the base branch): branch and commit at once
    expect(created).toEqual({ ref: `refs/heads/${BRANCH}`, sha: 'commit-tree-0' })
  })

  it('opens the pull request as a draft with the name of the submission, once', async () => {
    const { gh, cookie } = await setup()
    await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW, name: 'Feuerwehr & Fest' }), env, gh.fn)
    expect(gh.pulls).toHaveLength(1)
    expect(gh.pulls[0]).toMatchObject({ title: 'Feuerwehr & Fest', draft: true, head: { ref: BRANCH }, base: { ref: 'main' } })
    const sha = gh.blob(NEW)
    const second = await (await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW + '# x\n', sha, name: 'Something else' }), env, gh.fn)).json() as any
    expect(gh.pulls).toHaveLength(1)
    expect(second.pull).toBe(1)
  })

  it('needs a name for the first save, but not for the next', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW, name: undefined }), env, gh.fn)
    expect(response.status).toBe(400)
    expect(gh.branches.has(BRANCH)).toBe(false)
    await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)
    const next = await handle(put(cookie, { path: 'entities/a/e/01m8yr78b83bqy7jxhfs8fgfae.yaml', text: NEW.replace('01m8yr78b83bqy7jxhfs8fgfaa', '01m8yr78b83bqy7jxhfs8fgfae'), name: undefined }), env, gh.fn)
    expect(next.status).toBe(200)
  })

  it('has no pull request while the submission does not differ from the base, and opens it on the save that does', async () => {
    const { gh, cookie } = await setup()
    const same = await (await handle(put(cookie, { path: 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', text: PERSON, sha: gh.blob(PERSON) }), env, gh.fn)).json() as any
    expect(same.pull).toBeUndefined()
    expect(gh.pulls).toHaveLength(0)
    const changed = await (await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)).json() as any
    expect(changed.pull).toBe(1)
  })

  it('does not take a save to a submission that is accepted or closed', async () => {
    const { gh, cookie } = await setup()
    await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)
    gh.pulls[0].state = 'closed'
    const response = await handle(put(cookie, { path: 'entities/a/e/01m8yr78b83bqy7jxhfs8fgfae.yaml', text: NEW.replace('01m8yr78b83bqy7jxhfs8fgfaa', '01m8yr78b83bqy7jxhfs8fgfae') }), env, gh.fn)
    expect(response.status).toBe(409)
    expect(((await response.json()) as any).error).toMatch(/abgeschlossen/)
  })

  it('takes a new submission of a name whose branch is gone (the earlier one was accepted)', async () => {
    const { gh, cookie } = await setup()
    await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)
    gh.pulls[0].state = 'closed'
    gh.pulls[0].merged_at = 'x'
    gh.branches.delete(BRANCH)
    const response = await handle(put(cookie, { path: 'entities/a/e/01m8yr78b83bqy7jxhfs8fgfae.yaml', text: NEW.replace('01m8yr78b83bqy7jxhfs8fgfaa', '01m8yr78b83bqy7jxhfs8fgfae') }), env, gh.fn)
    expect(response.status).toBe(200)
    expect(gh.pulls).toHaveLength(2)
  })

  it('does not make a second branch', async () => {
    const { gh, cookie } = await setup()
    await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)
    const changed = NEW.replace('Feuerwehrhaus', 'Feuerwehrhaus Schnackenburg')
    const ok = await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: changed }), env, gh.fn)
    expect(ok.status).toBe(200)
    expect(gh.calls.filter((c) => c.url === '/repos/o/r/git/refs')).toHaveLength(1)
  })

  it('refuses text that is not YAML, with the issues, and writes nothing', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: 'id: [feuerwehrhaus\ntype: place\n' }), env, gh.fn)
    expect(response.status).toBe(422)
    expect(((await response.json()) as any).issues[0].message).toMatch(/YAML syntax error/)
    expect(gh.calls.some((c) => c.url === '/repos/o/r/git/trees')).toBe(false)
    expect(gh.branches.has(BRANCH)).toBe(false)
  })

  it('takes an unfinished entry (a required field is missing): that is held back at the merge, not at the save', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\n' }), env, gh.fn)
    expect(response.status).toBe(200)
  })

  it('refuses an entry that is not where its id and type say', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(put(cookie, { path: 'contents/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)
    expect(response.status).toBe(422)
    expect(((await response.json()) as any).issues[0].message).toMatch(/belongs in entities\/a\/a\//)
    const other = await handle(put(cookie, { path: 'entities/a/b/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }), env, gh.fn)
    expect(other.status).toBe(422)
  })

  it('only takes paths of entries', async () => {
    const { gh, cookie } = await setup()
    for (const path of ['.github/workflows/validate.yml', 'entities/../x.yaml', 'README.md', 'entities/places/Haus.yaml', '/entities/a/d/01m8yr78b83bqy7jxhfs8fgfad.yaml', 'other/a.yaml']) {
      const response = await handle(put(cookie, { path, text: NEW }), env, gh.fn)
      expect(response.status, path).toBe(400)
    }
    expect(gh.calls.some((c) => c.url === '/repos/o/r/git/trees')).toBe(false)
  })

  it('does not take a submission from another origin', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(put(cookie, { path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }, { origin: 'https://evil.example' }), env, gh.fn)
    expect(response.status).toBe(403)
  })
})

describe('removing an entry', () => {
  it('commits the removal on the branch of the submission', async () => {
    const { gh, cookie } = await setup()
    const path = 'entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml'
    const response = await handle(request(cookie, '/api/repo/commit', { method: 'POST', body: JSON.stringify({ writes: [], removals: [path], branch: BRANCH, name: 'Fest' }) }), env, gh.fn)
    expect(response.status).toBe(200)
    expect(gh.branches.get(BRANCH)!.has(path)).toBe(false)
    expect(gh.branches.get('main')!.has(path)).toBe(true)
  })
})

describe('helpers', () => {
  it('checks what core checks', () => {
    expect(checkBeforeSaving('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', PERSON)).toEqual([])
    expect(checkBeforeSaving('contents/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', PERSON)[0].message).toMatch(/belongs in entities\/3\/k\//)
    expect(checkBeforeSaving('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml', 'id: 01kb4z8m3q7xv2n5r6t9c0ep3k\ntype: person\n')).toEqual([]) // unfinished is not refused
  })
})

describe('committing several entries at once', () => {
  const NEW = 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\nname: Feuerwehrhaus\n'
  const commit = (cookie: string, data: Record<string, unknown>) => request(cookie, '/api/repo/commit', { method: 'POST', body: JSON.stringify({ branch: BRANCH, name: 'Umbenennung', ...data }) })

const ANNA = 'id: 01m8yr78b83bqy7jxhfs8fgfbb\ntype: person\nname: Anna Müller\nprofile: true\n'
const ANNA_PATH = 'entities/b/b/01m8yr78b83bqy7jxhfs8fgfbb.yaml'

it('makes no handle of its own for a person with a public profile: that is for the sign-in service', async () => {
  const { gh, cookie } = await setup()
  await handle(commit(cookie, { writes: [{ path: ANNA_PATH, text: ANNA }] }), env, gh.fn)
  const saved = gh.branches.get(BRANCH)!.get(ANNA_PATH)!
  expect(saved).not.toContain('handle')
  expect(saved).toContain('profile: true')
})

it('keeps the handle that the stored version has, also when the form sends none', async () => {
  const { gh, cookie } = await setup()
  gh.branches.get('main')!.set(ANNA_PATH, `${ANNA}handle: anna-mueller\n`)
  await handle(commit(cookie, { writes: [{ path: ANNA_PATH, text: ANNA.replace('Anna Müller', 'Anna Meier') }] }), env, gh.fn)
  const saved = gh.branches.get(BRANCH)!.get(ANNA_PATH)!
  expect(saved).toContain('handle: anna-mueller')
  expect(saved).toContain('Anna Meier')
})

it('reads the stored versions of many persons together, not one request each (a rename can write hundreds)', async () => {
  const { gh, cookie } = await setup()
  const ids = Array.from({ length: 30 }, (_, i) => `01m8yr78b83bqy7jxhfs8fg${String(i).padStart(3, '0').replace(/0/g, 'a').replace(/1/g, 'b').replace(/[2-9]/g, (d) => 'cdefghjkm'[Number(d) - 2])}`)
  const writes = ids.map((id) => ({ path: entryPath('person', id), text: `id: ${id}\ntype: person\nname: Person ${id}\n` }))
  for (const write of writes) gh.branches.get('main')!.set(write.path, `${write.text}handle: h-${write.path.slice(-10, -5)}\n`)
  const before = gh.calls.length
  const response = await handle(commit(cookie, { writes }), env, gh.fn)
  expect(response.status).toBe(200)
  const reads = gh.calls.slice(before).filter((c) => c.url === '/graphql' && String(c.body.query).includes('text'))
  expect(reads.length).toBeLessThanOrEqual(2) // the branch, then the base for what the branch lacks
  for (const write of writes) expect(gh.branches.get(BRANCH)!.get(write.path)).toContain('handle: h-')
})

  it('moves files and rewrites others in one commit on the branch, and opens the draft pull request', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(commit(cookie, { writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }], removals: ['entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml'] }), env, gh.fn)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ branch: BRANCH, pull: 1 })
    const branch = gh.branches.get(BRANCH)!
    expect(branch.get('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml')).toBe(NEW)
    expect(branch.has('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml')).toBe(false)
    expect(gh.branches.get('main')!.has('entities/3/k/01kb4z8m3q7xv2n5r6t9c0ep3k.yaml')).toBe(true)
    // A new branch is made at the commit: no ref at the base that is moved afterwards.
    expect(gh.calls.filter((c) => c.method === 'PATCH' && c.url.includes('/git/refs/heads/'))).toHaveLength(0)
    expect(gh.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/git/refs'))).toHaveLength(1)
    expect(gh.pulls[0]).toMatchObject({ title: 'Umbenennung', draft: true })
  })

  it('asks for the branch once, and for pull requests not at all when the branch is new', async () => {
    const { gh, cookie } = await setup()
    await handle(commit(cookie, { writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }] }), env, gh.fn)
    expect(gh.calls.filter((c) => c.method === 'GET' && c.url.includes(`/git/ref/heads/${BRANCH}`))).toHaveLength(1)
    expect(gh.calls.filter((c) => c.method === 'GET' && c.url.includes('/pulls'))).toHaveLength(0)
  })

  it('moves a branch that is there with a second commit (the ref is moved, the pull request is the one that is there)', async () => {
    const { gh, cookie } = await setup()
    await handle(commit(cookie, { writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }] }), env, gh.fn)
    const response = await handle(commit(cookie, { writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: `${NEW}note: x\n` }] }), env, gh.fn)
    expect(await response.json()).toMatchObject({ pull: 1 })
    expect(gh.calls.filter((c) => c.method === 'PATCH' && c.url.includes('/git/refs/heads/'))).toHaveLength(1)
    expect(gh.pulls).toHaveLength(1)
  })

  it('looks up neither the branch nor the pull request when the app says which commit and pull request it knows', async () => {
    const { gh, cookie } = await setup()
    const first = await (await handle(commit(cookie, { writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }] }), env, gh.fn)).json() as any
    const before = gh.calls.length
    const response = await handle(commit(cookie, { head: `head-${BRANCH}`, pull: first.pull, writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: `${NEW}note: x\n` }] }), env, gh.fn)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ pull: first.pull })
    expect(gh.branches.get(BRANCH)!.get('entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml')).toBe(`${NEW}note: x\n`)
    const since = gh.calls.slice(before)
    expect(since.filter((c) => c.method === 'GET' && (c.url.includes(`/git/ref/heads/${BRANCH}`) || c.url.includes('/pulls')))).toHaveLength(0)
  })

  it('writes nothing if one of the entries is not valid', async () => {
    const { gh, cookie } = await setup()
    const response = await handle(commit(cookie, { writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }, { path: 'entities/a/h/01m8yr78b83bqy7jxhfs8fgfah.yaml', text: 'type: [place\n' }] }), env, gh.fn)
    expect(response.status).toBe(422)
    expect(gh.branches.has(BRANCH)).toBe(false)
  })

  it('refuses an empty commit and a path that is there twice', async () => {
    const { gh, cookie } = await setup()
    expect((await handle(commit(cookie, {}), env, gh.fn)).status).toBe(400)
    const twice = await handle(commit(cookie, { writes: [{ path: 'entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml', text: NEW }], removals: ['entities/a/a/01m8yr78b83bqy7jxhfs8fgfaa.yaml'] }), env, gh.fn)
    expect(twice.status).toBe(400)
  })
})
