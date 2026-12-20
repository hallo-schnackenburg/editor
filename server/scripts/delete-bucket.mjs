// Empties and deletes a bucket (Hetzner's console only deletes empty buckets). Run from server/:
//   node --experimental-strip-types scripts/delete-bucket.mjs <local|dev|production|.secrets/file> <bucket> [--yes]
// The keys come from .secrets/<environment> (see environment.mjs), or from a file of your own in .secrets/ with S3_ACCESS_KEY_ID and
// S3_SECRET_ACCESS_KEY (S3_ENDPOINT is https://nbg1.your-objectstorage.com without it). The Hetzner project of the keys has to be the one of the bucket.
// Without --yes it only lists what it would delete. It refuses every bucket that an environment of wrangler.toml or .secrets/local
// still uses. It prints only counts and statuses, never the keys.

import { presign } from '../src/s3.ts'
import { ENVIRONMENTS, loadEnvironment, readVarsFile } from './environment.mjs'

const [environmentName, bucket, ...flags] = process.argv.slice(2)
const confirmed = flags.includes('--yes')
if (!environmentName || !bucket || flags.some((flag) => flag !== '--yes')) {
  console.error('Usage: node --experimental-strip-types scripts/delete-bucket.mjs <local|dev|production|.secrets/file> <bucket> [--yes]')
  process.exit(1)
}

let keys
try {
  if (ENVIRONMENTS.includes(environmentName)) {
    keys = loadEnvironment(environmentName).config
  } else {
    if (!environmentName.startsWith('.secrets/') || environmentName.includes('..')) throw new Error('Give an environment, or a file in .secrets/')
    const vars = readVarsFile(environmentName)
    keys = {
      endpoint: vars.S3_ENDPOINT || 'https://nbg1.your-objectstorage.com',
      accessKeyId: vars.S3_ACCESS_KEY_ID,
      secretAccessKey: vars.S3_SECRET_ACCESS_KEY,
    }
    if (!keys.accessKeyId || !keys.secretAccessKey) throw new Error(`S3_ACCESS_KEY_ID or S3_SECRET_ACCESS_KEY missing in ${environmentName}`)
  }
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

// The buckets that are in use: never touched.
const inUse = new Set()
for (const name of ENVIRONMENTS) {
  try {
    inUse.add(loadEnvironment(name).config.bucket)
  } catch {
    // an environment without keys: its bucket is in wrangler.toml, read below
  }
}
const config = { ...keys, bucket }
if (inUse.has(bucket)) {
  console.error(`REFUSED ${bucket} is the bucket of an environment (wrangler.toml or .secrets/local).`)
  process.exit(1)
}

const request = async (method, key = '', query = {}) => {
  const url = await presign(config, { method, key, expires: 300, query })
  return fetch(url, { method })
}
const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

const head = (await request('HEAD')).status
if (head === 404) {
  console.log(`ok   bucket ${bucket} does not exist (status 404), nothing to do`)
  process.exit(0)
}
if (head !== 200) {
  console.error(`FAIL bucket ${bucket}: status ${head}. These keys cannot reach it (wrong Hetzner project?).`)
  process.exit(1)
}

// 1. Every object.
const objects = []
let token
do {
  const res = await request('GET', '', { 'list-type': '2', 'max-keys': '1000', ...(token ? { 'continuation-token': token } : {}) })
  if (!res.ok) {
    console.error(`FAIL listing ${bucket}: status ${res.status}`)
    process.exit(1)
  }
  const xml = await res.text()
  for (const [, block] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    objects.push({ key: unescape(block.match(/<Key>([\s\S]*?)<\/Key>/)[1]), size: Number(block.match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0) })
  }
  token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? unescape(xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)[1]) : undefined
} while (token)

const megabytes = (objects.reduce((sum, o) => sum + o.size, 0) / 1e6).toFixed(1)
console.log(`${bucket}: ${objects.length} objects, ${megabytes} MB`)
if (!confirmed) {
  console.log('Dry run. Add --yes to delete these objects and the bucket.')
  process.exit(0)
}

