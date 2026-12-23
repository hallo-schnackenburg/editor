// POST /upload: the browser says which files it wants to put into the bucket; the Worker checks that
// the paths are ones the app would produce, finds out which files are already there, and hands out
// signed URLs for the rest. The files themselves go from the browser straight to the bucket.

import { parseFilePath } from '@editor/core/paths'
import { Refused, failure, json, readBody } from './common.js'
import { IMMUTABLE_CACHE, presign, type S3Config } from './s3.js'
import { listStore } from './store.js'

export interface UploadEnv {
  S3_ENDPOINT?: string
  S3_BUCKET?: string
  /** `on` (only local): the bucket is the one of dev, nothing in it is deleted. */
  KEEP_FILES?: string
  S3_ACCESS_KEY_ID?: string
  S3_SECRET_ACCESS_KEY?: string
  /** Only if it differs from the first label of S3_ENDPOINT. */
  S3_REGION?: string
}

export interface UploadItem {
  path: string
  mime: string
  bytes: number
}

export type UploadAnswer =
  | { path: string; exists: true }
  /** Something else is stored under this path (another size): it is never signed over, a path holds one content only. */
  | { path: string; exists: true; conflict: true }
  | { path: string; exists: false; url: string; headers: Record<string, string> }

/** One signed PUT takes up to 5 GB at Hetzner; scans and photos stay far below this. */
export const MAX_FILE_BYTES = 1024 ** 3
const MAX_ITEMS = 8
/** A scan over a slow line takes a while. */
const URL_LIFETIME = 3 * 3600
const MIME = /^[a-z]+\/[a-z0-9.+-]+$/

export function parseUploadRequest(data: unknown): UploadItem[] {
  const files = (data as { files?: unknown } | null)?.files
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_ITEMS) {
    throw new Refused(`"files" must list 1 to ${MAX_ITEMS} files.`)
  }
  return files.map((item: Partial<UploadItem> | null) => {
    const { path, mime, bytes } = item ?? {}
    if (typeof path !== 'string' || !parseFilePath(path)) throw new Refused('A file path is not valid.')
    if (typeof mime !== 'string' || !MIME.test(mime)) throw new Refused('A file type is not valid.')
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1 || bytes > MAX_FILE_BYTES) {
      throw new Refused('A file has an invalid or too large size.')
    }
    return { path, mime, bytes }
  })
}

export function s3Config(env: UploadEnv): S3Config | null {
  const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION } = env
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) return null
  return {
    endpoint: S3_ENDPOINT,
    bucket: S3_BUCKET,
    keep: env.KEEP_FILES === 'on',
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    region: S3_REGION || undefined,
  }
}

/**
 * Which files are in the bucket already, and where to put the others (signed URLs). The folder of every picture is listed once, not each of its files asked
 * for: a Worker may make only so many requests. A file that is there with another size than expected is a conflict (a path holds one content only, it
 * contains the hash: something is wrong, and it must not be written over).
 */
export async function planUpload(items: UploadItem[], config: S3Config, fetchFn: typeof fetch = fetch): Promise<UploadAnswer[]> {
  const sizes = new Map<string, number>()
  const folders = [...new Set(items.map((item) => item.path.slice(0, item.path.lastIndexOf('/') + 1)))]
  await Promise.all(folders.map(async (folder) => (await listStore(config, folder, fetchFn)).forEach((file) => sizes.set(file.key, file.bytes))))
  return Promise.all(
    items.map(async (item): Promise<UploadAnswer> => {
      const bytes = sizes.get(item.path)
      if (bytes !== undefined) return Number.isNaN(bytes) || bytes === item.bytes ? { path: item.path, exists: true } : { path: item.path, exists: true, conflict: true }
      // The content type and the cache control are signed: the browser has to send exactly these (it sends what it is given here).
      const headers = { 'content-type': item.mime, 'cache-control': IMMUTABLE_CACHE }
      const url = await presign(config, { method: 'PUT', key: item.path, expires: URL_LIFETIME, headers })
      return { path: item.path, exists: false, url, headers }
    }),
  )
}

/** POST /upload: which of the files are not in the bucket, and where to put them (signed URLs). */
export async function handleUpload(request: Request, route: string, env: UploadEnv, fetchFn: typeof fetch): Promise<Response | null> {
  if (route !== '/upload' || request.method !== 'POST') return null
  const config = s3Config(env)
  if (!config) return json({ error: 'Der Server hat keine Speicher-Einstellungen (S3_* in .secrets).' }, 500)
  try {
    const items = parseUploadRequest(await readBody(request))
    return json({ files: await planUpload(items, config, fetchFn) })
  } catch (error) {
    if (error instanceof Refused) return failure(error)
    console.error('Storage error', (error as Error).message)
    return json({ error: 'Der Speicher ist nicht erreichbar.' }, 502)
  }
}
