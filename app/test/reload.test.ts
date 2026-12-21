import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The little script in index.html, run with stand-ins for what it uses of the page.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const code = /<script>([\s\S]*?)<\/script>/.exec(html)![1]
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

function page(now = 100_000) {
  const listeners = new Map<string, (event: unknown) => void>()
  const stored = new Map<string, string>()
  const app = { innerHTML: '' }
  const state = { reloads: 0, now, prevented: 0 }
  const run = new Function('addEventListener', 'sessionStorage', 'location', 'setTimeout', 'Date', 'document', code)
  run(
    (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
    { reload: () => state.reloads++ },
    (fn: () => void) => fn(),
    { now: () => state.now },
    { readyState: 'complete', getElementById: (id: string) => (id === 'app' ? app : null) },
  )
  const fire = (type: string, event: object) => listeners.get(type)!({ preventDefault: () => state.prevented++, ...event })
  return { state, fire, shown: () => text(app.innerHTML) }
}

describe('the page before the app is there', () => {
  it('says "Einen Moment ..." from the start, as the app does while it starts', () => {
    expect(text(/<div id="app">([\s\S]*?)<\/div>/.exec(html)![1])).toBe('Einen Moment ...')
  })
})

describe('a file of the page that does not come', () => {
  it('loads the page again when a script or style sheet fails, not for a picture, and says why', () => {
    const { state, fire, shown } = page()
    fire('error', { target: { tagName: 'IMG' } })
    fire('error', { target: { tagName: 'LINK', rel: 'icon' } })
    expect(state.reloads).toBe(0)
    expect(shown()).toBe('')
    fire('error', { target: { tagName: 'SCRIPT' } })
    expect(state.reloads).toBe(1)
    expect(shown()).toBe('Neue Version wird geladen ...')
  })

  it('does so once in 30 seconds, so that a file that is really missing does not load the page again and again: then it says so and offers to try again', () => {
    const { state, fire, shown } = page()
    fire('error', { target: { tagName: 'SCRIPT' } })
    state.now += 10_000
    fire('error', { target: { tagName: 'LINK' } })
    expect(state.reloads).toBe(1)
    expect(shown()).toBe('Die Seite ließ sich nicht laden. Neu laden')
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
