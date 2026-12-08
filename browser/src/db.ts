import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import type { Run } from './query.js'

/** The database, loaded whole once (the browser caches the file) and opened in memory. */
export async function open(url = '/entries.sqlite'): Promise<Run> {
  const [sqlite3, response] = await Promise.all([sqlite3InitModule(), fetch(url)])
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  const db = new sqlite3.oo1.DB()
  const pointer = sqlite3.wasm.allocFromTypedArray(bytes)
  const rc = sqlite3.capi.sqlite3_deserialize(db.pointer!, 'main', pointer, bytes.length, bytes.length, sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE)
  db.checkRc(rc)
  return (sql, params = {}) => {
    const named = Object.fromEntries(Object.entries(params).map(([key, value]) => [`:${key}`, value]))
    return db.exec({ sql, bind: named, rowMode: 'object', returnValue: 'resultRows' }) as Record<string, any>[]
  }
}

/** Where the files of the archive are served from (the path of a file in the store is appended). */
export const filesBase = (import.meta.env.VITE_FILES_BASE as string | undefined) ?? '/files/'
