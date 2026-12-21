// A fake GitHub for the tests of the packages: it knows one repository, its branches, commits and pull requests.

/** Base64 of a text of any length (spreading a large array into fromCharCode overflows the stack). */
const base64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/**
 * A GitHub that knows one repository: a base branch, the branches made on it, what is committed, and the pull requests.
 * Commits are not modelled: the head of a branch is `head-<branch>`, the base the pull requests were opened against is
 * `base-snapshot` (the base branch as it was at the start), and both can be read like a branch.
 */
export function fakeGitHub(initial: Record<string, string> = {}, permissions = { push: true, admin: false }) {
  const files = new Map(Object.entries(initial))
  const branches = new Map<string, Map<string, string>>([['main', new Map(files)]])
  const snapshot = new Map(files)
  const calls: { method: string; url: string; body?: any }[] = []
  // Named by the whole content, as git does (a name by length alone would give two texts of one length the same sha).
  const blob = (text: string) => {
    let hash = 0x811c9dc5
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
    return `sha-${text.length}-${(hash >>> 0).toString(16)}`
  }
  const pulls: any[] = []
  const staged: unknown[] = []
  /** The trees that were made without a base (they start a branch of its own). */
  const roots = new Set<number>()
  const comments = new Map<number, any[]>()
  /** How the checks of every head stand, and whether the base branch asks for them before a merge. */
  const options = { checks: 'success' as 'success' | 'failure' | 'pending' | 'none', protect: false, commenter: undefined as string | undefined }
  const tree = (ref: string) => (ref === 'base-snapshot' ? snapshot : ref.startsWith('head-') ? branches.get(ref.slice(5)) : branches.get(ref))
  const pullJson = (p: any) => ({ ...p, head: { ...p.head }, base: { ...p.base } })

  const fn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, url: `${url.pathname}${url.search}`, body })
    const path = decodeURIComponent(url.pathname)

    if (url.host === 'github.com' && path === '/login/oauth/access_token') {
      return body.code === 'good'
        ? json({ access_token: 'ghu_token', expires_in: 28800, refresh_token: 'ghr_token', refresh_token_expires_in: 15811200 })
        : json({ error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' })
    }
    if (path === '/user') return json({ login: 'anna', name: 'Anna', avatar_url: 'https://avatars.example/anna' })
    if (path === '/repos/o/r') return json({ permissions })
    if (method === 'DELETE' && path.startsWith('/applications/')) return new Response(null, { status: 204 })

    let m = path.match(/^\/repos\/o\/r\/git\/ref\/heads\/(.+)$/)
    if (m) return branches.has(m[1]) ? json({ object: { sha: `head-${m[1]}` } }) : json({ message: 'Not Found' }, 404)
    if (method === 'POST' && path === '/repos/o/r/git/refs') {
      const name = body.ref.replace('refs/heads/', '')
      if (branches.has(name)) return json({ message: 'Reference already exists' }, 422)
      const made = roots.has(Number(String(body.sha).replace('commit-tree-', ''))) ? new Map<string, string>() : new Map(branches.get('main'))
      branches.set(name, made)
      // A branch made at a commit of the atomic commit has what that commit changes (as at GitHub).
      const at = String(body.sha)
      if (at.startsWith('commit-tree-')) {
        for (const n of staged[Number(at.replace('commit-tree-', ''))] as { path: string; content?: string; sha?: null }[]) {
          if (n.sha === null) made.delete(n.path)
          else made.set(n.path, n.content!)
        }
      }
      return json({ ref: body.ref }, 201)
    }
    m = path.match(/^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/)
    if (m && method === 'DELETE') {
      branches.delete(m[1])
      return new Response(null, { status: 204 })
    }
    // commits made of trees (the atomic commit): a tree is only the files it changes on top of its base, a commit points to one, and
    // moving the branch to the commit applies it
    m = path.match(/^\/repos\/o\/r\/git\/commits\/(.+)$/)
    if (m && method === 'GET') return json({ tree: { sha: `tree-of-${m[1]}` } })
    if (method === 'POST' && path === '/repos/o/r/git/trees') {
      staged.push(body.tree)
      // A tree without a base is a root: a branch made at it starts empty.
      if (!body.base_tree) roots.add(staged.length - 1)
      return json({ sha: `tree-${staged.length - 1}` })
    }
    if (method === 'POST' && path === '/repos/o/r/git/commits') return json({ sha: `commit-${body.tree}` })
    m = path.match(/^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/)
    if (m && method === 'PATCH') {
      const branch = branches.get(m[1])
      if (!branch) return json({ message: 'Not Found' }, 404)
      for (const n of staged[Number(String(body.sha).replace('commit-tree-', ''))] as { path: string; content?: string; sha?: null }[]) {
        if (n.sha === null) branch.delete(n.path)
        else branch.set(n.path, n.content!)
      }
      return json({ ref: m[1] })
    }
    m = path.match(/^\/repos\/o\/r\/git\/blobs\/(.+)$/)
    if (m) {
      const wantsRaw = /raw/.test(new Headers(init.headers).get('accept') ?? '')
      for (const t of branches.values()) for (const text of t.values()) if (blob(text) === m[1]) return wantsRaw ? new Response(text) : json({ encoding: 'base64', content: base64(text) })
      return json({ message: 'Not Found' }, 404)
    }
    m = path.match(/^\/repos\/o\/r\/git\/trees\/(.+)$/)
    if (m) {
      const files = [...(tree(m[1]) ?? new Map()).entries()].map(([p, t]) => ({ path: p, type: 'blob', sha: blob(t) }))
      return json({ tree: [{ path: 'entities', type: 'tree', sha: 'x' }, ...files], truncated: false })
    }
    if (method === 'POST' && path === '/graphql') {
      if (String(body.query).includes('markPullRequestReadyForReview')) {
        const p = pulls.find((x) => x.node_id === body.variables.id)
        if (!p) return json({ data: null, errors: [{ message: 'Could not resolve to a node' }] })
        p.draft = false
        return json({ data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } })
      }
      // the open pull requests with what each changes against the base it was opened from
      if (String(body.query).includes('pullRequests(')) {
        const nodes = pulls
          .filter((p) => p.state === 'open' && p.base.ref === body.variables.base)
          .map((p) => {
            const after = tree(p.head.sha) ?? new Map<string, string>()
            const changed = [...new Set([...snapshot.keys(), ...after.keys()])].filter((k) => snapshot.get(k) !== after.get(k)).sort()
            const all = changed.map((k) => ({ path: k, changeType: !after.has(k) ? 'DELETED' : snapshot.has(k) ? 'MODIFIED' : 'ADDED' }))
            return { headRefName: p.head.ref, headRefOid: p.head.sha, files: { totalCount: all.length, nodes: all.slice(0, 100) } }
          })
        return json({ data: { repository: { pullRequests: { nodes } } } })
      }
      const repository: Record<string, unknown> = {}
      Object.entries(body.variables as Record<string, string>).forEach(([k, v]) => {
        // a branch (`ref(qualifiedName:)`): its head
        if (/^r\d+$/.test(k)) {
          const b = v.replace('refs/heads/', '')
          repository[k] = branches.has(b) ? { target: { oid: `head-${b}` } } : null
          return
        }
        if (!/^e\d+$/.test(k)) return
        const [ref, ...p] = v.split(':')
        const text = tree(ref)?.get(p.join(':'))
        repository[`f${k.slice(1)}`] = text === undefined ? null : { oid: blob(text), text }
      })
      return json({ data: { repository } })
    }
    m = path.match(/^\/repos\/o\/r\/contents\/(.+)$/)
    // whether a file is in the tree of a commit (`head-<branch>`)
    if (m && method === 'GET') return tree(url.searchParams.get('ref') ?? '')?.has(m[1]) ? json({ path: m[1] }) : json({ message: 'Not Found' }, 404)
    if (m && (method === 'PUT' || method === 'DELETE')) {
      const branch = branches.get(body.branch)
      if (!branch) return json({ message: 'Branch not found' }, 404)
      const before = branch.get(m[1])
      if (before !== undefined && body.sha !== blob(before)) return json({ message: `${m[1]} does not match ${body.sha}` }, 409)
      if (method === 'DELETE') {
        branch.delete(m[1])
        return json({ commit: { sha: 'commit-delete' } })
      }
      const text = new TextDecoder().decode(Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0)))
      branch.set(m[1], text)
      return json({ content: { sha: blob(text) }, commit: { sha: 'commit-put' } })
    }

    // pull requests
    if (path === '/repos/o/r/pulls' && method === 'GET') {
      const head = url.searchParams.get('head')?.split(':')[1]
      const wanted = url.searchParams.get('state') ?? 'open'
      return json(pulls.filter((p) => (!head || p.head.ref === head) && (wanted === 'all' || p.state === wanted)).map(pullJson).reverse())
    }
    if (path === '/repos/o/r/pulls' && method === 'POST') {
      const branch = branches.get(body.head)
      const same = branch && [...branch].every(([k, v]) => tree('base-snapshot')!.get(k) === v) && branch.size === snapshot.size
      if (!branch || same) return json({ message: `Validation Failed: No commits between ${body.base} and ${body.head}` }, 422)
      const number = pulls.length + 1
      const pull = {
        number,
        node_id: `node-${number}`,
        title: body.title,
        state: 'open',
        draft: !!body.draft,
        merged_at: null,
        html_url: `https://github.com/o/r/pull/${number}`,
        updated_at: '2026-01-01T00:00:00Z',
        head: { ref: body.head, sha: `head-${body.head}`, repo: { full_name: 'o/r' } },
        base: { ref: body.base, sha: 'base-snapshot' },
      }
      pulls.push(pull)
      return json(pullJson(pull), 201)
    }
    m = path.match(/^\/repos\/o\/r\/pulls\/(\d+)(?:\/(merge))?$/)
    if (m) {
      const p = pulls.find((x) => x.number === Number(m![1]))
      if (!p) return json({ message: 'Not Found' }, 404)
      if (m[2] === 'merge' && method === 'PUT') {
        if (p.draft) return json({ message: 'Pull Request is still a draft' }, 405)
        if (options.protect && options.checks !== 'success') return json({ message: 'Required status check "validate" is expected.' }, 405)
        branches.set('main', new Map(branches.get(p.head.ref)))
        p.state = 'closed'
        p.merged_at = '2026-01-02T00:00:00Z'
        return json({ merged: true, sha: 'merge-commit' })
      }
      if (method === 'PATCH') {
        if (body.state !== undefined) p.state = body.state
        if (body.title !== undefined) p.title = body.title
        return json(pullJson(p))
      }
      if (method === 'GET') return json(pullJson(p))
    }
    m = path.match(/^\/repos\/o\/r\/compare\/(.+)\.\.\.(.+)$/)
    if (m) {
      const from = tree(m[1]) ?? new Map<string, string>()
      const to = tree(m[2]) ?? new Map<string, string>()
      const paths = [...new Set([...from.keys(), ...to.keys()])]
      const changed = paths.flatMap((p) => (from.get(p) === to.get(p) ? [] : [{ filename: p, status: !from.has(p) ? 'added' : !to.has(p) ? 'removed' : 'modified' }]))
      return json({ status: 'ahead', merge_base_commit: { sha: m[1] }, files: changed })
    }
    m = path.match(/^\/repos\/o\/r\/commits\/(.+)\/check-runs$/)
    if (m) {
      return json({ check_runs: options.checks === 'none' ? [] : [{ name: 'validate', status: options.checks === 'pending' ? 'in_progress' : 'completed', conclusion: options.checks === 'failure' ? 'failure' : options.checks === 'success' ? 'success' : null }] })
    }
    m = path.match(/^\/repos\/o\/r\/issues\/(\d+)\/comments$/)
    if (m) {
      const list = comments.get(Number(m[1])) ?? []
      if (method === 'POST') {
        const c = { id: list.length + 1, body: body.body, created_at: '2026-01-01T10:00:00Z', issue_url: `https://api.github.com/repos/o/r/issues/${m[1]}`, user: { login: options.commenter ?? 'anna', avatar_url: 'https://avatars.example/anna' } }
        comments.set(Number(m[1]), [...list, c])
        return json(c, 201)
      }
      return json(list)
    }
    m = path.match(/^\/repos\/o\/r\/issues\/comments\/(\d+)$/)
    if (m) {
      const id = Number(m[1])
      for (const [issue, list] of comments) {
        const c = list.find((x: any) => x.id === id)
        if (!c) continue
        if (method === 'PATCH') c.body = body.body
        if (method === 'DELETE') {
          comments.set(issue, list.filter((x: any) => x.id !== id))
          return new Response(null, { status: 204 })
        }
        return json(c)
      }
      return json({ message: 'Not Found' }, 404)
    }
    return json({ message: `unexpected ${method} ${path}` }, 500)
  }) as typeof fetch

  return { fn, calls, branches, blob, pulls, comments, options }
}


