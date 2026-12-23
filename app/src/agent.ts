// The assistant turns what the person writes into actions. The rest of the app only knows this interface: it sends the message
// with what the assistant needs to see, and gets back a list of tool calls, which chat.ts carries out. Looking things up takes
// several rounds: the answers to the calls go back with the next request (`trail`). The assistant never changes anything itself.
// WorkerAgent asks the model behind the Worker; FakeAgent stands in for the demo and the tests and returns the same kind of
// calls, so everything behind it is real.

import type { Reading } from './transcript.js'
import { nameOf, readValue, type EntryType } from '@editor/core'

/** An entity as the assistant gets to know it, so that it can set references without looking anything up. */
export interface IndexEntry {
  id: string
  type: string
  name: string
}

/** What is going on in the app, as far as it matters to what the person asks. */
export interface AppState {
  /** The name of the submission that is worked on when somebody else started it, or none. */
  viewing: string | null
  draft: { name: string; state: string } | null
  /** The paths of the entries that are changed and not saved yet. */
  unsaved: string[]
  /** How many entries the draft differs from the database in. */
  changes: number
  /** The submissions of the others that are waiting or being worked on. */
  submissions: { number: number; name: string; author: string; state: string }[]
  /** Files dropped into the chat that are uploaded and belong to no object yet. */
  files: { name: string; mime: string; bytes: number }[]
  /** The proposal of the review list that is selected: the person's "das" means it. */
  correction?: { path: string; title: string } | null
  /** Several entries marked in the tree: a message that says "diese" is about all of them. */
  marked?: { path: string; title: string }[]
}

/** One round: what the assistant called, and what the app answered to each call. */
export interface TrailStep {
  calls: { id: string; tool: string; input: Record<string, unknown> }[]
  /** `images`: pictures the assistant is shown with the answer (view_image); the request carries the newest ones only. */
  results: { id: string; text: string; image?: { mime: string; data: string } }[]
}

export interface AgentRequest {
  message: string
  /** The entry that is open, with its text as it is in the editor now (typed and not saved included). */
  entry: { path: string; id: string; text: string } | null
  /** All entities. */
  index: IndexEntry[]
  app: AppState
  /** The conversation so far (oldest first), so that "und der Teaser?" has something to refer to. */
  history: { role: 'user' | 'assistant'; text: string }[]
  /** The rounds of this answer so far. */
  trail: TrailStep[]
}

/**
 * What the assistant asks for. `entry` is an id or a path; without it the open entry is meant. The ones that are hard to take back or
 * that others see are only prepared: the person confirms them with a button.
 */
export type ToolCall = { id?: string } & (
  | { tool: 'say'; text: string }
  | { tool: 'clarify'; question: string; options: string[] }
  // looking things up: the answer goes back to the assistant
  | { tool: 'search'; query: string; type?: EntryType }
  | { tool: 'read_entry'; entry: string }
  | { tool: 'list_changes' }
  | { tool: 'read_submission'; number: number }
  // moving around
  | { tool: 'open_entry'; entry: string }
  | { tool: 'open_submission'; number: number }
  | { tool: 'show_own_work' }
  // what the Worker looked up itself (coordinates, the web): only kept in the trail; `seen`: the assistant has the answer already
  | { tool: 'lookup'; name: string; input: Record<string, unknown>; text: string; seen?: boolean }
  // changes that stay unsaved until "Fertig"; `patch` and `set_text` concern the open entry, `create_entry` opens the new one
  | { tool: 'patch'; field: string; value: unknown; old?: unknown; entry?: string; add?: boolean }
  | { tool: 'set_text'; role: string; value: string }
  | { tool: 'create_entry'; type: EntryType; name: string; parent?: string; holds?: string; fields?: Record<string, unknown>; kind?: string; subtype?: string; files?: string[]; top?: boolean }
  | { tool: 'attach_files'; files: string[]; entry?: string }
  | { tool: 'view_image'; entry?: string }
  | { tool: 'label_images'; entry?: string; facts?: string[] }
  | { tool: 'rewrite_texts'; field: 'title' | 'caption' | 'alt' | 'description'; instruction: string }
  | { tool: 'make_pictures'; parent?: string; group?: string; fields?: Record<string, unknown>; subtype?: string; facts?: string[] }
  | { tool: 'refine_correction'; note: string; all?: boolean; group?: boolean }
  | { tool: 'add_relation'; entry?: string; kind?: string; with?: string; period?: string; name?: string; note?: string }
  | { tool: 'rename_draft'; name: string }
  | { tool: 'make_news'; entry?: string; moved_from?: string }
  // asked about first
  | { tool: 'save' }
  | { tool: 'discard_unsaved' }
  | { tool: 'take_back'; entry: string }
  | { tool: 'delete_entry'; entry?: string }
  | { tool: 'merge_entries'; entry: string; into?: string }
  | { tool: 'rename_entry'; entry?: string; name: string }
  | { tool: 'add_context'; entry?: string; fact: string }
  | { tool: 'submit_draft' }
  | { tool: 'accept_submission'; number: number }
  | { tool: 'close_submission'; number: number }
  | { tool: 'comment_submission'; number: number; text: string }
)

