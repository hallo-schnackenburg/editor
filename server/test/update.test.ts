import { describe, expect, it } from 'vitest'
import { splitEntry } from '@editor/core'
import { lostFiles, updateSubmission } from '../src/update.js'

const id = (c: string) => `01${c.repeat(24)}`
const [EVENT, PAGE, OTHER] = [id('a'), id('b'), id('c')]
const E = `entities/${EVENT[2]}/${EVENT[3]}/${EVENT}.yaml`
const P = `contents/${PAGE[2]}/${PAGE[3]}/${PAGE}.yaml`
const event = `id: ${EVENT}\ntype: event\nname:\n  - value: Aktion\n`
const flow = `id: ${PAGE}\ntype: content\ntitle: Seite\nabout: [${OTHER}, ${EVENT}]\n`
const block = (about: string[]) => `id: ${PAGE}\ntype: content\ntitle: Seite\nabout:\n${about.map((a) => `  - ${a}`).join('\n')}\n`

/** A GitHub with three commits: B (common), H (the branch) and M (the base branch). */
function github(commits: Record<string, Record<string, string>>, files: { common: [string, string][]; branch: [string, string][]; main: [string, string][] }, aheadBy = 1) {
  const calls: { method: string; path: string; body?: any }[] = []
  // The trees of B (common), H (branch) and M (base branch), by blob sha: what a side changed is different from B, what it added is missing in B.
  const treeOf = (rows: [string, string][]) => {
    const tree = new Map<string, string>()
    for (const [filename, status] of [...files.branch, ...files.main]) if (status !== 'added') tree.set(filename, `base-${filename}`)
    for (const [filename, status] of rows) {
      if (status === 'removed') tree.delete(filename)
      else tree.set(filename, `sha-${filename}`)
    }
    return tree
  }
  const trees: Record<string, Map<string, string>> = { B: treeOf([]), H: treeOf(files.branch), M: treeOf(files.main) }
  const fn = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname.replace('/repos/o/r', '') + new URL(url).search
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    if (path === '/git/ref/heads/main') return json({ object: { sha: 'M' } })
    if (path.startsWith('/compare/H...M')) return json({ merge_base_commit: { sha: 'B' }, ahead_by: aheadBy, files: [] })
    const tree = path.match(/^\/git\/trees\/([BHM])\?recursive=1$/)
    if (tree) return json({ truncated: false, tree: [...trees[tree[1]]].map(([p, sha]) => ({ path: p, type: 'blob', sha })) })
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

  it('merges a branch with more than 300 changed files without losing one', async () => {
    const ids = Array.from({ length: 350 }, (_, i) => `01${String(i).padStart(24, '0')}`)
    const path = (i: string) => `entities/${i[2]}/${i[3]}/${i}.yaml`
    const added: [string, string][] = ids.map((i) => [path(i), 'added'])
    const head = Object.fromEntries(ids.map((i) => [path(i), `id: ${i}\ntype: event\nname:\n  - value: Aktion\n`]))
    const gh = github({ B: {}, H: head, M: {} }, { common: [], branch: added, main: [['notes.md', 'added']] })
    expect(await updateSubmission('t', 'o/r', 'submission/a/b', 'H', 'main', {}, gh.fn)).toMatchObject({ state: 'updated' })
    const nodes = gh.calls.find((c) => c.path === '/git/trees')!.body.tree as { path: string; sha?: null }[]
    expect(nodes).toHaveLength(350)
    expect(nodes.some((n) => n.sha === null)).toBe(false)
  })

  it('refuses a merge that would lose files nobody deleted', () => {
    const [head, common, main] = [new Map([['a', '1'], ['b', '1'], ['c', '1']]), new Map([['a', '1'], ['b', '1'], ['c', '1']]), new Map([['a', '1'], ['b', '1'], ['c', '1']])]
    expect(lostFiles({ head, common, main, tree: [], removed: new Set() })).toEqual([])
    // the tree drops b although neither side deleted it
    expect(lostFiles({ head, common, main, tree: [{ path: 'b', sha: null }], removed: new Set() })).toEqual(['b'])
    expect(lostFiles({ head, common, main, tree: [{ path: 'b', sha: null }], removed: new Set(['b']) })).toEqual([])
    // the base branch deleted c since the common ancestor
    main.delete('c')
    expect(lostFiles({ head, common, main, tree: [], removed: new Set() })).toEqual([])
  })
})

