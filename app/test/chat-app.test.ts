import { nameOf } from '@editor/core'
import { describe, expect, it, vi } from 'vitest'
import { FakeAgent, type Agent, type AgentRequest, type ToolCall } from '../src/agent.js'
import { FakeApi } from '../src/fake.js'
import { idOf, makeEntry, titleOf } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'
import { ID, PATH } from './ids.js'

const ERIKA = PATH.erika
const FESTPLATZ = PATH.festplatz

/** An assistant that answers each round with what `answer` makes of the request. */
class Rounds implements Agent {
  asked: AgentRequest[] = []
  constructor(private answer: (request: AgentRequest, round: number) => ToolCall[]) {}
  async respond(request: AgentRequest): Promise<ToolCall[]> {
    this.asked.push(request)
    return this.answer(request, this.asked.length - 1)
  }
}

async function started(agent: Agent, api = new FakeApi()) {
  const ws = new Workspace(api, agent)
  await ws.start()
  ws.stopLive()
  return ws
}
const confirms = (ws: Workspace) => ws.chat.filter((m) => m.role === 'confirm')
const notes = (ws: Workspace) => ws.chat.filter((m) => m.role === 'status').map((m) => m.text)

describe('looking things up', () => {
  it('answers a search and asks again with the answer, until the assistant says something', async () => {
    const agent = new Rounds((_request, round) => (round === 0 ? [{ id: 'a', tool: 'search', query: 'Erika' }] : [{ tool: 'say', text: 'Gefunden.' }]))
    const ws = await started(agent)
    await ws.send('Wer ist Erika?')
    expect(agent.asked).toHaveLength(2)
    expect(agent.asked[0].trail).toEqual([])
    const [step] = agent.asked[1].trail
    expect(step.calls).toEqual([{ id: 'a', tool: 'search', input: { query: 'Erika' } }])
    expect(step.results[0].id).toBe('a')
    expect(step.results[0].text).toContain(ID.erika)
    expect(step.results[0].text).toContain(ERIKA)
    expect(ws.chat.at(-1)).toMatchObject({ role: 'assistant', text: 'Gefunden.' })
    expect(ws.thinking).toBe(false)
  })

  it('says so when nothing is found, and gives ids to calls that have none', async () => {
    const agent = new Rounds((_r, round) => (round === 0 ? [{ tool: 'search', query: 'gibtesnicht' }] : [{ tool: 'say', text: 'Nichts.' }]))
    const ws = await started(agent)
    await ws.send('Suche')
    expect(agent.asked[1].trail[0].results[0]).toEqual({ id: 'call_0_0', text: 'Nichts gefunden.' })
  })

  it('reads an entry by id or path, and says when it is not clear or not there', async () => {
    const agent = new Rounds((_r, round) =>
      round === 0 ? [{ id: '1', tool: 'read_entry', entry: ID.erika }, { id: '2', tool: 'read_entry', entry: FESTPLATZ }, { id: '3', tool: 'read_entry', entry: 'nope' }] : [{ tool: 'say', text: 'ok' }],
    )
    const ws = await started(agent)
    await ws.send('Lies')
    const results = agent.asked[1].trail[0].results
    expect(results[0].text).toContain('Mustermann')
    expect(results[1].text).toContain('Festplatz')
    expect(results[2].text).toBe('Einen Eintrag „nope“ gibt es nicht.')
  })

  it('opens an entry and shows its form', async () => {
    const agent = new Rounds((_r, round) => (round === 0 ? [{ tool: 'open_entry', entry: ID.erika }] : [{ tool: 'say', text: 'Offen.' }]))
    const ws = await started(agent)
    await ws.send('Öffne Erika')
    expect(ws.selectedPath).toBe(ERIKA)
    expect(ws.openForm).toBeUndefined()
    expect(ws.selectedPath).toBe(ERIKA)
    expect(agent.asked[1].entry?.path).toBe(ERIKA) // the next round sees the open entry
    expect(agent.asked[1].trail[0].results[0].text).toContain('Mustermann')
  })

  it('reads a submission of somebody else without changing the screen', async () => {
    const agent = new Rounds((_r, round) => (round === 0 ? [{ tool: 'read_submission', number: 1 }, { tool: 'read_submission', number: 99 }] : [{ tool: 'say', text: 'ok' }]))
    const ws = await started(agent)
    await ws.send('Was macht #1?')
    const [one, missing] = agent.asked[1].trail[0].results
    expect(one.text).toContain('„Feuerwehr Texte“ von bernd')
    expect(one.text).toContain('Einträge')
    expect(missing.text).toBe('Die Fassung #99 gibt es nicht.')
    expect(ws.review.selected).toBeUndefined()
  })

  it('looks at a submission read only, and comes back', async () => {
    const agent = new Rounds((_r, round) => {
      if (round === 0) return [{ tool: 'open_submission', number: 1 }]
      if (round === 1) return [{ tool: 'show_own_work' }]
      return [{ tool: 'say', text: 'Zurück.' }]
    })
    const ws = await started(agent)
    await ws.send('Zeig mir #1 und dann wieder meins')
    expect(agent.asked[1].app.viewing).toBe('Feuerwehr Texte')
    expect(agent.asked[2].app.viewing).toBeNull()
    expect(ws.branch).toBeUndefined()
  })

  it('stops after a few rounds', async () => {
    const agent = new Rounds(() => [{ tool: 'search', query: 'a' }])
    const ws = await started(agent)
    await ws.send('Endlos')
    expect(agent.asked).toHaveLength(8)
    expect(notes(ws).at(-1)).toMatch(/zu viel Hin und Her/)
    expect(ws.thinking).toBe(false)
  })

  it('tells the assistant about the app', async () => {
    const agent = new Rounds(() => [{ tool: 'say', text: 'Hi' }])
    const ws = await started(agent)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    await ws.send('Hallo')
    const { app } = agent.asked[0]
    expect(app.unsaved).toEqual([ERIKA])
    expect(app.viewing).toBeNull()
    expect(app.submissions.map((s) => s.number)).toContain(1)
  })
})