/** What the form holds, and what the helper may fill (empty fields the person has not touched). `location`: coordinates from a map search. */
export interface AssistRequest {
  stage: 'fields' | 'location' | 'kind'
  type: EntryType | null
  data: Record<string, unknown>
  open: string[]
  index: IndexEntry[]
  /** A place that led to this entry: the map search looks around it first. */
  near?: { lat: number; lon: number }
}

/** What the helper says to enter, by field, and where a value comes from if it is not a reading of the name. */
export interface AssistAnswer {
  type?: EntryType
  fields: Record<string, unknown>
  source?: Record<string, string>
  /** For a place: the places above it, nearest first, up to one that exists (it has an `id`); the others are still to be made. */
  above?: { name: string; subtype: string; id?: string }[]
  /** What the Worker did to get there, in German, one line each (for the log). */
  notes?: string[]
}

/** What the helper that names pictures gets, and gives back (see the Worker's label.ts). */
export interface LabelRequest {
  title: string
  caption: string
  alt: string
  notes: string
  tags: string[]
  contexts: { title: string; topic: string; text: string }[]
  known: string[]
  /** The picture is one of a series (the pictures of the run): how many, and the titles of the ones proposed before. */
  series?: { total: number; titles: string[] }
  hint?: string
  description?: string
  date?: string
  /** What the object is (`image:photo`), and what it could be (key to name). */
  type?: string
  types?: Record<string, string>
  /** What is written on the picture, and whether a person compared it. */
  transcript?: { text: string; checked: boolean }
  /** All the other fields of the object, with the original file names. */
  object?: Record<string, unknown>
  image?: { mime: string; data: string }
  /** The buildings and things the picture could show, and small pictures that are known to show one of them. */
  candidates?: Candidate[]
  references?: { id: string; mime: string; data: string }[]
  /** Set for a content instead of a picture: the model writes its teaser and summary and proposes tags. */
  content?: { body: string; teaser: string; summary: string; topic: string; objects: { title: string; description?: string }[] }
}
/** A building or a thing that a picture could show: what the helper is told of it to recognize it. */
export interface Candidate {
  id: string
  name: string
  names?: string[]
  kind: string
  place?: string
  description?: string
  context?: string
  metres?: number
}
/** Whether a picture shows faces, or buildings, that somebody could name. */
export interface Recognizable {
  faces: boolean
  buildings: boolean
}
export interface LabelAnswer {
  /** The ids of the places and things the picture shows, in addition to those it names. */
  depicted?: string[]
  teaser?: string
  summary?: string
  description?: string
  date?: string
  type?: string
  recognizable?: Recognizable
  title?: string
  caption?: string
  alt?: string
  tags?: string[]
}

export interface Agent {
  /** Reads what is written on a picture (a JPEG in base64), once. */
  transcribe?(image: string, signal?: AbortSignal): Promise<Reading & { model: string }>
  /** Suggests the title, caption, alternative text and tags of a picture; stops (rejects) when `signal` is aborted. */
  label?(request: LabelRequest, signal?: AbortSignal): Promise<LabelAnswer>
  /** Makes the titles of a series that name one motif in different words say it the same way; returns only the ones that change. */
  unify?(request: { batch: { id: string; title: string }[]; earlier: string[] }, signal?: AbortSignal): Promise<{ id: string; title: string }[]>
  /** Changes one text field of several entries as asked (no pictures); returns only the texts that change. */
  rewrite?(request: { field: 'title' | 'caption' | 'alt' | 'description'; instruction: string; items: { id: string; text: string }[] }, signal?: AbortSignal): Promise<{ id: string; text: string }[]>
  /** Puts the missing articles and prepositions into sentences (nothing else changes); stops (rejects) when `signal` is aborted. */
  phrase?(texts: string[], signal?: AbortSignal): Promise<string[]>
  /** A picture of the file store, read by way of the server (the browser may not read it itself). */
  picture?(url: string): Promise<Blob | undefined>
  respond(request: AgentRequest): Promise<ToolCall[]>
  /** Fills in a form while it is typed; stops (rejects) when `signal` is aborted. */
  assist?(request: AssistRequest, signal?: AbortSignal): Promise<AssistAnswer>
  /** The version of the helper the Worker has and the model it was built with (nothing if it is too old to tell). */
  assistInfo?(): Promise<{ version?: number; model?: string } | undefined>
}

