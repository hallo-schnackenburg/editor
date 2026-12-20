// Pages Function: everything under /api goes to a Worker. The live connection, the activity lines and the webhook of GitHub are the central Worker's (the hub is there);
// everything else is the editor's own Worker.
//
// The app and the Workers must share one address, so that the session cookie is an ordinary
// same-origin cookie (locally, Vite's proxy does the same). A Pages project cannot proxy to another
// host from a _redirects file, but a Function can call a Worker through a service binding.
// The bindings are declared in wrangler.<environment>.toml; the Workers need no public address.
//
// The request is passed on unchanged, so a Worker sees the public https address (it sets
// `Secure` cookies from that), and its response, with Set-Cookie headers and redirects,
// goes back to the browser untouched.

interface Env {
  /** The editor's own Worker. */
  SERVER: { fetch(request: Request): Promise<Response> }
  /** The central Worker. */
  WORKER: { fetch(request: Request): Promise<Response> }
}

const CENTRAL = /^\/api\/(?:live|activity|hook)(?:\/|$)/

/** GET /api/health asks both Workers; the check after a deploy needs one address that is only ok when both answer. */
async function health(request: Request, env: Env): Promise<Response> {
  const ask = async (worker: Env['SERVER']): Promise<boolean> => {
    try {
      return (await worker.fetch(new Request(new URL('/health', request.url), { method: 'GET' }))).ok
    } catch {
      return false
    }
  }
  const [server, worker] = await Promise.all([ask(env.SERVER), ask(env.WORKER)])
  return new Response(JSON.stringify({ server, worker }), {
    status: server && worker ? 200 : 503,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

export const onRequest = ({ request, env }: { request: Request; env: Env }): Promise<Response> => {
  const { pathname } = new URL(request.url)
  if (pathname === '/api/health' && request.method === 'GET') return health(request, env)
  return (CENTRAL.test(pathname) ? env.WORKER : env.SERVER).fetch(request)
}
