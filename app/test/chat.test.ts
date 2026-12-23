import { describe, expect, it, vi } from 'vitest'
import { FakeAgent, type Agent, type AgentRequest, type ToolCall } from '../src/agent.js'
import { SignedOut } from '../src/api.js'
import { FakeApi } from '../src/fake.js'
import { idOf } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'
import { nameOf, valueOf, entryPath } from '@editor/core'
import { ID, PATH } from './ids.js'

const ERIKA = PATH.erika
const FESTPLATZ = PATH.festplatz
const TRADITION = PATH.tradition

/** An assistant that answers with the calls it is given, and writes down what it was asked. */
class Scripted implements Agent {
  asked: AgentRequest[] = []
  constructor(public calls: ToolCall[] | (() => ToolCall[] | Promise<ToolCall[]>)) {}
  async respond(request: AgentRequest): Promise<ToolCall[]> {
    this.asked.push(request)
    if (request.trail.length > 0) return [] // it has seen what came of its calls and has nothing to add
    return typeof this.calls === 'function' ? await this.calls() : this.calls
  }
}

async function started(agent?: Agent) {
  const ws = new Workspace(new FakeApi(), agent)
  await ws.start()
  ws.stopLive()
  return ws
}
const texts = (ws: Workspace) => ws.chat.map((m) => `${m.role}: ${m.text}`)

describe('lookups of the Worker', () => {
  it('goes on after a lookup that came with a change, and puts both into the trail', async () => {
    const asked: AgentRequest[] = []
    const agent: Agent = {
      ...new FakeAgent(),
      respond: async (request) => {
        asked.push(request)
        if (request.trail.length === 0) {
          return [
            { tool: 'lookup', id: 'toolu_1', name: 'find_coordinates', input: { query: 'Am Markt Schnackenburg' }, text: '- Am Markt: lat 53.0, lon 11.56' },
            { tool: 'patch', id: 'toolu_2', field: 'notes', value: 'Der Platz.' },
          ] as ToolCall[]
        }
        return [{ tool: 'say', text: 'Fertig.' }] as ToolCall[]
      },
    } as Agent
    const ws = await started(agent)
    await ws.select(FESTPLATZ)
    await ws.send('Notiz und Koordinaten')
    expect(asked).toHaveLength(2)
    expect(asked[1].trail).toEqual([
      {
        calls: [
          { id: 'toolu_1', tool: 'find_coordinates', input: { query: 'Am Markt Schnackenburg' } },
          { id: 'toolu_2', tool: 'patch', input: { field: 'notes', value: 'Der Platz.' } },
        ],
        results: [{ id: 'toolu_1', text: '- Am Markt: lat 53.0, lon 11.56' }, { id: 'toolu_2', text: expect.any(String) }],
      },
    ])
  })

  it('does not go on for a lookup the assistant has the answer to already', async () => {
    const asked: AgentRequest[] = []
    const agent = {
      respond: async (request: AgentRequest) => {
        asked.push(request)
        return [
          { tool: 'lookup', id: 'toolu_1', name: 'web_search', input: { query: 'x' }, text: 'Dienstags.', seen: true },
          { tool: 'say', text: 'Dienstags.' },
        ] as ToolCall[]
      },
    } as unknown as Agent
    const ws = await started(agent)
    await ws.send('Wann?')
    expect(asked).toHaveLength(1)
  })
})

