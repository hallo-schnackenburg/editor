import { describe, expect, it, vi } from 'vitest'
import type { Agent, AgentRequest, ToolCall } from '../src/agent.js'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { ID, PATH } from './ids.js'

const ERIKA = PATH.erika
const FESTPLATZ = PATH.festplatz

/** An assistant that answers the first round with `first` and has nothing to add after that. */
class Once implements Agent {
  asked: AgentRequest[] = []
  constructor(private first: (round: number) => ToolCall[]) {}
  async respond(request: AgentRequest): Promise<ToolCall[]> {
    this.asked.push(request)
    return this.first(request.trail.length)
  }
}

async function started(agent?: Agent, api = new FakeApi()) {
  const ws = new Workspace(api, agent)
  await ws.start()
  ws.stopLive()
  return ws
}

const dirtyPaths = (ws: Workspace) => ws.dirty.map((e) => e.path)

describe('saves that fail', () => {
  it('takes every one of them back, so that none counts as saved', async () => {
    const api = new FakeApi()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    api.commit = async () => {
      await gate
      throw new Error('offline')
    }
    const ws = await started(undefined, api)
    ws.create('place', 'Alte Fähre')
    void ws.sync({ wait: false })
    ws.create('place', 'Neue Brücke')
    void ws.sync({ wait: false })
    // The first counts as saved at once; the second waits for the save that is on its way and goes out with the next one.
    expect(ws.dirty).toHaveLength(1)
    expect(ws.saving).toBe(true)
    release()
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(ws.dirty).toHaveLength(2)
  })
})

describe('what an answer saves', () => {
  const noteOf = (ws: Workspace, path: string) => ws.entries.find((e) => e.path === path)?.data?.notes
  const patchErika = () => new Once((round) => (round === 0 ? [{ tool: 'patch', entry: ID.erika, field: 'notes', value: 'Die Chronistin.' }] : []))

  it('does not rename or save the entry the person is typing in', async () => {
    const ws = await started(patchErika())
    await ws.select(FESTPLATZ)
    ws.edit(ws.selected!.text.replace(/^  - value: .*$/m, '  - value: Elbdeich Fest'))
    await ws.send('Notiz an Erika')
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(noteOf(ws, ERIKA)).toBe('Die Chronistin.')
    expect(ws.entries.some((e) => e.path === FESTPLATZ)).toBe(true)
    expect(dirtyPaths(ws)).toEqual([FESTPLATZ])
  })

  it('is not stopped by an entry whose YAML is broken', async () => {
    const ws = await started(patchErika())
    await ws.select(FESTPLATZ)
    ws.edit('name: [kaputt')
    await ws.send('Notiz an Erika')
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(ws.error).toBeUndefined()
    expect(dirtyPaths(ws)).toEqual([FESTPLATZ])
  })

  it('says in the chat when saving did not work', async () => {
    const api = new FakeApi()
    api.commit = async () => {
      throw new Error('offline')
    }
    const ws = await started(patchErika(), api)
    await ws.send('Notiz an Erika')
    await vi.waitFor(() => expect(ws.chat.some((m) => m.problem && m.text.startsWith('Gespeichert werden konnte nicht'))).toBe(true))
    expect(dirtyPaths(ws)).toEqual([ERIKA])
  })
})