/** The version of the Worker's helper this app needs. */
export const ASSIST_VERSION_NEEDED = 5

const say = (text: string): ToolCall => ({ tool: 'say', text })

/**
 * The stand-in: understands a few things and says what it cannot do. "Anmerkung: ..." sets the note of the open entry,
 * "öffne X" opens the entry with that name, "speichern", "einreichen", "löschen" prepare those actions. `delay` is how long it
 * "thinks", in milliseconds.
 */
export class FakeAgent implements Agent {
  constructor(private delay = 400) {}

  #readings = 0
  async transcribe(): Promise<Reading & { model: string }> {
    await new Promise((resolve) => setTimeout(resolve, this.delay * 4))
    const word = this.#readings++ % 2 === 0 ? 'Cottbuser' : 'Cottbusser'
    return { text: `## Nachricht\nMittwoch\nHier zu Lande ist Alles mobil.\nDie ${word} sind hier.\n\n## Adresse\nFrau Stadtrat Floegel\naus [...]`, turn: 0, sideways: [], model: 'claude-opus-5-6' }
  }

  /** Knows only places named in the name: "Freiwillige Feuerwehr Schnackenburg" lies in Schnackenburg. */
  /** Takes the title of the first content that shows the picture, when its own is a number. */
  async label(request: LabelRequest): Promise<LabelAnswer> {
    if (request.content) return request.content.summary || !request.content.body ? {} : { summary: request.content.body.split(/(?<=[.!?])\s/)[0].slice(0, 300) }
    const first = request.contexts[0]?.title
    // A thing or a building is taken for shown when the title names it.
    const depicted = (request.candidates ?? []).filter((c) => request.title.includes(c.name) && !(request.object?.depicted as string[] | undefined)?.includes(c.id)).map((c) => c.id)
    return { ...(first && /^[\d\s-]*$/.test(request.title) ? { title: `${first}, Bild` } : {}), ...(depicted.length > 0 ? { depicted } : {}) }
  }

  async assist(request: AssistRequest): Promise<AssistAnswer> {
    if (this.delay > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(this.delay, 200)))
    const name = String(nameOf(request.data) ?? request.data.title ?? '').toLowerCase()
    const place = request.index.find((e) => e.type === 'place' && name.includes(e.name.toLowerCase()))
    return { fields: request.stage === 'fields' && place && request.open.includes('place') ? { place: [place.id] } : {} }
  }

  async respond(request: AgentRequest): Promise<ToolCall[]> {
    if (this.delay > 0) await new Promise((resolve) => setTimeout(resolve, this.delay))
    const message = request.message.trim()
    const lower = message.toLowerCase()

    const open = /^(?:öffne|oeffne|zeig(?:e)?)\s+(?:mir\s+)?(?:den |die |das )?(.+?)\.?$/i.exec(message)
    if (open) {
      const wanted = open[1].toLowerCase()
      const found = request.index.filter((e) => e.name.toLowerCase().includes(wanted) || e.id === wanted)
      if (found.length === 0) return [say(`Einen Eintrag „${open[1]}“ finde ich nicht.`)]
      if (found.length > 1) return [say(`Meinst du: ${found.slice(0, 5).map((e) => e.name).join(', ')}?`)]
      return [{ tool: 'open_entry', entry: found[0].id }]
    }
    if (/^(speichern|fertig)\.?$/.test(lower)) return [{ tool: 'save' }]
    if (/^einreichen\.?$/.test(lower)) return [{ tool: 'submit_draft' }]
    if (/^(löschen|lösche (den|diesen) eintrag)\.?$/.test(lower)) return [{ tool: 'delete_entry' }]

    if (!request.entry) return [say('Öffne zuerst einen Eintrag („öffne Gummern“), dann helfe ich dir damit.')]
    const note = /^anmerkung:\s*(.+)$/is.exec(message)
    if (note) return [{ tool: 'patch', field: 'note', value: note[1].trim(), old: readValue(request.entry.text, 'note') }]
    return [say('Ich bin die Demo-KI und kann nur „Anmerkung: …“ eintragen, „öffne …“, „speichern“, „einreichen“ und „löschen“. Die echte läuft über den Worker.')]
  }
}
