// Prints the clients to build again, one line `<owner/repo> <workflow>` each: `npm run consumers-changed -- <consumers.yaml> <previous artifacts> <new artifacts>`.
// The artifacts job runs this with the clone of the branch `artifacts` as it was (it may be missing: then everything counts as changed)
// and the directory of the artifacts it just made. See core/src/consumers.ts.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedConsumers, parseConsumers } from '../src/consumers.js'

const [file, before, now] = process.argv.slice(2)
if (!file || !before || !now) {
  console.error('usage: consumers-changed <consumers.yaml> <previous artifacts> <new artifacts>')
  process.exit(2)
}

const consumers = parseConsumers(readFileSync(file, 'utf8'))
const read = (dir: string) => new Map(consumers.flatMap((c) => c.reads).filter((f) => existsSync(join(dir, f))).map((f) => [f, readFileSync(join(dir, f), 'utf8')] as const))
for (const c of changedConsumers(consumers, read(before), read(now))) console.log(`${c.repo} ${c.workflow}`)
