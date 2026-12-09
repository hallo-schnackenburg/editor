import { describe, expect, it } from 'vitest'
import { updateSubmission } from '../src/update.js'

const id = (c: string) => `01${c.repeat(24)}`
const [EVENT, PAGE, OTHER] = [id('a'), id('b'), id('c')]
const E = `entities/${EVENT[2]}/${EVENT[3]}/${EVENT}.yaml`
const P = `contents/${PAGE[2]}/${PAGE[3]}/${PAGE}.yaml`
const event = `id: ${EVENT}\ntype: event\nname: Aktion\n`
const flow = `id: ${PAGE}\ntype: content\ntitle: Seite\nabout: [${OTHER}, ${EVENT}]\n`
const block = (about: string[]) => `id: ${PAGE}\ntype: content\ntitle: Seite\nabout:\n${about.map((a) => `  - ${a}`).join('\n')}\n`

/** A GitHub with three commits: B (common), H (the branch) and M (the base branch). */
function github(commits: Record<string, Record<string, string>>, files: { common: [string, string][]; branch: [string, string][]; main: [string, string][] }, aheadBy = 1) {
  const calls: { method: string; path: string; body?: any }[] = []
  const list = (rows: [string, string][]) => rows.map(([filename, status]) => ({ filename, status, sha: `sha-${filename}` }))
  const fn = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname.replace('/repos/o/r', '') + new URL(url).search
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    if (path === '/git/ref/heads/main') return json({ object: { sha: 'M' } })
    if (path.startsWith('/compare/H...M')) return json({ merge_base_commit: { sha: 'B' }, ahead_by: aheadBy, files: [] })
    if (path.startsWith('/compare/B...M')) return json({ files: list(files.main) })
    if (path.startsWith('/compare/B...H')) return json({ files: list(files.branch) })
    if (path === '/graphql') {
      const repository: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(body.variables as Record<string, string>)) {
        if (!/^e\d+$/.test(k)) continue
        const [ref, ...rest] = v.split(':')
        const text = commits[ref]?.[rest.join(':')]
        repository[`f${k.slice(1)}`] = text === undefined ? null : { oid: `oid-${text.length}`, text }
      }
      return json({ data: { repository } })
    }
    if (path === '/git/commits/M') return json({ tree: { sha: 'T' } })
    if (path === '/git/trees') return json({ sha: 'T2' })
    if (path === '/git/commits') return json({ sha: 'C' })
    if (method === 'PATCH') return json({})
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  return { fn, calls }
}

describe('updateSubmission', () => {
  it('says so when the branch has everything', async () => {
    const gh = github({}, { common: [], branch: [], main: [] }, 0)
    expect(await updateSubmission('t', 'o/r', 'submission/a/b', 'H', 'main', {}, gh.fn)).toEqual({ state: 'current' })
  })

  it('keeps a deleted entry deleted when the base branch only reformatted the file that referred to it', async () => {
    const gh = github(
      { B: { [E]: event, [P]: flow }, H: { [P]: block([OTHER]) }, M: { [E]: event, [P]: `id: ${PAGE}\ntype: content\ntitle: Seite\nabout:\n  [\n    ${OTHER},\n    ${EVENT}\n  ]\n` } },
      { common: [], branch: [[E, 'removed'], [P, 'modified']], main: [[P, 'modified']] },
    )
    const result = await updateSubmission('t', 'o/r', 'submission/a/b', 'H', 'main', {}, gh.fn)
    expect(result).toMatchObject({ state: 'updated', head: 'C' })
    const tree = gh.calls.find((c) => c.path === '/git/trees')!.body
    expect(tree.base_tree).toBe('T')
    expect(tree.tree).toEqual(expect.arrayContaining([{ path: E, mode: '100644', type: 'blob', sha: null }, { path: P, mode: '100644', type: 'blob', content: block([OTHER]) }]))
    expect(gh.calls.find((c) => c.path === '/git/commits')!.body.parents).toEqual(['H', 'M'])
    expect(gh.calls.find((c) => c.method === 'PATCH')!.path).toBe('/git/refs/heads/submission/a/b')
  })

  it('returns the conflicts and writes nothing, and goes through with the answers', async () => {
    const commits = { B: { [P]: block([OTHER]) }, H: { [P]: block([OTHER]).replace('Seite', 'Meine') }, M: { [P]: block([OTHER]).replace('Seite', 'Ihre') } }
    const files = { common: [], branch: [[P, 'modified']] as [string, string][], main: [[P, 'modified']] as [string, string][] }
    const open = github(commits, files)
    const first = await updateSubmission('t', 'o/r', 'submission/a/b', 'H', 'main', {}, open.fn)
    expect(first).toMatchObject({ state: 'conflicts', conflicts: [{ key: `${P}#title`, mine: 'Meine', theirs: 'Ihre' }] })
    expect(open.calls.some((c) => c.method === 'POST' && c.path === '/git/commits')).toBe(false)
    const answered = github(commits, files)
    expect(await updateSubmission('t', 'o/r', 'submission/a/b', 'H', 'main', { [`${P}#title`]: 'theirs' }, answered.fn)).toMatchObject({ state: 'updated' })
    expect(answered.calls.find((c) => c.path === '/git/trees')!.body.tree).toEqual([])
  })

  it('brings the files of the branch that are no entries along, and takes the base branch where both changed them', async () => {
    const gh = github({ B: {}, H: {}, M: {} }, { common: [], branch: [['notes.md', 'added'], ['x.md', 'modified']], main: [['x.md', 'modified'], [P, 'added']] })
    await updateSubmission('t', 'o/r', 'submission/a/b', 'H', 'main', {}, gh.fn)
    const tree = gh.calls.find((c) => c.path === '/git/trees')!.body.tree
    expect(tree).toEqual([{ path: 'notes.md', mode: '100644', type: 'blob', sha: 'sha-notes.md' }])
  })
})