describe('what asks first', () => {
  it('saves at once and tells it', async () => {
    const agent = new Rounds(() => [{ tool: 'save' }])
    const ws = await started(agent)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    await ws.send('Speichere')
    expect(confirms(ws)).toHaveLength(0)
    expect(ws.dirty).toHaveLength(0)
    expect(notes(ws).at(-1)).toBe('Erledigt.')
    expect(ws.log.map((l) => l.text)).toEqual(['Eine Änderung gespeichert.'])
    expect(ws.changes.length).toBeGreaterThan(0)
  })

  it('deletes at once, and one click on "Rückgängig" brings the entry back', async () => {
    const agent = new Rounds(() => [{ tool: 'delete_entry', entry: ID.erika }])
    const ws = await started(agent)
    await ws.send('Lösche Erika')
    expect(confirms(ws)).toHaveLength(0)
    expect(ws.entries.some((e) => e.path === ERIKA)).toBe(false)
    expect(ws.changes.some((c) => c.kind === 'removed')).toBe(true)
    const line = ws.chat.find((m) => m.undo)!
    expect(line.text).toBe('Erledigt.')
    expect(ws.log[0].text).toContain('Gelöscht: ')
    await ws.undo(line)
    expect(line.undo!.state).toBe('done')
    expect(ws.entries.some((e) => e.path === ERIKA)).toBe(true)
    expect(ws.changes).toHaveLength(0)
    expect(notes(ws).at(-1)).toBe('Zurückgenommen.')
    // a second click does nothing
    await ws.undo(line)
    expect(notes(ws).filter((t) => t === 'Zurückgenommen.')).toHaveLength(1)
  })

  it('renames at once and takes it back: only the name changes, the id and the file stay', async () => {
    const agent = new Rounds(() => [{ tool: 'rename_entry', entry: ID.erika, name: 'Erika Beispiel' }])
    const ws = await started(agent)
    await ws.send('Benenne Erika um')
    expect(confirms(ws)).toHaveLength(0)
    expect(ws.entries.find((e) => e.path === ERIKA)?.data).toMatchObject({ id: ID.erika, name: [{ value: 'Erika Beispiel' }] })
    const line = ws.chat.find((m) => m.undo)!
    expect(line.text).toBe('Erledigt.')
    expect(ws.log[0].text).toMatch(/^Umbenannt: .* → Erika Beispiel$/)
    await ws.undo(line)
    expect(nameOf(ws.entries.find((e) => e.path === ERIKA)?.data)).toBe('Erika Mustermann')
  })

  it('keeps a fact about an entry in its KI-Kontext at once, once, and takes it back', async () => {
    const agent = new Rounds(() => [{ tool: 'add_context', entry: ID.erika, fact: 'Erika wohnt am Elbdeich.' }])
    const ws = await started(agent)
    await ws.send('Erika wohnt am Elbdeich')
    expect(ws.entries.find((e) => e.path === ERIKA)?.data?.ai_context).toBe('Erika wohnt am Elbdeich.')
    const line = ws.chat.find((m) => m.undo)!
    expect(line.text).toBe('Erledigt.')
    await ws.send('Erika wohnt am Elbdeich')
    expect(ws.entries.find((e) => e.path === ERIKA)?.data?.ai_context).toBe('Erika wohnt am Elbdeich.')
    await ws.undo(line)
    expect(ws.entries.find((e) => e.path === ERIKA)?.data?.ai_context).toBeUndefined()
  })

  it('renames several entries of one answer together, in one commit, with one line', async () => {
    const agent = new Rounds(() => [
      { id: 'a', tool: 'rename_entry', entry: ID.erika, name: 'Erika Beispiel' },
      { id: 'b', tool: 'rename_entry', entry: ID.festplatz, name: 'Elbdeich Festwiese' },
    ])
    const api = new FakeApi()
    let commits = 0
    const commit = api.commit.bind(api)
    api.commit = (...args) => (commits++, commit(...args))
    const ws = await started(agent, api)
    await ws.send('Benenne beide um')
    expect(confirms(ws)).toHaveLength(0)
    expect(nameOf(ws.entries.find((e) => e.path === ERIKA)?.data)).toBe('Erika Beispiel')
    expect(nameOf(ws.entries.find((e) => e.path === FESTPLATZ)?.data)).toBe('Elbdeich Festwiese')
    const lines = ws.chat.filter((m) => m.undo)
    expect(lines).toHaveLength(1)
    expect(lines[0].text).toBe('Erledigt.')
    expect(ws.log[0].text).toContain('→ Erika Beispiel')
    expect(ws.log[0].text).toContain('→ Elbdeich Festwiese')
    expect(ws.dirty).toEqual([])
    expect(commits).toBe(1)
    await ws.undo(lines[0])
    expect(nameOf(ws.entries.find((e) => e.path === ERIKA)?.data)).toBe('Erika Mustermann')
    expect(nameOf(ws.entries.find((e) => e.path === FESTPLATZ)?.data)).toBe('Festplatz am Elbdeich')
  })

  it('offers "Rückgängig" also for a new name that only differs in the case', async () => {
    const agent = new Rounds(() => [{ tool: 'rename_entry', entry: ID.erika, name: 'ERIKA MUSTERMANN' }])
    const ws = await started(agent)
    await ws.send('Schreib Erika groß')
    const line = ws.chat.find((m) => m.undo)
    expect(line).toBeDefined()
    await ws.undo(line!)
    expect(nameOf(ws.entries.find((e) => e.path === ERIKA)?.data)).toBe('Erika Mustermann')
  })

  it('takes a renaming back to the name it had, and does not delete an entry that is new in the draft', async () => {
    let calls: any[] = [{ tool: 'create_entry', type: 'place', name: 'Teststraße', fields: { kind: 'street' } }]
    const ws = await started(new Rounds(() => calls))
    await ws.send('Leg die Straße an')
    const id = ws.entries.find((e) => nameOf(e.data) === 'Teststraße')!.path
    calls = [{ tool: 'rename_entry', entry: id, name: 'Teststrasse' }]
    await ws.send('Benenne um')
    expect(nameOf(ws.entries.find((e) => e.path === id)?.data)).toBe('Teststrasse')
    await ws.undo(ws.chat.filter((m) => m.undo).at(-1)!)
    expect(nameOf(ws.entries.find((e) => e.path === id)?.data)).toBe('Teststraße')
    expect(ws.dirty).toEqual([])
  })

  it('does not take a change back when something was changed after it', async () => {
    const ws = await started(new Rounds(() => [{ tool: 'rename_entry', entry: ID.erika, name: 'Erika Beispiel' }]))
    await ws.send('Benenne Erika um')
    const line = ws.chat.find((m) => m.undo)!
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace('Erika Beispiel', 'Erika B.'))
    await ws.undo(line)
    expect(notes(ws).at(-1)).toBe('Seitdem wurde weiter geändert; ich nehme nichts zurück.')
    expect(nameOf(ws.entries.find((e) => e.path === ERIKA)?.data)).toBe('Erika B.')
  })

  it('asks a clarification with options, and sends the chosen one as the answer', async () => {
    const asked: string[] = []
    const agent = new Rounds((request) => {
      asked.push(request.message)
      return asked.length === 1 ? [{ tool: 'clarify', question: 'Welche Erika?', options: ['Erika Mustermann', 'Erika Beispiel'] }] : [{ tool: 'say', text: 'Gut.' }]
    })
    const ws = await started(agent)
    await ws.send('Öffne Erika')
    const question = ws.chat.find((m) => m.choices)!
    expect(question.text).toBe('Welche Erika?')
    expect(question.choices!.options).toEqual(['Erika Mustermann', 'Erika Beispiel'])
    question.choices!.chosen = 'Erika Beispiel'
    await ws.send('Erika Beispiel')
    expect(asked).toEqual(['Öffne Erika', 'Erika Beispiel'])
  })

  it('does not rename to an id or a path', async () => {
    const ws = await started(new Rounds((_r, round) => (round === 0 ? [{ tool: 'rename_entry', entry: ID.erika, name: 'people/erika-beispiel' }] : [{ tool: 'say', text: 'ok' }])))
    await ws.send('Benenne Erika um')
    expect(confirms(ws)).toHaveLength(0)
    expect(notes(ws)).toEqual(['Das ist eine ID oder ein Pfad, kein Name; ich benenne nicht um.'])
  })

  it('shows no words of the assistant beside a question with a button', async () => {
    const ws = await started(new Rounds(() => [{ tool: 'say', text: 'Das bestätigst du mit dem Button.' }, { tool: 'accept_submission', number: 1 }]))
    await ws.send('Nimm #1 an')
    expect(confirms(ws)).toHaveLength(1)
    expect(ws.chat.some((m) => m.role === 'assistant')).toBe(false)
  })

  it('submits the draft', async () => {
    const ws = await started(new Rounds(() => [{ tool: 'submit_draft' }]))
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    await ws.send('Reich es ein')
    const [question] = confirms(ws)
    expect(question.pending!.label).toBe('Vorschlagen')
    await ws.confirm(question)
    expect(ws.submissions.some((s) => s.state === 'submitted' && s.author === ws.user!.login)).toBe(true)
  })

  it('says there is nothing to submit or save', async () => {
    const ws = await started(new Rounds((_r, round) => (round === 0 ? [{ id: 'x', tool: 'save' }, { id: 'y', tool: 'submit_draft' }] : [{ tool: 'say', text: 'ok' }])))
    await ws.send('Alles')
    expect(confirms(ws)).toHaveLength(0)
    expect(notes(ws)).toEqual(['Es gibt nichts zu speichern.', 'Es gibt keine Fassung im Entwurf, die sich vorschlagen ließe.'])
  })

  it('accepts a submission of somebody else after the yes', async () => {
    const ws = await started(new Rounds(() => [{ tool: 'accept_submission', number: 1 }]))
    await ws.send('Nimm #1 an')
    const [question] = confirms(ws)
    expect(question.text).toContain('Feuerwehr Texte')
    expect(ws.submissions.find((s) => s.number === 1)!.state).toBe('submitted')
    await ws.confirm(question)
    expect(ws.submissions.find((s) => s.number === 1)!.state).toBe('merged')
    expect(notes(ws).at(-1)).toBe('Fassung #1 angenommen.')
  })

  it('closes and comments only after the yes', async () => {
    const ws = await started(new Rounds((_r, round) => (round === 0 ? [{ tool: 'comment_submission', number: 1, text: 'Danke!' }, { tool: 'close_submission', number: 1 }] : [])))
    await ws.send('Kommentiere und schließ')
    const [comment, close] = confirms(ws)
    expect(comment.text).toContain('Danke!')
    await ws.confirm(comment)
    expect((await ws.review.peek(1)).comments.some((c) => c.body === 'Danke!')).toBe(true)
    await ws.confirm(close)
    expect(ws.submissions.find((s) => s.number === 1)!.state).toBe('closed')
  })

  it('works in the submission of somebody else, and may review it', async () => {
    const ws = await started(new Rounds((_r, round) => (round === 0 ? [{ tool: 'open_submission', number: 1 }] : round === 1 ? [{ tool: 'accept_submission', number: 1 }] : [])))
    await ws.send('Schau #1 an')
    expect(ws.branch).toBe('submission/bernd/feuerwehr-texte')
    expect(ws.editable).toBe(true)
    expect(confirms(ws).map((m) => m.pending!.label)).toEqual(['Annehmen'])
  })

  it('does not switch while there is something unsaved: the person is asked first', async () => {
    const ws = await started(new Rounds((_r, round) => (round === 0 ? [{ tool: 'open_submission', number: 1 }] : [])))
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# open\n')
    await ws.send('Schau #1 an')
    expect(ws.branch).toBeUndefined()
    expect(ws.switching).toEqual({ branch: 'submission/bernd/feuerwehr-texte' })
  })
})