// 2. Delete the objects, a few at a time.
let deleted = 0
let failed = 0
const queue = [...objects]
const worker = async () => {
  for (let object = queue.shift(); object; object = queue.shift()) {
    const res = await request('DELETE', object.key)
    if (res.ok) deleted += 1
    else failed += 1
    if ((deleted + failed) % 100 === 0) console.log(`     ${deleted + failed}/${objects.length}`)
  }
}
await Promise.all(Array.from({ length: 12 }, worker))
console.log(`${failed ? 'FAIL' : 'ok  '} deleted ${deleted} of ${objects.length} objects${failed ? `, ${failed} failed` : ''}`)
if (failed) process.exit(1)

// 3. Old versions and delete markers: a bucket with versioning keeps them after a delete, and they keep the bucket from being deleted.
let versionsDeleted = 0
let versionsListed = 0
let keyMarker
let versionMarker
do {
  const res = await request('GET', '', { versions: '', 'max-keys': '1000', ...(keyMarker ? { 'key-marker': keyMarker, 'version-id-marker': versionMarker ?? '' } : {}) })
  if (!res.ok) {
    console.log(`note listing versions: status ${res.status}`)
    break
  }
  const xml = await res.text()
  const found = [...xml.matchAll(/<(Version|DeleteMarker)>([\s\S]*?)<\/\1>/g)].map(([, , block]) => ({
    key: unescape(block.match(/<Key>([\s\S]*?)<\/Key>/)[1]),
    id: unescape(block.match(/<VersionId>([\s\S]*?)<\/VersionId>/)?.[1] ?? ''),
  }))
  versionsListed += found.length
  for (const version of found) {
    // Objects from before versioning was switched on have the version id "null", which has to be given as it is.
    const res = await request('DELETE', version.key, { versionId: version.id || 'null' })
    if (res.ok) versionsDeleted += 1
    else console.log(`note version ${version.id || 'null'} of ${version.key}: status ${res.status}`)
  }
  const more = /<IsTruncated>true<\/IsTruncated>/.test(xml)
  keyMarker = more ? unescape(xml.match(/<NextKeyMarker>([\s\S]*?)<\/NextKeyMarker>/)?.[1] ?? '') : undefined
  versionMarker = more ? unescape(xml.match(/<NextVersionIdMarker>([\s\S]*?)<\/NextVersionIdMarker>/)?.[1] ?? '') : undefined
  if (more && !keyMarker) break
} while (keyMarker)
console.log(`${versionsDeleted === versionsListed ? 'ok  ' : 'note'} ${versionsDeleted} of ${versionsListed} versions and delete markers deleted`)

// 4. Uploads that were started and never finished keep a bucket from being deleted, and the console does not show them.
let aborted = 0
for (;;) {
  const res = await request('GET', '', { uploads: '' })
  if (!res.ok) {
    console.log(`note listing unfinished uploads: status ${res.status}`)
    break
  }
  const xml = await res.text()
  const uploads = [...xml.matchAll(/<Upload>([\s\S]*?)<\/Upload>/g)].map(([, block]) => ({
    key: unescape(block.match(/<Key>([\s\S]*?)<\/Key>/)[1]),
    id: unescape(block.match(/<UploadId>([\s\S]*?)<\/UploadId>/)[1]),
  }))
  if (!uploads.length) break
  for (const upload of uploads) if ((await request('DELETE', upload.key, { uploadId: upload.id })).ok) aborted += 1
  if (/<IsTruncated>true<\/IsTruncated>/.test(xml) === false) break
}
if (aborted) console.log(`ok   ${aborted} unfinished uploads aborted`)

// 5. The bucket.
const res = await request('DELETE')
console.log(`${res.ok ? 'ok  ' : 'FAIL'} DeleteBucket ${bucket} - status ${res.status}`)
if (!res.ok) console.log((await res.text()).replace(/\s+/g, ' ').slice(0, 300))
process.exit(res.ok ? 0 : 1)
