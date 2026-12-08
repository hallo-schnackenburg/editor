import { createReadStream, existsSync } from 'node:fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// In development the database comes from a file (DB_FILE, e.g. the output of `npm run build-sqlite` in core); built, entries.sqlite lies next to
// index.html (CI of the deployment copies it from the branch `artifacts`). Pictures: VITE_FILES_BASE, a prefix for the paths in `files`.
function database(file: string | undefined): Plugin {
  return {
    name: 'dev-database',
    configureServer(server) {
      server.middlewares.use('/entries.sqlite', (_req, res) => {
        if (!file || !existsSync(file)) {
          res.statusCode = 404
          return res.end('DB_FILE is not set')
        }
        res.setHeader('content-type', 'application/octet-stream')
        createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [svelte(), database(env.DB_FILE)],
    optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
    server: { port: 5175, strictPort: true },
    build: { target: 'es2022' },
  }
})
