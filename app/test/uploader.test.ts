import { afterEach, describe, expect, it, vi } from 'vitest'
import { RETRY_DELAYS, S3Store } from '../src/uploader.js'

class Request {
  static results: (number | 'error')[] = []
  static sent = 0
  status = 0
  upload = { onprogress: null as unknown }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  open() {}
  setRequestHeader() {}
  send() {
    Request.sent++
    const result = Request.results.shift() ?? 200
    queueMicrotask(() => {
      if (result === 'error') this.onerror?.()
      else {
        this.status = result
        this.onload?.()
      }
    })
  }
}

const entry = { path: 'a.jpg', mime: 'image/jpeg' } as never
const file = new File(['x'], 'a.jpg')

function store() {
  vi.stubGlobal('XMLHttpRequest', Request)
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ files: [{ path: 'a.jpg', exists: false, url: 'https://s/a' }] }) }))
  RETRY_DELAYS.splice(0, RETRY_DELAYS.length, 0, 0)
  Request.sent = 0
  return new S3Store('https://w')
}

afterEach(() => vi.unstubAllGlobals())

describe('S3Store', () => {
  it('tries again after a network error', async () => {
    Request.results = ['error', 503]
    expect(await store().upload(file, entry, () => {})).toEqual({ status: 'uploaded' })
    expect(Request.sent).toBe(3)
  })

  it('gives up after the third try', async () => {
    Request.results = ['error', 'error', 'error']
    await expect(store().upload(file, entry, () => {})).rejects.toThrow(/nicht erreichbar/)
    expect(Request.sent).toBe(3)
  })

  it('does not try again after a refusal', async () => {
    Request.results = [403]
    await expect(store().upload(file, entry, () => {})).rejects.toThrow(/abgelehnt \(403\)/)
    expect(Request.sent).toBe(1)
  })
})