describe('the stand-in', () => {
  it('opens an entry by its name, and asks when several fit', async () => {
    const ws = await started(new FakeAgent(0))
    await ws.send('öffne Erika')
    expect(ws.selectedPath).toBe(ERIKA)
    await ws.send('öffne xyz')
    expect(notes(ws).length + ws.chat.filter((m) => m.role === 'assistant').length).toBeGreaterThan(0)
    await ws.send('speichern')
    expect(ws.chat.at(-1)?.role).toBe('status') // nothing to save
  })
})

describe('relations', () => {
  const add = (input: Partial<Extract<ToolCall, { tool: 'add_relation' }>>): ToolCall[] => [{ tool: 'add_relation', kind: 'member', ...input }]

  it('adds one to the open entry, to the ones it has, and says so in the log', async () => {
    const ws = await started(new Rounds(() => add({ with: ID.feuerwehr, period: '2005/2012' })))
    await ws.select(ERIKA)
    await ws.send('Erika war 2005 bis 2012 Mitglied bei der Feuerwehr')
    expect(ws.selected!.data?.relations).toEqual([{ kind: 'member', with: ID.feuerwehr, period: '2005/2012' }])
    expect(notes(ws).at(-1)).toBe('Erledigt.')
    expect(ws.log.at(-1)!.text).toBe('Relation „Mitglied“ (Freiwillige Feuerwehr Schnackenburg, 2005–2012) bei „Erika Mustermann“ hinzugefügt.')
    await vi.waitFor(() => expect(ws.dirty).toEqual([]))
  })

  it('adds a free one, and a second one beside the first', async () => {
    let round = 0
    const ws = await started(new Rounds(() => (round++ === 0 ? add({ entry: ID.erika, kind: 'other', name: 'Küster', with: ID.feuerwehr, period: '/1989' }) : add({ entry: ID.erika, kind: 'function', name: 'Vorsitzende', with: ID.feuerwehr, period: '1990/' }))))
    await ws.send('Erst Küster')
    await ws.send('Dann Vorsitzende')
    const entry = ws.entries.find((e) => e.path === ERIKA)!
    expect(entry.data?.relations).toEqual([{ kind: 'other', name: 'Küster', with: ID.feuerwehr, period: '/1989' }, { kind: 'function', name: 'chair', with: ID.feuerwehr, period: '1990/' }])
  })

  it('refuses what the kind does not allow, a counterpart that does not exist, a period that is none, a relation twice and one with itself', async () => {
    const answers: ToolCall[][] = [
      add({ kind: 'reference', name: 'shows', with: ID.festplatz }),
      add({ with: undefined }),
      add({ kind: 'relationship', name: 'child', with: ID.feuerwehr }),
      add({ kind: 'function', with: ID.feuerwehr }),
      add({ with: 'gibts-nicht' }),
      add({ with: ID.feuerwehr, period: 'seit gestern' }),
      add({ with: ID.feuerwehr, period: '2005/..' }),
      add({ with: ID.feuerwehr, period: '2005/..' }),
      add({ kind: 'relationship', name: 'spouse', with: ID.erika }),
    ]
    let round = 0
    const ws = await started(new Rounds((request) => (request.trail.length > 0 ? [] : answers[round++])))
    await ws.select(ERIKA)
    for (const message of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) await ws.send(message)
    expect(notes(ws).filter((t) => t !== 'Erledigt.')).toEqual([
      '„Bezug“ gibt es bei Person nicht (nur bei Ort, Ding).',
      '„Mitglied“ braucht ein Gegenüber (Organisation).',
      '„Beziehung“ braucht als Gegenüber: Person.',
      '„Funktion“ braucht eine Bezeichnung.',
      'Relationen: Den Eintrag „gibts-nicht“ gibt es nicht.',
      'Relationen: „seit gestern“ ist kein Zeitraum.',
      'Die Relation „Mitglied“ gibt es schon.',
      'Ein Eintrag kann keine Relation mit sich selbst haben.',
    ])
    expect(ws.selected!.data?.relations).toEqual([{ kind: 'member', with: ID.feuerwehr, period: '2005/..' }])
  })

  it('refuses one that is written at the other side already', async () => {
    let round = 0
    const karl = () => ws.entries.find((e) => titleOf(e) === 'Karl Mustermann')
    const calls: (() => ToolCall[])[] = [
      () => [{ tool: 'create_entry', type: 'person', name: 'Karl Mustermann' }],
      () => add({ entry: ID.erika, kind: 'relationship', name: 'parent', with: idOf(karl()!) }),
      () => add({ entry: idOf(karl()!), kind: 'relationship', name: 'child', with: ID.erika }),
    ]
    const ws: Workspace = await started(new Rounds((request) => (request.trail.length > 0 ? [] : calls[round++]())))
    for (const message of ['a', 'b', 'c']) await ws.send(message)
    expect(ws.entries.find((e) => e.path === ERIKA)!.data?.relations).toEqual([{ kind: 'relationship', name: 'parent', with: idOf(karl()!) }])
    expect(karl()!.data?.relations).toBeUndefined()
    expect(notes(ws).at(-1)).toBe('Die Relation steht schon bei „Erika Mustermann“.')
  })

  it('adds what has no field of its own with its label, and refuses what is not complete or has an unknown source', async () => {
    let round = 0
    const patch = (value: unknown, add = true): ToolCall[] => [{ tool: 'patch', entry: ID.erika, field: 'other', value, add }]
    const ws = await started(new Rounds((request) => (request.trail.length > 0 ? [] : [patch([{ label: 'Konfession', value: 'evangelisch' }]), patch([{ label: 'Konfession', value: 'evangelisch' }, { label: 'Kinder', value: 3, period: 'seit 1950' }]), patch([{ value: 'x' }]), patch([{ label: 'Beruf', value: 'Lehrerin', sources: ['buch'] }])][round++])))
    const other = () => ws.entries.find((e) => e.path === ERIKA)!.data?.other
    await ws.send('a')
    expect(other()).toEqual([{ label: 'Konfession', value: 'evangelisch' }])
    await ws.send('b')
    const both = [{ label: 'Konfession', value: 'evangelisch' }, { label: 'Kinder', value: '3', period: '1950/..' }]
    expect(other()).toEqual(both)
    await ws.send('c')
    await ws.send('d')
    expect(other()).toEqual(both)
  })

  it('corrects what was seen in a picture: that there is writing, and that there is none', async () => {
    const answers = [true, false]
    let round = 0
    const photo = () => ws.entries.find((e) => titleOf(e) === 'Osterfeuer am Deich')!
    const ws: Workspace = await started(new Rounds((request) => (request.trail.length > 0 ? [] : [{ tool: 'patch', entry: idOf(photo()), field: 'writing', value: answers[round++] }])))
    expect(photo().data?.writing).toBeUndefined()
    await ws.send('Da steht was drauf')
    expect(photo().data?.writing).toBe(true)
    await ws.send('Doch nicht')
    expect(photo().data?.writing).toBe(false)
  })

  it('gives a Landkreis no postal code', async () => {
    const ws = await started(new Rounds((request) => (request.trail.length > 0 ? [] : [{ tool: 'create_entry', type: 'place', name: 'Landkreis Musterland', kind: 'locality', subtype: 'county', fields: { postal_code: '29493', description: 'Ein Landkreis.' } }])))
    await ws.send('a')
    const made = ws.entries.find((e) => titleOf(e) === 'Landkreis Musterland')
    expect(made?.data).toMatchObject({ subtype: 'county', description: 'Ein Landkreis.' })
    expect(made?.data?.postal_code).toBeUndefined()
  })

  it('writes an occupation as the text it is', async () => {
    const ws = await started(new Rounds((request) => (request.trail.length > 0 ? [] : [{ tool: 'patch', entry: ID.erika, field: 'occupation', value: ['Fischerin', { value: 'Magd', period: 'bis 1910' }] }])))
    await ws.send('a')
    expect(ws.entries.find((e) => e.path === ERIKA)!.data?.occupation).toEqual([{ value: 'Fischerin' }, { value: 'Magd', period: '/1910' }])
  })

  it('writes where a person lives as a place, or as the text of an address', async () => {
    let round = 0
    const patch = (value: unknown): ToolCall[] => [{ tool: 'patch', entry: ID.erika, field: 'residence', value }]
    const ws = await started(new Rounds((request) => (request.trail.length > 0 ? [] : [patch(ID.festplatz), patch('Hauptstraße 1, 29493 Schnackenburg'), patch('01kb4z8m3q7xv2n5r6t9zzzzzz')][round++])))
    const residence = () => ws.entries.find((e) => e.path === ERIKA)!.data?.residence
    await ws.send('a')
    expect(residence()).toEqual([{ value: ID.festplatz }])
    await ws.send('b')
    expect(residence()).toEqual([{ value: 'other', label: 'Hauptstraße 1, 29493 Schnackenburg' }])
    await ws.send('c')
    expect(residence()).toEqual([{ value: 'other', label: 'Hauptstraße 1, 29493 Schnackenburg' }])
  })
})

