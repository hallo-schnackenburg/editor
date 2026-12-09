// Writes the news of a data repository: `npm run build-news -- <directory of the repository> <output directory> [now, 2026-12-09T21:30:00+01:00]`.
// CI runs this on every push to the base branch and on a schedule (templates/validate.yml): news.json is kept on the branch `artifacts` with the
// index. See core/src/news-feed.ts.

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { buildNews } from '../src/news-feed.js'
import type { RepoFile } from '../src/repo.js'

const [root = '.', output, given] = process.argv.slice(2)
if (!output) {
  console.error('usage: build-news <directory of the repository> <output directory> [now]')
  process.exit(2)
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const files: RepoFile[] = ['contents', 'entities'].flatMap((dir) => {
  try {
    return walk(join(root, dir)).filter((file) => file.endsWith('.yaml')).map((file) => ({ path: relative(root, file).split('\\').join('/'), text: readFileSync(file, 'utf8') }))
  } catch {
    return []
  }
})

const news = buildNews(files, given ? new Date(given) : new Date())
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'news.json'), JSON.stringify(news))
console.log(`news.json: ${news.items.length} items written to ${output}`)
