import { describe, expect, it } from 'vitest'
import type { AssistAnswer, AssistRequest } from '../src/agent.js'
import { Assistant } from '../src/assistant.svelte.js'
import { Log } from '../src/log.svelte.js'
import { makeEntry, withText, type Entry } from '../src/logic.js'

describe('the log', () => {
  it('keeps the entries with their level, newest last, and clears them', () => {
    const log = new Log()
    log.info('Auto', 'a')
    log.warn('Auto', 'b')
    log.critical('Editor', 'c')
    expect(log.entries.map((e) => [e.level, e.text])).toEqual([['info', 'a'], ['warn', 'b'], ['critical', 'c']])
    log.clear()
    expect(log.entries).toEqual([])
  })

  it('is kept in the browser, so that it is there after the page was loaded again', () => {
    const data = new Map<string, string>()
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
    const first = new Log()
    first.persist('k', store)
    first.info('Speichern', 'a')
    first.warn('Laden', 'b')
    const again = new Log()
    again.persist('k', store)
    again.info('Start', 'c')
    expect(again.entries.map((e) => e.text)).toEqual(['a', 'b', 'c'])
    expect(new Set(again.entries.map((e) => e.id)).size).toBe(3)
    again.clear()
    const third = new Log()
    third.persist('k', store)
    expect(third.entries).toEqual([])
  })

  it('keeps no more than 500 entries', () => {
    const log = new Log()
    for (let i = 0; i < 520; i++) log.info('x', String(i))
    expect(log.entries).toHaveLength(500)
    expect(log.entries.at(-1)?.text).toBe('519')
  })
})

const org = makeEntry('entities/organizations/feuerwehr.yaml', 'id: feuerwehr\ntype: organization\nname:\n  - value: Freiwillige Feuerwehr Schnackenburg\n', 'sha')

function stand(answer: (r: AssistRequest) => Promise<AssistAnswer> | AssistAnswer) {
  const state = { entries: [org] as Entry[], calls: 0 }
  const journal = new Log()
  const ws = {
    journal,
    get entries() { return state.entries },
    get selected() { return state.entries[0] },
    editable: true,
    isNew: () => false,
    edit: (text: string) => { state.entries = [withText(state.entries[0], text)] },
    setTextOf: (path: string, text: string) => { state.entries = state.entries.map((e) => (e.path === path ? withText(e, text) : e)) },
    make: () => 'x',
  }
  const assistant = new Assistant(ws as never, { respond: async () => [], assist: async (r) => { state.calls++; return answer(r) } }, 0, 0)
  return { ws, assistant, journal, state }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 40))

describe('the helper and the log', () => {
  it('says that it is switched on, what it asks and what it enters', async () => {
    const { ws, assistant, journal } = stand((r) => (r.stage === 'fields' ? { fields: { description: 'Text' }, notes: [] } : { fields: {} }))
    assistant.nudge(ws.selected.path)
    await settle()
    const texts = journal.entries.map((e) => e.text).join('\n')
    expect(texts).toContain('Freiwillige Feuerwehr Schnackenburg')
    expect(texts).toContain('Text')
    expect(journal.entries.every((e) => e.source === 'Auto')).toBe(true)
  })

  it('tells a failed request as a warning or critical entry, and asks again at the next change', async () => {
    let fail = true
    const { ws, assistant, journal, state } = stand(() => {
      if (fail) throw new Error('Kaputt')
      return { fields: {} }
    })
    assistant.nudge(ws.selected.path)
    await settle()
    expect(journal.entries.some((e) => e.level !== 'info' && e.text.includes('Kaputt'))).toBe(true)
    const before = state.calls
    fail = false
    assistant.nudge(ws.selected.path)
    await settle()
    expect(state.calls).toBeGreaterThan(before)
  })

  it('asks once more when the service is busy (429)', async () => {
    let n = 0
    const { ws, assistant, journal } = stand(() => {
      if (n++ === 0) throw Object.assign(new Error('busy'), { status: 429 })
      return { fields: {}, notes: ['Karte: Hinweis.'] }
    })
    assistant.nudge(ws.selected.path)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(journal.entries.some((e) => e.level === 'warn' && e.text.includes('ausgelastet'))).toBe(true)
    expect(journal.entries.some((e) => e.text === 'Karte: Hinweis.')).toBe(true)
  })
})