describe('texts of the files of an object', () => {
  const path = `objects/z/z/01${'z'.repeat(24)}.yaml`
  const page = (sha: string, said?: string) => `  - role: page\n    path: x\n    sha256: ${sha.repeat(64)}\n${said ? `    transcript:\n      text: "${said}"\n` : ''}`
  const card = (a?: string, b?: string, title = 'Karte') => `id: 01${'z'.repeat(24)}\ntype: object:document\ntitle: ${title}\nfiles:\n${page('a', a)}${page('b', b)}`
  const [TA, TB] = ['a', 'b'].map((c) => path.replace('.yaml', `.${c.repeat(12)}.txt`))
  /** What the three sides have, and the tree the update makes of it. */
  async function run(base: string, mine: string, theirs: string, answers: Record<string, 'mine' | 'theirs'> = {}) {
    const stored = async (whole: string) => { const { text, files } = await splitEntry(path, whole); return { [path]: text, ...Object.fromEntries(files.map((f) => [f.path, f.text])) } as Record<string, string> }
    const [B, H, M] = await Promise.all([base, mine, theirs].map(stored))
    const changed = (to: Record<string, string>) => [...new Set([...Object.keys(B), ...Object.keys(to)])].filter((p) => B[p] !== to[p]).map((p): [string, string] => [p, !(p in B) ? 'added' : !(p in to) ? 'removed' : 'modified'])
    const gh = github({ B, H, M }, { common: [], branch: changed(H), main: changed(M) })
    const result = await updateSubmission('t', 'o/r', 'submission/a/b', 'H', 'main', answers, gh.fn)
    const made = gh.calls.find((c) => c.path === '/git/trees')?.body.tree as { path: string; content?: string; sha?: null }[] | undefined
    const after = { ...M }
    for (const node of made ?? []) if (node.sha === null) delete after[node.path]; else after[node.path] = node.content!
    return { result, after, stored }
  }

  it('are merged page by page', async () => {
    const { result, after, stored } = await run(card('Eins', 'Zwei'), card('Eins!', 'Zwei'), card('Eins', 'Zwei!'))
    expect(result.state).toBe('updated')
    expect(after).toEqual(await stored(card('Eins!', 'Zwei!')))
    expect([after[TA], after[TB]]).toEqual(['Eins!\n', 'Zwei!\n'])
  })
  it('are a conflict when both changed the same page, and nothing is lost with either answer', async () => {
    const sides = [card('Eins'), card('Meins', 'Neu'), card('Deins')] as const
    expect((await run(...sides)).result).toMatchObject({ state: 'conflicts', conflicts: [{ field: 'files' }] })
    const theirs = await run(...sides, { [`${path}#files`]: 'theirs' })
    expect(theirs.result.state).toBe('updated')
    expect(theirs.after[TA]).toBe('Deins\n')
    expect((await run(...sides, { [`${path}#files`]: 'mine' })).after[TA]).toBe('Meins\n')
  })
  it('go with the whole entry when that is decided', async () => {
    const other = card('Eins').replace('Karte', 'Andere')
    const sides = [card('Eins'), card('Eins', 'Neu'), other.slice(0, other.lastIndexOf('  - role'))] as const
    const answers = Object.fromEntries(['', 'files'].map((field) => [`${path}#${field}`, 'theirs' as const]))
    const { result, after } = await run(...sides, answers)
    expect(result.state).toBe('updated')
    expect(Object.keys(after)).not.toContain(TB)
    expect(after[TA]).toBe('Eins\n')
  })
  it('go when the branch took them away', async () => {
    const { result, after } = await run(card('Eins', 'Zwei'), card('Eins'), card('Eins', 'Zwei', 'Postkarte'))
    expect(result.state).toBe('updated')
    expect(Object.keys(after).sort()).toEqual([TA, path].sort())
  })
})