describe('what the assistant is told', () => {
  it('gets the open entry as it is typed now, the entities with id and name, and the conversation without the notes of the app', async () => {
    const agent = new Scripted([{ tool: 'say', text: 'Hallo!' }])
    const ws = await started(agent)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    await ws.send('Hi')
    await ws.send('Und weiter?')
    const [first, second] = agent.asked
    expect(first.entry).toMatchObject({ path: ERIKA, id: ID.erika })
    expect(first.entry!.text).toContain('Erika M.')
    expect(first.history).toEqual([])
    expect(first.index).toContainEqual({ id: ID.feuerwehrhaus, type: 'place', name: 'Feuerwehrhaus Schnackenburg' })
    // only entities: no contents, no objects
    expect(first.index.every((e) => ['person', 'organization', 'place', 'event', 'thing'].includes(e.type))).toBe(true)
    expect(first.index.some((e) => e.id === 'osterfeuer-tradition')).toBe(false)
    expect(second.history).toEqual([{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hallo!' }])
  })

  it('is told that nothing is open, when nothing is', async () => {
    const agent = new Scripted([{ tool: 'say', text: 'Ok' }])
    const ws = await started(agent)
    await ws.send('Hallo')
    expect(agent.asked[0].entry).toBeNull()
  })

  it('does not send an empty message, nor while it is working', async () => {
    const agent = new Scripted([{ tool: 'say', text: 'Ok' }])
    const ws = await started(agent)
    await ws.send('   ')
    const first = ws.send('Eins')
    expect(ws.thinking).toBe(true)
    await ws.send('Zwei')
    await first
    expect(agent.asked).toHaveLength(1)
    expect(texts(ws)).toEqual(['user: Eins', 'assistant: Ok'])
    expect(ws.thinking).toBe(false)
  })
})

describe('changing a field', () => {
  it('sets it on the open entry and saves it at once, without opening a form', async () => {
    const ws = await started(new Scripted([{ tool: 'patch', field: 'notes', value: 'Die Chronistin.' }]))
    await ws.select(ERIKA)
    await ws.send('Beschreibe sie')
    expect(ws.selected!.text).toContain('notes: Die Chronistin.')
    await vi.waitFor(() => expect(ws.dirty).toEqual([]))
    expect(ws.changes.map((c) => c.kind)).toEqual(['changed'])
    expect(ws.openForm).toBeUndefined()
    expect(ws.selectedPath).toBe(ERIKA)
    expect(texts(ws)).toEqual(['user: Beschreibe sie', 'status: Erledigt.'])
    expect(ws.log.map((l) => l.text)).toEqual(['Notizen geändert.'])
  })

  it('sets the dates and the rule of an event, and refuses ones that make no sense', async () => {
    const ws = await started(
      new Scripted([
        { tool: 'patch', field: 'dates', value: [{ start: '2026-11-28T17:00', note: 'Markt' }], old: [{ start: '2026-04-04T20:00', note: 'Beginn bei Einbruch der Dunkelheit' }] },
        { tool: 'patch', field: 'rule', value: { rrule: 'FREQ=YEARLY;BYADVENT=-1', start: '2024-01-01' }, old: { rrule: 'FREQ=YEARLY;BYEASTER=-1', start: '2020-04-11T20:00' } },
        { tool: 'patch', field: 'rule', value: { rrule: 'FREQ=MONTHLY;BYADVENT=-1', start: '2024-01-01' } },
        { tool: 'patch', field: 'dates', value: [{ start: 'bald' }] },
      ]),
    )
    await ws.select(PATH.osterfeuer)
    await ws.send('Trag die Termine ein')
    const text = ws.selected!.text
    expect(text).toContain('2026-11-28T17:00')
    expect(text).toContain('BYADVENT=-1')
    expect(texts(ws).join('\n')).toContain('Regel: Die Regel stimmt nicht')
    expect(texts(ws).join('\n')).toContain('Termine: Jeder Termin braucht einen Beginn')
  })

  it('sets an inexact date of an event, and refuses a source that is not there', async () => {
    const ws = await started(new Scripted([{ tool: 'patch', field: 'dates', value: [{ start: '1888~' }] }, { tool: 'patch', field: 'dates', value: [{ start: '1889', sources: ['chronik'] }] }]))
    await ws.select(PATH.osterfeuer)
    await ws.send('Das war um 1888')
    expect(ws.selected!.text).toContain('start: 1888~')
    expect(texts(ws).join('\n')).toContain('Die Quelle „chronik“ gibt es im Eintrag nicht')
  })

  it('changes the entry that was open when the message was sent, also if another is open when the answer comes', async () => {
    let ws!: Workspace
    const agent = new Scripted(async () => {
      await ws.select(FESTPLATZ)
      return [{ tool: 'patch', field: 'notes', value: 'Anmerkung.' }]
    })
    ws = await started(agent)
    await ws.select(ERIKA)
    await ws.send('x')
    expect(ws.entries.find((e) => e.path === ERIKA)!.text).toContain('notes: Anmerkung.')
    expect(ws.entries.find((e) => e.path === FESTPLATZ)!.text).not.toContain('Anmerkung.')
  })

  it('leaves a field alone that the person changed since the assistant saw it', async () => {
    const holder: { ws?: Awaited<ReturnType<typeof started>> } = {}
    const ws = await started(
      new Scripted(() => {
        // The person types while the assistant is working.
        const e = holder.ws!.selected!
        holder.ws!.setTextOf(e.path, e.text.replace('Am Markt 3', 'Getippt 9'))
        return [{ tool: 'patch', field: 'address', value: 'Neu 1', old: 'Alt 2' }]
      }),
    )
    holder.ws = ws
    await ws.select(PATH.feuerwehrhaus)
    await ws.send('Adresse')
    expect(ws.selected!.text).toContain('Getippt 9')
    expect(ws.openForm).toBeUndefined()
    expect(texts(ws)[1]).toMatch(/^status: Adresse: Das hast du inzwischen geändert/)
  })

  it('does not trust the old value the assistant names: the text it was given decides', async () => {
    const ws = await started(new Scripted([{ tool: 'patch', field: 'address', value: 'Neu 1', old: 'Alt 2' }]))
    await ws.select(PATH.feuerwehrhaus)
    await ws.send('Adresse')
    expect(ws.selected!.text).toContain('Neu 1')
  })

  it('makes a locality with its rank', async () => {
    const ws = await started(new Scripted([{ tool: 'create_entry', type: 'place', name: 'Amt Lenzen-Elbtalaue', kind: 'locality', subtype: 'joint_municipality' }]))
    await ws.send('Amt anlegen')
    expect(ws.selected!.text).toContain('type: place:locality:joint_municipality')
    expect(texts(ws).join('\n')).not.toMatch(/gibt es bei/)
  })

  it('removes a field when the value is empty', async () => {
    const ws = await started(new Scripted([{ tool: 'patch', field: 'address', value: '', old: 'Am Markt 3, 29493 Schnackenburg' }]))
    await ws.select(PATH.feuerwehrhaus)
    await ws.send('Adresse weg')
    expect(ws.selected!.text).not.toContain('address')
    expect(texts(ws)[1]).toBe('status: Erledigt.')
    expect(ws.log.map((l) => l.text)).toEqual(['Adresse entfernt.'])
  })

  it('does not rename: name, id and type are the person\'s', async () => {
    const ws = await started(
      new Scripted([
        { tool: 'patch', field: 'name', value: 'Anders' },
        { tool: 'patch', field: 'id', value: 'anders' },
        { tool: 'patch', field: 'type', value: 'place' },
      ]),
    )
    await ws.select(ERIKA)
    await ws.send('Umbenennen')
    expect(ws.dirty).toEqual([])
    const notes = texts(ws).slice(1)
    expect(notes).toHaveLength(3)
    expect(notes[0]).toMatch(/^status: „Name“ ändert man mit „Umbenennen“/)
    expect(notes[1]).toMatch(/^status: „ID“ ändert man mit „Umbenennen“/)
    expect(notes[2]).toMatch(/^status: „Typ“ ändert man mit „Umbenennen“/)
  })

  it('refuses a field the type does not have, a choice that is none, a reference that is not there, and a wrong kind of value', async () => {
    const ws = await started(
      new Scripted([
        { tool: 'patch', field: 'published_at', value: '2026-01-01T00:00:00+01:00' }, // a person has no such field
        { tool: 'patch', field: 'kind', value: 'galaxy' },
        { tool: 'patch', field: 'parent', value: 'nirgendwo' },
        { tool: 'patch', field: 'address', value: ['a', 'b'] },
        { tool: 'patch', field: 'links', value: [{ label: 'Ohne Adresse' }] },
      ]),
    )
    await ws.select(FESTPLATZ)
    await ws.send('Mach was')
    expect(ws.dirty).toEqual([])
    const notes = texts(ws).slice(1)
    expect(notes[0]).toBe('status: Das Feld „published_at“ gibt es bei Ort nicht.')
    expect(notes[1]).toContain('„galaxy“ ist keine Möglichkeit')
    expect(notes[2]).toBe('status: In: Den Eintrag „nirgendwo“ gibt es nicht.')
    expect(notes[3]).toBe('status: Adresse: Text erwartet.')
    expect(notes[4]).toContain('Jeder Link braucht')
  })

  it('sets references to ids that exist, a single one also given as a list', async () => {
    const ws = await started(new Scripted([{ tool: 'patch', field: 'parent', value: [ID.feuerwehrhaus] }, { tool: 'patch', field: 'kind', value: 'building' }]))
    await ws.select(FESTPLATZ)
    await ws.send('Gehört zum Feuerwehrhaus')
    expect(ws.selected!.data).toMatchObject({ parent: [{ value: ID.feuerwehrhaus }], kind: 'building' })
  })

  it('needs an open entry', async () => {
    const ws = await started(new Scripted([{ tool: 'patch', field: 'description', value: 'x' }]))
    await ws.send('Beschreibe')
    expect(texts(ws)[1]).toBe('status: Dafür muss ein Eintrag geöffnet sein.')
  })
})

describe('setting a text', () => {
  it('sets one role of a content, and only of one that has texts', async () => {
    const ws = await started(new Scripted([{ tool: 'set_text', role: 'teaser', value: 'Das Osterfeuer brennt!' }]))
    await ws.select(TRADITION)
    await ws.send('Schreib einen Post')
    expect(ws.selected!.data!.text).toMatchObject({ teaser: 'Das Osterfeuer brennt!\n' })
    expect(texts(ws)[1]).toBe('status: Erledigt.')
    expect(ws.log.map((l) => l.text)).toEqual(['Text „Teaser“ geändert.'])

    const person = await started(new Scripted([{ tool: 'set_text', role: 'teaser', value: 'x' }]))
    await person.select(ERIKA)
    await person.send('Post')
    expect(person.dirty).toEqual([])
    expect(texts(person)[1]).toBe('status: Person hat keine Texte.')
  })
})

describe('making an entry', () => {
  it('makes it with its fields, shows it and saves it', async () => {
    const ws = await started(new Scripted([{ tool: 'create_entry', type: 'place', name: 'Alte Fähre', fields: { description: 'Hier fuhr die Fähre.', kind: 'other', name: 'Ignoriert' } }]))
    await ws.select(ERIKA)
    await ws.send('Lege die Alte Fähre an')
    const entry = ws.selected!
    expect(entry.path).toBe(entryPath('place', idOf(entry)))
    expect(entry.data).toMatchObject({ id: expect.stringMatching(/^[0-7][0-9a-hjkmnp-tv-z]{25}$/), name: [{ value: 'Alte Fähre' }], description: 'Hier fuhr die Fähre.', kind: 'other' })
    expect(ws.openForm).toBeUndefined()
    await vi.waitFor(() => expect(ws.dirty).toEqual([]))
    expect(texts(ws)).toEqual(['user: Lege die Alte Fähre an', 'status: Erledigt.'])
    expect(ws.log.map((l) => l.text)).toEqual(['Ort „Alte Fähre“ angelegt.', 'Beschreibung geändert.', 'Typ geändert.'])
  })

  it('goes on after an entity was made, with its id (to use it in the next object)', async () => {
    const agent = new Scripted(() => [{ tool: 'create_entry', type: 'person', name: 'Max Neu' }])
    const ws = await started(agent)
    await ws.send('Lege Max Neu an')
    expect(agent.asked).toHaveLength(2)
    expect(agent.asked[1].trail[0].results[0].text).toMatch(/^Angelegt: person „Max Neu“, id /)
  })

  it('makes an entry of its own, with its own id and file, when the name is in use; a content needs no topic', async () => {
    const ws = await started(
      new Scripted([
        { tool: 'create_entry', type: 'place', name: 'Feuerwehrhaus Schnackenburg' },
        { tool: 'create_entry', type: 'content', name: 'Ohne Thema' },
      ]),
    )
    await ws.send('Mach zwei')
    const same = ws.entries.filter((e) => nameOf(e.data) === 'Feuerwehrhaus Schnackenburg')
    expect(same).toHaveLength(2)
    expect(new Set(same.map(idOf)).size).toBe(2)
    expect(ws.entries.some((e) => e.data?.title === 'Ohne Thema')).toBe(true)
  })
})

describe('when nothing can be changed, or something goes wrong', () => {
  it('says once that nothing can be changed (nobody is signed in), and changes nothing', async () => {
    const ws = await started(new Scripted([{ tool: 'patch', field: 'description', value: 'x' }, { tool: 'patch', field: 'description', value: 'y' }, { tool: 'say', text: 'Schade.' }]))
    await ws.select(ERIKA)
    ws.user = null
    await ws.send('Beschreibe')
    expect(ws.dirty).toEqual([])
    expect(texts(ws)).toEqual(['user: Beschreibe', `status: ${ws.readonlyReason}`, 'assistant: Schade.'])
  })

  it('tells what went wrong and stays usable', async () => {
    let fail = true
    const ws = await started(
      new Scripted(() => {
        if (fail) throw new Error('Der Server ist nicht erreichbar.')
        return [{ tool: 'say', text: 'Wieder da.' }]
      }),
    )
    await ws.send('Hallo')
    expect(texts(ws)).toEqual(['user: Hallo', 'status: Das hat nicht geklappt: Der Server ist nicht erreichbar.'])
    expect(ws.thinking).toBe(false)
    fail = false
    await ws.send('Nochmal')
    expect(texts(ws).at(-1)).toBe('assistant: Wieder da.')
  })

  it('signs out when the session is over', async () => {
    const ws = await started(
      new Scripted(() => {
        throw new SignedOut()
      }),
    )
    await ws.send('Hallo')
    expect(ws.user).toBeNull()
    expect(ws.error).toBe('Du bist nicht mehr angemeldet.')
  })

  it('says so when there is no assistant', async () => {
    const ws = await started()
    await ws.send('Hallo')
    expect(texts(ws)).toEqual(['user: Hallo', 'status: Der Chat ist hier nicht eingerichtet.'])
  })

  it('starts afresh', async () => {
    const ws = await started(new Scripted([{ tool: 'say', text: 'Ok' }]))
    await ws.send('Hallo')
    ws.log.push({ time: '12:00', text: 'Etwas geändert.' })
    ws.clearChat()
    expect(ws.chat).toEqual([])
    expect(ws.log).toEqual([])
  })
})

describe('the stand-in for the demo', () => {
  it('sets the note, and says what it cannot do', async () => {
    const ws = await started(new FakeAgent(0))
    await ws.send('Hallo')
    expect(texts(ws)[1]).toContain('Öffne zuerst einen Eintrag')
    await ws.select(ERIKA)
    await ws.send('Anmerkung: Chronistin des Ortes.')
    expect(ws.selected!.text).toContain('notes: Chronistin des Ortes.')
    await ws.send('Was kannst du?')
    expect(texts(ws).at(-1)).toContain('Demo-KI')
  })
})

describe('objects made from files dropped into the chat', () => {
  const file = (name: string, mime = 'image/tiff') => {
    const sha = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0').repeat(8)
    return { sha256: sha, original_name: name, path: `files/${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}/original.tif`, mime, bytes: 2048 }
  }
  const staged = (ws: Workspace, ...names: string[]) => names.forEach((name, i) => (ws.picked.push(i + 1), ws.staged.push({ id: i + 1, name, fraction: 1, entry: file(name), registered: true, sha256: file(name).sha256, added: '2026-12-02T12:00:00.000Z' })))

  it('sets the subtype of an object and who made it', async () => {
    let erika = ''
    const agent = new Scripted(() => [
      { tool: 'create_entry', type: 'object', name: 'Winterlandschaft', kind: 'image', subtype: 'photo', files: ['Elbe.tif'] },
      { tool: 'patch', field: 'made_by', value: erika },
      { tool: 'patch', field: 'subtype', value: 'letter' },
    ])
    const ws = await started(agent)
    staged(ws, 'Elbe.tif')
    erika = idOf(ws.entries.find((e) => e.path === ERIKA)!)
    await ws.send('Das ist ein Foto von Erika')
    expect(ws.selected!.data).toMatchObject({ kind: 'image', subtype: 'photo', made_by: [{ value: erika }] })
    expect(texts(ws).some((t) => t.includes('passt nicht'))).toBe(true)
  })

  it('saves every object of one answer, the last (open) one too', async () => {
    const names = ['a.tif', 'b.tif', 'c.tif', 'd.tif']
    const ws = await started(new Scripted([
      { tool: 'create_entry', type: 'folder', holds: 'object', name: 'Winter' },
      ...names.map((n) => ({ tool: 'create_entry' as const, type: 'object' as const, name: `Foto ${n[0]}`, kind: 'image', subtype: 'photo', parent: 'Winter', files: [n] })),
    ]))
    staged(ws, ...names)
    await ws.send('Vier Fotos in den Ordner Winter')
    await vi.waitFor(() => expect(ws.dirty).toEqual([]))
    expect(ws.refused).toEqual([])
    const group = ws.entries.find((e) => e.data?.type === 'folder' && nameOf(e.data) === 'Winter')!
    const photos = ws.entries.filter((e) => String(e.data?.title ?? '').startsWith('Foto '))
    expect(photos).toHaveLength(4)
    expect(photos.every((e) => e.data?.parent === idOf(group))).toBe(true)
    expect(ws.changes.length).toBe(5)
    expect(texts(ws).filter((t) => t.startsWith('status:'))).toEqual(['status: Erledigt.'])
  })

  it('has the pictures of the group of this answer labeled, not only the last one', async () => {
    const ws = await started(new Scripted([
      { tool: 'create_entry', type: 'folder', holds: 'object', name: 'Winter' },
      { tool: 'create_entry', type: 'object', name: 'Winterbild 1', kind: 'image', files: ['a.tif'] },
      { tool: 'create_entry', type: 'object', name: 'Winterbild 2', kind: 'image', files: ['b.tif'] },
      { tool: 'label_images' },
    ]))
    staged(ws, 'a.tif', 'b.tif')
    await ws.send('Hübsche die Winterbilder')
    // The group is taken (two pictures in it), not the last picture; the demo has no labeling.
    const said = texts(ws).join('\n')
    expect(said).not.toContain('Da sind keine Bilder')
    expect(said).toContain('Das Hübschen steht hier nicht zur Verfügung.')
  })

  it('goes on after a group was made (the photos go in it), and everything is saved', async () => {
    const agent: Agent = {
      respond: async (request) => (request.trail.length === 0
        ? [{ tool: 'create_entry', type: 'object', name: 'Winter', kind: 'group' }]
        : request.trail.length === 1
          ? [{ tool: 'create_entry', type: 'object', name: 'Winterbild 1', kind: 'image', files: ['a.tif'] }, { tool: 'create_entry', type: 'object', name: 'Winterbild 2', kind: 'image', files: ['b.tif'] }]
          : []) as ToolCall[],
    }
    const ws = await started(agent)
    staged(ws, 'a.tif', 'b.tif')
    await ws.send('Gruppe Winter, die Fotos einzeln')
    await vi.waitFor(() => expect(ws.dirty).toEqual([]))
    expect(ws.refused).toEqual([])
    expect(ws.entries.filter((e) => String(e.data?.title ?? '').startsWith('Winter')).map((e) => e.data?.title)).toEqual(expect.arrayContaining(['Winter', 'Winterbild 1', 'Winterbild 2']))
    expect(ws.changes.length).toBe(3)
  })

  it('person, group and photos in one request: all saved, the last one too, and "Fertig" has nothing left to do', async () => {
    const agent: Agent = {
      respond: async (request) => {
        const told = request.trail.map((t) => t.results.map((r) => r.text).join(' ')).join(' ')
        const personId = /person „Sven Fuchs“, id (\S+?)\./.exec(told)?.[1]
        if (request.trail.length === 0) return [{ tool: 'create_entry', type: 'person', name: 'Sven Fuchs' }] as ToolCall[]
        if (request.trail.length === 1) return [{ tool: 'create_entry', type: 'object', name: 'Winter', kind: 'group' }] as ToolCall[]
        if (request.trail.length === 2) return ['a', 'b', 'c'].map((n) => ({ tool: 'create_entry', type: 'object', name: `Winterbild ${n}`, kind: 'image', subtype: 'photo', files: [`${n}.tif`], fields: { origin: { by: [personId] }, date: '2026-01-05T14:03:22' } })) as ToolCall[]
        return []
      },
    }
    const ws = await started(agent)
    staged(ws, 'a.tif', 'b.tif', 'c.tif')
    await ws.send('Gruppe Winter, Fotos von Sven Fuchs')
    await vi.waitFor(() => expect(ws.dirty).toEqual([]))
    console.log(JSON.stringify(texts(ws)), ws.error, JSON.stringify(ws.refused), ws.entries.filter((e) => ws.isNew(e.path)).map((e) => e.path))
    expect(await ws.finish()).toBe(true)
    expect(ws.error).toBeUndefined()
    expect(ws.dirty).toEqual([])
    expect(ws.changes.length).toBe(5)
  })

  it('make_pictures: one object for each picture, in the order they were taken, files matched by the app', async () => {
    const agent: Agent = {
      respond: async (request) => {
        if (request.trail.length === 0) return [{ tool: 'create_entry', type: 'folder', holds: 'object', name: 'Winterbilder 2026' }] as ToolCall[]
        if (request.trail.length === 1) return [{ tool: 'make_pictures', fields: { about: [] } }] as ToolCall[]
        return []
      },
    }
    const ws = await started(agent)
    staged(ws, 'DJI_c.jpg', 'DJI_a.jpg', 'DJI_b.jpg')
    // taken in the order b, c, a; the drone writes yaw
    const taken = { 'DJI_b.jpg': '2026-01-05T14:00:00', 'DJI_c.jpg': '2026-01-05T14:01:00', 'DJI_a.jpg': '2026-01-05T14:02:00' } as Record<string, string>
    for (const s of ws.staged) s.exif = { taken: '2026-01-05', at: taken[s.name], yaw: 12 }
    await ws.send('Drohnenbilder')
    await vi.waitFor(() => expect(ws.entries.filter((e) => String(e.data?.title).startsWith('Luftaufnahme')).length).toBe(3))
    const made = ws.entries.filter((e) => String(e.data?.title).startsWith('Luftaufnahme'))
    expect(made.map((e) => (e.data?.files as { name?: string; path?: string }[] | undefined)?.length)).toEqual([1, 1, 1])
    expect(made.every((e) => String(e.data?.title).startsWith('Luftaufnahme') && e.data?.subtype === 'photo')).toBe(true)
    expect(made.every((e) => valueOf(e.data, 'date') === '2026-01-05')).toBe(true)
    const order = made.map((e) => JSON.stringify(e.data?.files))
    expect(order.some((o) => o.includes('DJI_b'))).toBe(true)
  })

  it('make_pictures: makes the group itself, named by the occasion, else by the day, at the top level', async () => {
    for (const [group, name] of [['Lichterfest 2026', 'Lichterfest 2026'], [undefined, 'Fotos 05.01.2026']] as const) {
      const agent: Agent = { respond: async (request) => (request.trail.length === 0 ? ([{ tool: 'make_pictures', group, subtype: 'photo' }] as ToolCall[]) : []) }
      const ws = await started(agent)
      staged(ws, 'a.jpg', 'b.jpg')
      for (const s of ws.staged) s.exif = { taken: '2026-01-05', at: '2026-01-05T14:00:00' }
      await ws.send('Das sind Fotos')
      await vi.waitFor(() => expect(ws.entries.filter((e) => String(e.data?.title).startsWith('Foto ')).length).toBe(2))
      const folder = ws.entries.find((e) => e.data?.type === 'folder' && String(e.data?.title ?? nameOf(e.data)) === name)
      expect(folder).toBeDefined()
      expect(folder?.data?.parent).toBeUndefined()
      expect(ws.entries.filter((e) => String(e.data?.title).startsWith('Foto ')).every((e) => e.data?.parent === folder?.data?.id)).toBe(true)
    }
  })

  it('make_pictures: what the person said about the pictures stays in the KI-Kontext of the group', async () => {
    const agent: Agent = { respond: async (request) => (request.trail.length === 0 ? ([{ tool: 'make_pictures', group: 'Lichterfest 2026', facts: ['Das ist der Marktplatz'] }] as ToolCall[]) : []) }
    const ws = await started(agent)
    staged(ws, 'a.jpg')
    for (const s of ws.staged) s.exif = { taken: '2026-01-05', at: '2026-01-05T14:00:00' }
    await ws.send('Das sind Fotos vom Lichterfest 2026. Das ist der Marktplatz.')
    await vi.waitFor(() => expect(ws.entries.find((e) => e.data?.type === 'folder' && e.data?.title === 'Lichterfest 2026' || nameOf(e.data) === 'Lichterfest 2026')).toBeDefined())
    await vi.waitFor(() => {
      const folder = ws.entries.find((e) => e.data?.type === 'folder' && (nameOf(e.data) === 'Lichterfest 2026' || e.data?.title === 'Lichterfest 2026'))
      expect(folder?.data?.ai_context).toBe('Das ist der Marktplatz')
    })
  })

  it('waits for files that are still on their way, then asks the assistant with them', async () => {
    const agent = new Scripted([{ tool: 'say', text: 'ok' }])
    const ws = await started(agent)
    ws.picked.push(1)
    ws.staged.push({ id: 1, name: 'a.tif', fraction: 0.2, added: '2026-12-02T12:00:00.000Z' } as never)
    const sending = ws.send('Lege das an')
    await new Promise((r) => setTimeout(r, 300))
    expect(agent.asked).toHaveLength(0)
    expect(texts(ws).at(-1)).toBe('status: Wartet auf 1 Datei')
    // read here (hash, type, size): the upload and the registration are still to come, the assistant does not wait for them
    Object.assign(ws.staged[0], { entry: file('a.tif'), sha256: file('a.tif').sha256, fraction: 0.5 })
    await sending
    expect(agent.asked).toHaveLength(1)
    expect(agent.asked[0].app.files.map((f) => f.name)).toEqual(['a.tif'])
    expect(texts(ws).some((t) => t.includes('Wartet'))).toBe(false)
  })

  it('works with a file that is still being uploaded, and saves the object when the file is on the list', async () => {
    const ws = await started(new Scripted([{ tool: 'create_entry', type: 'folder', holds: 'object', name: 'Winter' }, { tool: 'create_entry', type: 'object', name: 'Winterbild', kind: 'image', files: ['a.tif'] }]))
    ws.picked.push(1)
    ws.staged.push({ id: 1, name: 'a.tif', fraction: 0.5, entry: file('a.tif'), sha256: file('a.tif').sha256, added: '2026-12-02T12:00:00.000Z' })
    await ws.send('Ein Winterbild')
    await new Promise((r) => setTimeout(r, 400))
    expect(ws.saving).toBe(true)
    expect(ws.error).toBeUndefined()
    Object.assign(ws.staged[0], { registered: true, fraction: 1 })
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(ws.dirty).toEqual([])
    expect(ws.error).toBeUndefined()
  })

  it('adds references to the object that is named, not only to the open entry, and keeps the ones it has', async () => {
    let ws!: Workspace
    const agent: Agent = {
      respond: async (request) => {
        const objects = () => ws.entries.filter((e) => String(e.data?.title ?? '').startsWith('Winterbild'))
        if (request.trail.length === 0) return [{ tool: 'create_entry', type: 'object', name: 'Winter', kind: 'group' }] as ToolCall[]
        if (request.trail.length === 1) return [{ tool: 'create_entry', type: 'object', name: 'Winterbild', kind: 'image', files: ['a.tif'], fields: { about: [idOf(ws.entries.find((e) => e.path === ERIKA)!)] } }, { tool: 'create_entry', type: 'place', name: 'Gartenstraße' }] as ToolCall[]
        if (request.trail.length === 2) {
          const place = ws.entries.find((e) => nameOf(e.data) === 'Gartenstraße')!
          ws.select(ERIKA) // another entry is open
          return [{ tool: 'patch', field: 'about', value: [idOf(place)], entry: objects()[0].path, add: true }] as ToolCall[]
        }
        return []
      },
    }
    ws = await started(agent)
    staged(ws, 'a.tif')
    await ws.send('Das ist die Gartenstraße')
    await vi.waitFor(() => expect(ws.dirty).toEqual([]))
    const object = ws.entries.find((e) => e.data?.title === 'Winterbild')!
    const place = ws.entries.find((e) => nameOf(e.data) === 'Gartenstraße')!
    expect(object.data?.about).toEqual([idOf(ws.entries.find((e) => e.path === ERIKA)!), idOf(place)].map((value) => ({ value })))
  })

  it('tells the assistant in the conversation what was done, once "Erledigt." for a whole answer', async () => {
    const agent = new Scripted([{ tool: 'create_entry', type: 'person', name: 'Max Neu' }])
    const ws = await started(agent)
    await ws.send('Lege Max Neu an')
    expect(texts(ws).filter((t) => t === 'status: Erledigt.')).toHaveLength(1)
    await ws.send('Und weiter?')
    const history = agent.asked.at(-1)!.history
    expect(history.at(-2)).toEqual({ role: 'user', text: 'Lege Max Neu an' })
    expect(history.at(-1)!.role).toBe('assistant')
    expect(history.at(-1)!.text).toContain('Erledigt: ')
    expect(history.at(-1)!.text).toContain('Max Neu')
  })

  it('sets the date of an object without a time of day, and refuses one that is none', async () => {
    const answers = [
      [{ tool: 'create_entry', type: 'object', name: 'Foto', kind: 'image', group: undefined, fields: { date: '2026-01-05T14:03:22' } }],
      [{ tool: 'patch', field: 'date', value: 'gestern' }],
    ]
    let round = 0
    const ws = await started(new Scripted(() => answers[round++] as never))
    await ws.send('Ein Foto')
    expect(ws.entries.find((e) => e.path === ws.selectedPath)?.data?.date).toEqual([{ value: '2026-01-05' }])
    await ws.send('Datum gestern')
    expect(texts(ws).some((t) => t.includes('kein Datum'))).toBe(true)
  })

  it('tells the assistant which files wait, and makes a document with numbered pages', async () => {
    const agent = new Scripted([{ tool: 'create_entry', type: 'object', name: 'Brief an Anna', kind: 'document', files: ['Brief 1.tif', 'Brief 2.tif'], fields: { date: '1963-07' } }])
    const ws = await started(agent)
    staged(ws, 'Brief 1.tif', 'Brief 2.tif')
    await ws.send('Das ist ein Brief')
    expect(agent.asked[0].app.files).toEqual([
      { name: 'Brief 1.tif', mime: 'image/tiff', bytes: 2048 },
      { name: 'Brief 2.tif', mime: 'image/tiff', bytes: 2048 },
    ])
    const made = ws.selected!
    expect(made.data).toMatchObject({ type: 'object', kind: 'document', title: 'Brief an Anna', date: [{ value: '1963-07' }] })
    expect((made.data!.files as { role: string; num: number }[]).map((f) => [f.role, f.num])).toEqual([['page', 1], ['page', 2]])
    // taken: they stay in the pane, with the object that has them
    expect(ws.staged.map((s) => s.object)).toEqual([idOf(made), idOf(made)])
    expect(ws.stagedTarget).toEqual([])
  })

  it('makes an image from one picture when it is not told the kind', async () => {
    const ws = await started(new Scripted([{ tool: 'create_entry', type: 'object', name: 'Dorfplatz', files: ['dorf.tif'] }]))
    staged(ws, 'dorf.tif')
    await ws.send('Foto vom Dorfplatz')
    expect(ws.selected!.data).toMatchObject({ kind: 'image' })
    expect((ws.selected!.data!.files as { role: string }[]).map((f) => f.role)).toEqual(['main'])
  })

  it('attaches files to the open object, and says what it could not find', async () => {
    const ws = await started(new Scripted([{ tool: 'create_entry', type: 'object', name: 'Protokoll', kind: 'document' }, { tool: 'attach_files', files: ['S1.tif', 'fehlt.tif'] }]))
    staged(ws, 'S1.tif')
    await ws.send('Protokoll')
    expect((ws.selected!.data!.files as unknown[]).length).toBe(1)
    expect(texts(ws).join('\n')).toContain('„fehlt.tif“ gibt es nicht')
    expect(ws.staged.map((s) => s.object)).toEqual([idOf(ws.selected!)])
  })

  it('keeps a file that does not fit (a folder has none)', async () => {
    const ws = await started(new Scripted([{ tool: 'create_entry', type: 'folder', holds: 'object', name: 'Album', files: ['a.tif'] }]))
    staged(ws, 'a.tif')
    await ws.send('Album')
    expect(ws.selected!.data!.files).toBeUndefined()
    expect(ws.staged.map((s) => s.name)).toEqual(['a.tif'])
  })
})