describe('the check of the Worker', () => {
  it('warns when the Worker is older than needed or cannot tell', async () => {
    const { Workspace } = await import('../src/workspace.svelte.js')
    const { MODEL_ID } = await import('@editor/core')
    const make = (version: number | undefined, model: string | null = MODEL_ID) => new Workspace({} as never, { respond: async () => [], assistInfo: async () => (version === undefined ? undefined : { version, ...(model === null ? {} : { model }) }) } as never)
    const old = make(1)
    await old.checkWorker()
    expect(old.journal.entries.some((e) => e.level === 'critical' && e.source === 'Worker')).toBe(true)
    const none = make(undefined)
    await none.checkWorker()
    expect(none.journal.entries).toHaveLength(1)
    const ok = make(99)
    await ok.checkWorker()
    expect(ok.journal.entries).toEqual([])
    // A Worker that was built from another contents.yaml (or knows no model at all).
    for (const model of ['00000000', null]) {
      const other = make(99, model)
      await other.checkWorker()
      expect(other.journal.entries.some((e) => e.level === 'critical' && e.source === 'Worker')).toBe(true)
    }
  })
})

describe('the helper and a loop in "In"', () => {
  it('does not put a place into one that lies in it', async () => {
    const brandenburg = makeEntry('entities/places/brandenburg.yaml', 'id: brandenburg\ntype: place\nname:\n  - value: Brandenburg\nkind: locality\nsubtype: state\n', 'sha')
    const prignitz = makeEntry('entities/places/prignitz.yaml', 'id: prignitz\ntype: place\nname:\n  - value: Landkreis Prignitz\nkind: locality\nsubtype: county\nparent:\n  - value: brandenburg\n', 'sha')
    const state = { entries: [brandenburg, prignitz] as Entry[] }
    const journal = new Log()
    const ws = {
      journal,
      get entries() { return state.entries },
      get selected() { return state.entries[0] },
      editable: true,
      isNew: () => false,
      edit: (text: string) => { state.entries = [withText(state.entries[0], text), state.entries[1]] },
      setTextOf: (path: string, text: string) => { state.entries = state.entries.map((e) => (e.path === path ? withText(e, text) : e)) },
      make: () => 'x',
    }
    const assistant = new Assistant(ws as never, { respond: async () => [], assist: async (r: AssistRequest) => (r.stage === 'kind' ? { fields: { parent: 'prignitz' } } : { fields: {} }) } as never, 0, 0)
    assistant.nudge(ws.selected.path)
    await settle()
    expect(state.entries[0].data?.parent ?? '').toBe('')
    expect(journal.entries.some((e) => e.level === 'warn' && e.text.includes('in sich selbst'))).toBe(true)
  })
})

describe('the rank from the name', () => {
  it('makes "Amt …" a locality of the rank, and an old "Amt" the new rank', async () => {
    const amt = makeEntry('entities/places/amt.yaml', 'id: amt\ntype: place\nname:\n  - value: Amt Lenzen-Elbtalaue\nkind: locality\nsubtype: office\n', 'sha')
    const { ws, assistant } = stand(() => ({ fields: {} }))
    ws.edit(amt.text)
    assistant.nudge(ws.selected.path)
    await settle()
    expect(ws.selected.data?.subtype).toBe('joint_municipality')
    const fresh = makeEntry('entities/places/amt2.yaml', 'id: amt2\ntype: place\nname:\n  - value: Landkreis Prignitz\n', 'sha')
    const other = stand(() => ({ fields: {} }))
    other.ws.edit(fresh.text)
    other.assistant.nudge(other.ws.selected.path)
    await settle()
    expect(other.ws.selected.data).toMatchObject({ kind: 'locality', subtype: 'county' })
  })
})

it('numbers the entries anew when the saved copy is joined with what was written before, so that no number is used twice', () => {
  const store = new Map<string, string>([['k', JSON.stringify([{ id: 1, at: 1, level: 'info', source: 'A', text: 'alt' }, { id: 2, at: 2, level: 'info', source: 'A', text: 'alt 2' }])]])
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  const log = new Log()
  log.info('B', 'neu')
  log.persist('k', storage)
  log.info('B', 'noch neuer')
  expect(log.entries.map((e) => e.text)).toEqual(['alt', 'alt 2', 'neu', 'noch neuer'])
  expect(new Set(log.entries.map((e) => e.id)).size).toBe(4)
})