describe('having pictures named', () => {
  const ID = '01m8rsew55x6a8vkshp3cy8ktg'
  const picture = makeEntry(`objects/tg/${ID}.yaml`, `id: ${ID}\ntype: object\nkind: image\ntitle: '1'\n`)

  it('starts the run for the picture that is meant and shows the proposals', async () => {
    const agent: Agent & { seen: string[] } = {
      seen: [],
      respond: async (_request) => [{ tool: 'label_images', entry: ID }],
      label: async (request) => {
        agent.seen.push(request.title)
        return { title: 'Chor' }
      },
    }
    const ws = await started(agent)
    ws.entries = [...ws.entries, picture]
    await ws.send('Beschrifte das Bild')
    await vi.waitFor(() => expect(ws.labeling.items).toHaveLength(1))
    expect(agent.seen).toEqual(['1'])
    expect(ws.labeling.open).toBe(true)
    expect(notes(ws)).toContain('Erledigt.')
  })

  it('changes the titles of the marked entries as asked, without looking at pictures, and takes them back', async () => {
    const A = '01m8rsew55x6a8vkshp3cy8kaa'
    const B = '01m8rsew55x6a8vkshp3cy8kbb'
    const one = makeEntry(`objects/tg/${A}.yaml`, `id: ${A}\ntype: object\nkind: image\ntitle: Kinderchor zwischen zwei Ständen\n`)
    const two = makeEntry(`objects/tg/${B}.yaml`, `id: ${B}\ntype: object\nkind: image\ntitle: Kinderchor beim Auftritt\n`)
    const asked: { field: string; instruction: string; items: { id: string; text: string }[] }[] = []
    const agent: Agent = {
      respond: async () => [{ tool: 'rewrite_texts', field: 'title', instruction: 'Räumliche Bezüge entfernen' }],
      rewrite: async (request) => {
        asked.push(request)
        return request.items.filter((i) => i.text.includes('zwischen')).map((i) => ({ id: i.id, text: 'Kinderchor' }))
      },
    }
    const ws = await started(agent)
    ws.entries = [...ws.entries, one, two]
    ws.marked = [one.path, two.path]
    await ws.send('Entferne die räumlichen Bezüge aus den Titeln')
    expect(asked).toHaveLength(1)
    expect(asked[0].items.map((i) => i.text)).toEqual(['Kinderchor zwischen zwei Ständen', 'Kinderchor beim Auftritt'])
    expect(ws.entries.find((e) => e.path === one.path)!.data?.title).toBe('Kinderchor')
    expect(ws.entries.find((e) => e.path === two.path)!.data?.title).toBe('Kinderchor beim Auftritt')
    expect(ws.labeling.open).toBe(false)
    const undo = ws.chat.find((m) => m.undo)
    expect(undo?.text).toBe('Erledigt.')
    await undo!.undo!.run()
    expect(ws.entries.find((e) => e.path === one.path)!.data?.title).toBe('Kinderchor zwischen zwei Ständen')
  })

  it('shows the assistant the picture of an entry (view_image) and goes on with what it sees', async () => {
    const A = '01m8rsew55x6a8vkshp3cy8kaa'
    const picture = makeEntry(`objects/tg/${A}.yaml`, `id: ${A}\ntype: object\nkind: image\ntitle: Chor\n`)
    const agent = new Rounds((_r, round) => (round === 0 ? [{ id: 'v', tool: 'view_image', entry: A }] : [{ tool: 'say', text: 'Ein Chor.' }]))
    const ws = await started(agent)
    ws.entries = [...ws.entries, picture]
    ws.pictureOf = async () => ({ mime: 'image/jpeg', data: 'AAAA' })
    await ws.send('Was ist auf dem Bild?')
    expect(agent.asked).toHaveLength(2)
    expect(agent.asked[1].trail[0].results[0].image).toEqual({ mime: 'image/jpeg', data: 'AAAA' })
    expect(ws.entries.find((e) => e.path === picture.path)!.text).toBe(picture.text)
  })

  it('says when there is nothing to name', async () => {
    const ws = await started(new Rounds(() => [{ tool: 'label_images', entry: ERIKA }]))
    await ws.send('Beschrifte')
    expect(notes(ws)).toContain('Da sind keine Bilder.')
  })
})