/** A fake bucket (S3): lists two keys at a time, deletes, and says for a GET whether a file is there. `files` is what it holds: path to size and time. */
/** `page`: how many keys one answer of a list holds (a real bucket: 1000; small, to try the pages). */
export function fakeStore(host: string, page = 2) {
  const files = new Map<string, { bytes: number; written: string }>()
  const put = (path: string, written = '2026-01-01T00:00:00.000Z', bytes = 5) => files.set(path, { bytes, written })
  const fn = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response | undefined> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (!url.host.endsWith(host)) return undefined
    const key = decodeURIComponent(url.pathname.slice(1))
    if (init.method === 'DELETE') {
      files.delete(key)
      return new Response(null, { status: 204 })
    }
    if (url.searchParams.get('list-type') === '2') {
      const after = url.searchParams.get('continuation-token') ?? ''
      const found = [...files].filter(([k]) => k.startsWith(url.searchParams.get('prefix') ?? '') && k > after).sort(([a], [b]) => (a < b ? -1 : 1))
      const part = found.slice(0, page)
      const next = found.length > page ? `<NextContinuationToken>${part[page - 1][0]}</NextContinuationToken>` : ''
      return new Response(`<ListBucketResult>${next}${part.map(([k, f]) => `<Contents><Key>${k}</Key><LastModified>${f.written}</LastModified><Size>${f.bytes}</Size></Contents>`).join('')}</ListBucketResult>`)
    }
    const file = files.get(key)
    return file ? new Response(null, { status: 200, headers: { 'content-length': String(file.bytes) } }) : new Response(null, { status: 404 })
  }
  return { fn, files, put }
}