describe('"Rückgängig" for an answer', () => {
  const noteOf = (ws: Workspace) => ws.entries.find((e) => e.path === ERIKA)?.data?.notes

  it('takes the whole answer back, also after other entries were read in between', async () => {
    const agent = new Once((round) => (round === 0 ? [{ tool: 'patch', entry: ID.erika, field: 'notes', value: 'Die Chronistin.' }] : []))
    const ws = await started(agent)
    const before = noteOf(ws)
    await ws.send('Notiz an Erika')
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(noteOf(ws)).toBe('Die Chronistin.')
    const line = ws.chat.find((m) => m.undo)!
    expect(line.text).toBe('Erledigt.')
    // reading another entry (it was a stub before) is no change
    await ws.select(FESTPLATZ)
    await ws.undo(line)
    expect(ws.chat.at(-1)!.text).toBe('Zurückgenommen.')
    expect(noteOf(ws)).toBe(before)
    expect(ws.dirty).toEqual([])
  })

  it('brings back what the assistant threw away', async () => {
    const agent = new Once((round) => (round === 0 ? [{ tool: 'discard_unsaved' }] : []))
    const ws = await started(agent)
    await ws.select(ERIKA)
    const typed = ws.selected!.text.replace(/^  - value: .*$/m, '  - value: Erika Neu')
    ws.edit(typed)
    await ws.send('Verwirf das')
    expect(ws.entries.find((e) => e.path === ERIKA)!.text).not.toBe(typed)
    await ws.undo(ws.chat.find((m) => m.undo)!)
    expect(ws.entries.find((e) => e.path === ERIKA)!.text).toBe(typed)
  })

  it('refuses when something was changed after the answer', async () => {
    const agent = new Once((round) => (round === 0 ? [{ tool: 'patch', entry: ID.erika, field: 'notes', value: 'Die Chronistin.' }] : []))
    const ws = await started(agent)
    await ws.send('Notiz an Erika')
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '\n# noch etwas\n')
    await ws.undo(ws.chat.find((m) => m.undo)!)
    expect(ws.chat.at(-1)!.text).toContain('weiter geändert')
  })
})

describe('what the assistant is told about a call that did not work', () => {
  it('asks again, and keeps the failure in the conversation', async () => {
    const agent = new Once((round) => (round === 0 ? [{ tool: 'patch', entry: ID.erika, field: 'gibtsnicht', value: 'x' }] : [{ tool: 'say', text: 'Das Feld gibt es nicht.' }]))
    const ws = await started(agent)
    await ws.send('Setz das Feld')
    expect(agent.asked).toHaveLength(2)
    expect(agent.asked[1].trail[0].results[0].text.length).toBeGreaterThan(0)
    await ws.send('Und weiter?')
    const history = agent.asked.at(-1)!.history
    expect(history.some((h) => h.role === 'assistant' && h.text.startsWith('Nicht ausgeführt:'))).toBe(true)
  })
})

describe('a fact about the open picture while no proposal is selected', () => {
  it('is not shown as a problem; the assistant is told to put it into the entry and goes on', async () => {
    const agent = new Once((round) => (round === 0 ? [{ id: 'r', tool: 'refine_correction', note: 'Die Gartenstraße.' }] : [{ tool: 'patch', entry: ID.erika, field: 'notes', value: 'Gartenstraße.' }]))
    const ws = await started(agent)
    await ws.send('Das ist die Gartenstraße')
    expect(agent.asked).toHaveLength(2)
    expect(agent.asked[1].trail[0].results[0].text).toContain('put it into that entry yourself')
    expect(ws.chat.some((m) => m.text.includes('Hübschen'))).toBe(false)
    expect(ws.entries.find((e) => e.path === ERIKA)?.data?.notes).toBe('Gartenstraße.')
  })
})

describe('an entry named by its title', () => {
  it('is found when the assistant writes the title as an id would be', async () => {
    const agent = new Once((round) => (round === 0 ? [{ tool: 'patch', entry: 'Erika Mustermann', field: 'notes', value: 'y' }] : []))
    const ws = await started(agent)
    await ws.send('Notiz')
    expect(ws.chat.filter((m) => m.problem).map((m) => m.text)).toEqual([])
    expect(ws.entries.find((e) => e.path === ERIKA)?.data?.notes).toBe('y')
  })
})

describe('the diff of a reference', () => {
  it('tells the name of the entry, not its id', async () => {
    const { fieldChanges } = await import('../src/diff.js')
    const before = 'id: 01m8yr78b83bqy7jxhfs8fgfaa\ntype: place\nname:\n  - value: Marktplatz\n'
    const after = before + 'parent: 01m8yr78b83bqy7jxhfs8fgfbb\n'
    expect(JSON.stringify(fieldChanges(before, after))).toContain('01m8yr78b83bqy7jxhfs8fgfbb')
    const named = JSON.stringify(fieldChanges(before, after, (id) => (id === '01m8yr78b83bqy7jxhfs8fgfbb' ? 'Schnackenburg' : undefined)))
    expect(named).toContain('Schnackenburg')
    expect(named).not.toContain('01m8yr78b83bqy7jxhfs8fgfbb')
  })
})
