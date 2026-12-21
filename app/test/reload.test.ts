import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The little script in index.html, run with stand-ins for what it uses of the page.
const code = /<script>([\s\S]*?)<\/script>/.exec(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))![1]

function page(now = 100_000) {
  const listeners = new Map<string, (event: unknown) => void>()
  const stored = new Map<string, string>()
  const state = { reloads: 0, now, prevented: 0 }
  const run = new Function('addEventListener', 'sessionStorage', 'location', 'setTimeout', 'Date', code)
  run(
    (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
    { reload: () => state.reloads++ },
    (fn: () => void) => fn(),
    { now: () => state.now },
  )
  const fire = (type: string, event: object) => listeners.get(type)!({ preventDefault: () => state.prevented++, ...event })
  return { state, fire }
}

describe('a file of the page that does not come', () => {
  it('loads the page again when a script or style sheet fails, not for a picture', () => {
    const { state, fire } = page()
    fire('error', { target: { tagName: 'IMG' } })
    expect(state.reloads).toBe(0)
    fire('error', { target: { tagName: 'SCRIPT' } })
    expect(state.reloads).toBe(1)
  })

  it('does so once in 30 seconds, so that a file that is really missing does not load the page again and again', () => {
    const { state, fire } = page()
    fire('error', { target: { tagName: 'SCRIPT' } })
    state.now += 10_000
    fire('error', { target: { tagName: 'LINK' } })
    expect(state.reloads).toBe(1)
    state.now += 30_000
    fire('error', { target: { tagName: 'SCRIPT' } })
    expect(state.reloads).toBe(2)
  })

  it('loads the page again when a part loaded later is missing (an open page of the version before), instead of failing', () => {
    const { state, fire } = page()
    fire('vite:preloadError', {})
    expect(state.reloads).toBe(1)
    expect(state.prevented).toBe(1)
  })
})
