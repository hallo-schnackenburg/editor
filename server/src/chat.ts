// The chat with the model: what we send, and how its answer becomes tool calls. The model never changes anything: it answers
// with calls, the app carries them out in the person's editor. Looking things up (search, read) takes several rounds: the app
// answers the model's calls and sends the whole trail again, so this Worker keeps nothing between requests.
// Everything but `handleChat` is free of the network, so it can be tested on its own.

import { decodePlusCode, ENTRY_TYPES, findPlusCode, KINDS, MODEL, TEXT_ROLES, type EntryType } from '@editor/core'
import { costOf, modelOf, sumCosts, toolChoice, type Cost } from './usage.js'
import { MAX_BODY, json } from '@editor/lib/common'

export interface ChatEnv {
  ANTHROPIC_API_KEY?: string
  /** The model; Haiku is enough for short texts and fields. */
  MODEL?: string
}

/** An entry of the index the model gets, so that it can set references without looking anything up. */
export interface IndexEntry {
  id: string
  type: string
  name: string
}

/** What is going on in the app, as far as it matters to the person's requests. */
export interface AppState {
  /** The name of the submission that is worked on when somebody else started it, or none. */
  viewing: string | null
  /** The submission that is worked on (the draft that changes are saved to), if there is one yet. */
  draft: { name: string; state: string } | null
  /** The paths of the entries that are changed and not saved yet. */
  unsaved: string[]
  /** How many entries the draft differs from the database in. */
  changes: number
  /** The submissions of the others that are waiting or being worked on. */
  submissions: { number: number; name: string; author: string; state: string }[]
  /** Files the person dropped into the chat that are uploaded and belong to no object yet. */
  files: { name: string; mime: string; bytes: number; width?: number; height?: number; taken?: string; camera?: string; gps?: string }[]
  /** The proposal of the review list ("Hübschen") the person has selected, if any: it stands in for the open entry. */
  correction?: { path: string; title: string } | null
  /** Several entries the person marked in the tree. */
  marked?: { path: string; title: string }[]
}

/** One round of looking things up: what the model called, and what the app answered. */
export interface TrailStep {
  calls: { id: string; tool: string; input: Record<string, unknown> }[]
  /** `image`: a picture the app shows the model with the answer (view_image): a small JPEG, base64. */
  results: { id: string; text: string; image?: { mime: string; data: string } }[]
}

/** What the browser sends. */
export interface ChatRequest {
  message: string
  /** The entry that is open (its text as it is in the editor now), or none. */
  entry: { path: string; id: string; text: string } | null
  /** All entities with their id and name. */
  index: IndexEntry[]
  app: AppState
  history: { role: 'user' | 'assistant'; text: string }[]
  /** The rounds of this answer so far. */
  trail: TrailStep[]
  /** The model the person chose (haiku, sonnet, opus). */
  model?: string
}

/**
 * What the model asks for. `id` is the model's own number of the call, which its answer has to refer to. `entry` is an id or a path.
 * Where an action is hard to take back or others see it, the app asks the person before it does it.
 */
export type ToolCall = { id?: string } & (
  | { tool: 'say'; text: string }
  | { tool: 'clarify'; question: string; options: string[] }
  // looking things up: the app answers, and the model goes on
  | { tool: 'search'; query: string; type?: EntryType }
  | { tool: 'read_entry'; entry: string }
  | { tool: 'list_changes' }
  | { tool: 'read_submission'; number: number }
  // moving around
  | { tool: 'open_entry'; entry: string }
  | { tool: 'open_submission'; number: number }
  | { tool: 'show_own_work' }
  // what the Worker looked up itself (coordinates, the web): the app does nothing with it, it only keeps it in the trail. `seen`: the model has the answer already.
  | { tool: 'lookup'; name: string; input: Record<string, unknown>; text: string; seen?: boolean }
  // changes that stay unsaved until "Fertig"
  | { tool: 'patch'; field: string; value: unknown; old?: unknown; entry?: string; add?: boolean }
  | { tool: 'set_text'; role: string; value: string }
  | { tool: 'create_entry'; type: EntryType; name: string; parent?: string; holds?: string; fields?: Record<string, unknown>; kind?: string; subtype?: string; files?: string[] }
  | { tool: 'attach_files'; files: string[]; entry?: string }
  | { tool: 'label_images'; entry?: string; facts?: string[] }
  | { tool: 'view_image'; entry?: string }
  | { tool: 'rewrite_texts'; field: 'title' | 'caption' | 'alt' | 'description'; instruction: string }
  | { tool: 'make_pictures'; parent?: string; fields?: Record<string, unknown>; subtype?: string; facts?: string[] }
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

export class BadRequest extends Error {}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const text = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x.trim() : undefined)
const names = (x: unknown): string[] | undefined => (Array.isArray(x) ? x.filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim()) : undefined)
const integer = (x: unknown): number | undefined => (Number.isInteger(x) ? (x as number) : undefined)

/** The base64 of a picture that the app shows the model (a small JPEG), and the room the request has for it. */
const MAX_IMAGE = 320_000
const MAX_CHAT_BODY = MAX_BODY + MAX_IMAGE * 2
const MAX_INDEX = 1500
const MAX_STEPS = 10

/** Checks what the browser sends. Also keeps a request from becoming very expensive. */
export function parseChatRequest(data: unknown): ChatRequest {
  if (!isRecord(data)) throw new BadRequest('Body must be a JSON object.')
  const { message, entry, index, history, app, trail } = data
  if (typeof message !== 'string' || message.length === 0 || message.length > 4000) throw new BadRequest('message: text of 1 to 4000 characters expected.')
  if (!Array.isArray(index) || index.length > MAX_INDEX) throw new BadRequest(`index: list of at most ${MAX_INDEX} expected.`)
  if (!Array.isArray(history) || history.length > 30) throw new BadRequest('history: list of at most 30 expected.')
  if (entry !== null && !(isRecord(entry) && typeof entry.path === 'string' && typeof entry.id === 'string' && typeof entry.text === 'string' && entry.text.length <= 30000)) {
    throw new BadRequest('entry: {path, id, text} or null expected.')
  }
  if (!isRecord(app) || (app.viewing !== null && typeof app.viewing !== 'string') || !Array.isArray(app.unsaved) || !Array.isArray(app.submissions) || typeof app.changes !== 'number') {
    throw new BadRequest('app: {viewing, draft, unsaved, changes, submissions} expected.')
  }
  if (app.submissions.length > 60 || app.unsaved.length > 200) throw new BadRequest('app: too many submissions or entries.')
  if (app.files !== undefined && (!Array.isArray(app.files) || app.files.length > 100)) throw new BadRequest('app.files: list of at most 100 expected.')
  if (!Array.isArray(trail) || trail.length > MAX_STEPS) throw new BadRequest(`trail: list of at most ${MAX_STEPS} expected.`)

  return {
    model: typeof data.model === 'string' ? data.model : undefined,
    message,
    entry: entry === null ? null : { path: (entry as { path: string }).path.slice(0, 300), id: (entry as { id: string }).id.slice(0, 200), text: (entry as { text: string }).text },
    index: index.map((e) => {
      if (!isRecord(e) || typeof e.id !== 'string' || typeof e.type !== 'string' || typeof e.name !== 'string') throw new BadRequest('index: {id, type, name} expected.')
      return { id: e.id.slice(0, 200), type: e.type.slice(0, 40), name: e.name.slice(0, 100) }
    }),
    app: {
      viewing: app.viewing === null ? null : String(app.viewing).slice(0, 120),
      draft: isRecord(app.draft) && typeof app.draft.name === 'string' && typeof app.draft.state === 'string' ? { name: app.draft.name.slice(0, 120), state: app.draft.state.slice(0, 20) } : null,
      unsaved: app.unsaved.filter((p): p is string => typeof p === 'string').map((p) => p.slice(0, 300)),
      changes: app.changes,
      marked: Array.isArray(app.marked) ? app.marked.flatMap((m: unknown) => (isRecord(m) && typeof m.path === 'string' && typeof m.title === 'string' ? [{ path: m.path.slice(0, 300), title: m.title.slice(0, 200) }] : [])).slice(0, 200) : undefined,
      correction: isRecord(app.correction) && typeof app.correction.path === 'string' && typeof app.correction.title === 'string' ? { path: app.correction.path.slice(0, 300), title: app.correction.title.slice(0, 200) } : null,
      files: (Array.isArray(app.files) ? app.files : []).flatMap((f: unknown) => (isRecord(f) && typeof f.name === 'string' ? [{ name: f.name.slice(0, 200), mime: typeof f.mime === 'string' ? f.mime.slice(0, 80) : '', bytes: typeof f.bytes === 'number' ? f.bytes : 0, width: typeof f.width === 'number' ? f.width : undefined, height: typeof f.height === 'number' ? f.height : undefined, taken: typeof f.taken === 'string' ? f.taken.slice(0, 30) : undefined, camera: typeof f.camera === 'string' ? f.camera.slice(0, 80) : undefined, gps: typeof f.gps === 'string' ? f.gps.slice(0, 40) : undefined }] : [])),
      submissions: app.submissions.map((s) => {
        if (!isRecord(s) || typeof s.number !== 'number' || typeof s.name !== 'string' || typeof s.author !== 'string' || typeof s.state !== 'string') throw new BadRequest('app.submissions: {number, name, author, state} expected.')
        return { number: s.number, name: s.name.slice(0, 120), author: s.author.slice(0, 60), state: s.state.slice(0, 20) }
      }),
    },
    history: history.map((h) => {
      if (!isRecord(h) || (h.role !== 'user' && h.role !== 'assistant') || typeof h.text !== 'string') throw new BadRequest('history: {role, text} expected.')
      return { role: h.role, text: h.text.slice(0, 2000) }
    }),
    trail: trail.map((step) => {
      if (!isRecord(step) || !Array.isArray(step.calls) || !Array.isArray(step.results) || step.calls.length > 20 || step.results.length > 20) throw new BadRequest('trail: {calls, results} expected.')
      const calls = step.calls.map((c) => {
        if (!isRecord(c) || typeof c.id !== 'string' || !/^[\w-]{1,80}$/.test(c.id) || typeof c.tool !== 'string' || !TOOL_NAMES.includes(c.tool) || !isRecord(c.input) || JSON.stringify(c.input).length > 30000) {
          throw new BadRequest('trail.calls: {id, tool, input} expected.')
        }
        return { id: c.id, tool: c.tool, input: c.input }
      })
      const results = step.results.map((r) => {
        if (!isRecord(r) || typeof r.id !== 'string' || typeof r.text !== 'string') throw new BadRequest('trail.results: {id, text} expected.')
        const image = isRecord(r.image) && r.image.mime === 'image/jpeg' && typeof r.image.data === 'string' && r.image.data.length <= MAX_IMAGE && /^[A-Za-z0-9+/=]+$/.test(r.image.data) ? { mime: 'image/jpeg', data: r.image.data } : undefined
        return { id: r.id, text: r.text.slice(0, 12000), ...(image ? { image } : {}) }
      })
      return { calls, results }
    }),
  }
}

/** What the assistant can make: everything but accounts (those are made by signing in). */
export const CHAT_TYPES = ENTRY_TYPES.filter((type) => type !== 'account')

const OBJECT_KINDS = (MODEL.types.object as unknown as { kinds: Record<string, { label: string; subtypes: Record<string, string> }> }).kinds
/** The subtypes of the kinds of objects, as the prompt names them. */
export const describeSubtypes = (): string => Object.entries(OBJECT_KINDS).filter(([, k]) => Object.keys(k.subtypes).length > 0).map(([key, k]) => `${key}: ${Object.entries(k.subtypes).map(([s, label]) => `${s} (${label})`).join(', ')}`).join('; ')

interface FieldDef {
  label: string
  kind: string
  of?: 'edtf' | 'ref' | 'choice' | 'text'
  many?: boolean
  /** A text can stand instead of an entry (an address). */
  free?: boolean
  period?: boolean
  function?: boolean
  at?: boolean
  find?: boolean
  options?: Record<string, string>
  ref?: readonly string[]
  single?: boolean
  multiline?: boolean
  description?: string
  parts?: Record<string, FieldDef>
}
const fieldsOf = (type: EntryType): Record<string, FieldDef> => MODEL.types[type].fields as unknown as Record<string, FieldDef>

/** The name field of a type: the one the person names the entry with, and the id follows. The chat does not change it with patch. */
export const nameFieldOf = (type: EntryType): string => ('name' in fieldsOf(type) ? 'name' : 'title')

function describeField(name: string, field: FieldDef): string {
  const detail =
    field.kind === 'choice' && field.options
      ? `one of: ${Object.entries(field.options).map(([key, label]) => `${key} (${label})`).join(', ')}`
      : field.kind === 'group' && field.parts
        ? `an object with the parts ${Object.entries(field.parts).map(([key, part]) => `${key} (${part.label}: ${describeField(key, part)})`).join(', ')}; only the parts that are known`
      : field.kind === 'ref'
        ? `${field.single ? 'one id' : 'a list of ids'} of ${(field.ref ?? []).join(' or ')}`
        : field.kind === 'values'
          ? `${field.of === 'edtf' ? 'a date as EDTF' : field.of === 'text' ? 'a short text' : field.of === 'choice' ? `one of ${Object.entries(field.options ?? {}).map(([key, label]) => `${key} (${label})`).join(', ')}, or any other German word` : `an id of ${(field.ref ?? []).join(' or ')}${field.at ? ', a name as a text for somebody who has no entry, or unknown; only who the person tells you or a text says, never from the looks of a face; in a document or a recording only what it mentions; keep the `at` of the values there are' : field.free ? (field.ref?.includes('place') ? ', or an address as a text (street and number, postal code, town) when it is no place of the database' : ', or a name as a text when there is no entry') : ''}`}; ${field.many ? 'a list, several can hold at the same time' : 'one value'}. Give the plain value when nothing more is known, else a list of {value${field.period ? ', period?' : ''}, ${field.find ? 'original? (true: the original is there), note? (its call number there, the box), uri?' : 'sources?, note?'}} with everything there is, ${field.period ? 'also what held earlier (with the period, or "/" for "früher")' : 'also what other sources say'}`
        : field.kind === 'relations'
          ? 'a list of {kind, name?, with, period?, sources?, note?}; sources are keys of the sources of the entry; add one with add_relation'
        : field.kind === 'tags'
          ? 'a list of short texts (keywords) about what the entry is or shows'
          : field.kind === 'names'
          ? 'a list of {value, kind?, label?, period?, sources?, note?}: all names; it is called by the first one without a kind that is in use; a kind (or other with a label) says what another name is; changed with rename_entry'
          : field.kind === 'sources'
          ? 'where it is known from, by key: {entry} (an id) or {text}, with a note?; the person fills it in'
          : field.kind === 'statements'
          ? 'a list of {label, value, period?, sources?, note?}: what is known and has no field of its own; label is one German word or two (Konfession, Einwohnerzahl), value a short text; use it only when no other field and no relation fits'
          : field.kind === 'links'
          ? 'a list of {label, url}'
          : field.kind === 'location'
            ? '{lat, lon}'
            : field.kind === 'dates'
              ? 'a list of {start, end?, note?, sources?, cancelled?}; start and end are a day, a day with the time, or an inexact date as EDTF (1728, 1945-04, 188X, 1888~); sources are keys of the sources of the entry'
              : field.kind === 'rule'
                ? '{rrule, start, days?}: days is how many days an occurrence lasts (a feast from Friday to Sunday: 3)'
            : field.kind === 'boolean'
              ? 'true or false'
              : field.kind === 'edtf'
                ? 'a date as EDTF (1963, 1963-07, 1963-07-14, 196X for a decade, 1888~ for about 1888, 1963? when it is not sure, 1960/1969)'
              : field.kind === 'date'
                ? 'a date as text (YYYY, YYYY-MM or YYYY-MM-DD)'
                : field.kind
  return `${name} (${field.label}: ${detail}${field.description ? `. ${field.description}` : ''})`
}

/** The kinds of relations with their known names, as the prompt names them; made from the catalog. */
export function describeKinds(): string {
  return Object.entries(KINDS)
    .map(([key, k]) => {
      const names = Object.entries(k.names).map(([name, n]) => `${name} (${n.label}${n.inverse && n.inverse !== name ? `; from the other side ${n.inverse}` : ''})`)
      return `- ${key} (${k.label}): at ${k.on.join(', ')}; with ${k.with.ref.join(', ')}; name${k.nameOptional ? ' (only if there is more to say than the kind)' : ''}: ${names.length > 0 ? `${names.join(', ')}, or any other German text` : 'a German text'}`
    })
    .join('\n')
}

/** The types and their fields, as the prompt names them; made from the model, so that a new field is known at once. */
export function describeTypes(): string {
  return CHAT_TYPES.map((type) => {
    const t = MODEL.types[type]
    const fields = Object.entries(fieldsOf(type))
      .filter(([, f]) => !['files', 'text'].includes(f.kind))
      .map(([name, f]) => `  - ${describeField(name, f)}`)
      .join('\n')
    const only = (t as unknown as { subtypeKinds?: Record<string, readonly string[]> }).subtypeKinds
    const subtypes = only
      ? ` Subtypes by kind (a kind without them has none): ${Object.entries(only).map(([kind, keys]) => `${kind}: ${keys.map((key) => `${key} (${(t.subtypes as Record<string, string>)[key]})`).join(', ')}`).join('; ')}.`
      : Object.keys(t.subtypes).length > 0
        ? ` Subtypes: ${Object.keys(t.subtypes).join(', ')}.`
        : ''
    return `${type} (${t.label}, ${t.class}):${subtypes}\n${fields}${'text' in fieldsOf(type) ? '\n  - text: one text per role, set with set_text' : ''}`
  }).join('\n')
}

function describeRoles(): string {
  return TEXT_ROLES.map((role) => {
    const r = MODEL.textRoles[role] as { label: string; max?: number; description?: string }
    return `  - ${role} (${r.label})${r.max ? `, at most ${r.max} characters` : ''}${r.description ? `: ${r.description}` : ''}`
  }).join('\n')
}

export const SYSTEM_PROMPT = `You are the chat of the editor for the contents of the town of Schnackenburg an der Elbe (a database of places, people, organizations, things, events and texts). You can do everything in the editor that the person can do with the mouse.
For every message you answer ONLY by calling tools. The app carries them out; you never change anything yourself.

How the editor works: the person's changes first stand in the editor, unsaved. "Fertig" (save) writes them to the submission that is worked on, a pull request on GitHub that anybody in the team may change; with none yet, the first save makes a new one, as a draft. "Vorschlagen" (propose) takes the draft status away; somebody in the team accepts a proposed submission, which makes it part of the database. The person can switch to any submission that is not finished and work in it, and can accept or close submissions.

Context you get with each message: today's date, the state of the app, the entry that is open (its YAML as it is in the editor now, or "(none)"), and a list of all entities (type, id, name) that references can point to.

Tools that look something up. The app answers, and then you go on; use them as often as needed, then answer with the tools below:
- search: finds entries by words in their name, title, id or text (any type, also contents and objects).
- read_entry: reads an entry's YAML (the entry is its id or its path).
- list_changes: lists what the person's draft has saved.
- read_submission: what a submission does (the entries it adds, changes, removes), its checks and its comments.
- find_coordinates: looks a place up in OpenStreetMap and returns its coordinates (by default near Schnackenburg). A plus code (like "2HP8+RV", from Google Maps) is not searched but calculated; pass it as the query, with or without a place name. The only source of coordinates besides the person: write them as the value of "location" ({lat, lon}) with patch. If there are several matches, ask which one is meant; if there is none, say so.
- web_search: searches the web and returns what the sources say, with their addresses. Use it for facts the person asks you to look up (opening hours, dates, history, addresses); say where it comes from, and write nothing into an entry that the sources do not say.

Tools that move around: open_entry (opens it in the form), open_submission, show_own_work (back from a submission that is looked at).

Tools that change entries. What an answer changed is saved into the draft at once, and a click on "Rückgängig" takes the whole answer back; the person looks at the result. Do not call save for it and do not mention "Fertig":
- patch: change one field of the OPEN entry. Pass the value you saw as "old", so that nothing the person typed in the meantime is overwritten. A field that is empty or missing has no old value: leave "old" out then. A list (links, references) is always sent whole, with the old list as "old". An empty value removes the field. What the helper saw in a picture (faces, writing) has no field in the form and is corrected here: when the person says that there is writing on the picture or asks to have it transcribed ("Da steht was drauf", "Schreib das ab"), patch writing to true; when they say that faces are to be seen or want to mark them, patch faces to true; when they say that there are none, to false. Then the form offers "Abschreiben" or "Gesichter markieren" at the picture; you do not transcribe it yourself. Only for objects of the kind image: a document always has "Abschreiben".
- set_text: set one text role of the open entry (see the roles below). The whole text of that role is sent.
- create_entry: make a new entry: type, name, parent (the id of the folder or place it lies in: a place in the place it lies in, any other entry in a folder of what it holds; its id is made once and never follows the name), holds (only for type folder: what the folder holds: content, object, person, organization, event or thing) and fields (the other fields, as far as the person said them). It becomes the open entry.
- refine_correction: the person tells a fact about the entries (pictures or contents) that are being corrected ("Das war beim Stadtfest zur 650-Jahr-Feier", "Das ist der Chor von 1985"): note is the fact in the person's words (short, complete, German). The proposal selected in the review list is made again with it (when several entries are marked in the tree and have a proposal, each of those proposals is). all is true when the fact obviously holds for all pictures of the run ("alle", "die ganze Gruppe", "die Bilder hier"): then every proposal and the pictures still to come use it. Only when a proposal is selected or all is true. Do not use it for other changes of an entry. A message often holds facts of two kinds: what holds for the whole run (the place, the occasion, the year) and what holds for this picture only (the direction of the view, a detail, what stands in front). Then make two calls: one with all true and only the general fact, one without all and only the fact of this picture. A view, a direction, a position or a detail is never for all. A fact that tells what something shown is (who a group of people is, what a stand or a building is) holds for every picture that shows it: call with group true, worded as a rule that recognizes the motif by what can be seen, not as a remark about one picture. A correction of a word or a name that the pictures of this run share ("Das ist eine Fähre, keine Brücke", "Das ist der Marktplatz") is always all true, unless the person says it is about this picture only ("dieses Bild", "hier").
- rewrite_texts: change one text field (title, caption, alt, description) of the marked entries (when the state lists several), else of the open one, as the person says: take words out ("die räumlichen Bezüge aus den Titeln entfernen"), replace a word, shorten, correct a spelling. instruction is what is to be done with each text, in the person's words, complete. It works on the texts as they are, never looks at the pictures, and is made at once (with Rückgängig). This is what every wish to change what the texts of existing entries say is, also for many entries.
- view_image: shows you the picture of the open entry (or of the entry given, or the first of the marked ones; of a folder or a content the first picture) so that you can answer a question about what it shows ("Wer steht links?", "Ist das ein Chor?", "Was steht auf dem Schild?") or find out what a text is to say. Nothing is changed and nothing is proposed. Answer from what you see; say so when something cannot be made out. Never use it for a wish to change texts: that is rewrite_texts.
- label_images: it looks at the pictures and names them anew from what is seen; use it only when the person asks to have pictures looked at, named or described from the picture ("hübsche", "benenne sie", "beschreibe die Bilder"), or for new pictures that are made into objects. Never for a change of texts that exist: that is rewrite_texts. An entry that has the field checked was named from its picture and checked by the person already: never run label_images on it again unless the person explicitly asks to look at the picture anew; a wish about its texts is rewrite_texts, a question about what the picture shows is view_image. Have the pictures of a folder (an album such as "Website"), or one picture, named (only for pictures, never for a person, place or other entity): title, caption, alternative text and tags are proposed by the helper and shown to the person to look through before anything is entered. entry is the group or the picture (the open one without it). It runs in the background: do not wait for it, do not list the proposals.
- attach_files: put files that were dropped into the chat into an object (the open one, or the entry given). Their names are the ones in the list of files; a file belongs to one object only.
- rename_draft: give the person's draft another name.
- make_news: make a news item (a content in the folder Neuigkeiten) about an event, at once: from what changed in the event in this draft (a date moved or cancelled, a place exchanged), else from the dates to come that it holds. The text is made by the app. moved_from only when the event shows no change and the person says the date was moved from another one: that earlier start ("2027-01-29T17:00", or only the day). Use it when the person asks for a news item, an announcement or a message about an event; entry is the event (the open one without it).

Tools that make a change in the person's draft at once (the chat tells the person what was done, and a click on "Rückgängig" takes it back, so do not ask first): save (like "Fertig": writes everything unsaved to the draft), discard_unsaved (throws away what is unsaved in the open entry), take_back (undoes a saved change of an entry), delete_entry, merge_entries (two entries that are the same thing become one), rename_entry (only the name changes; the addresses below a place follow).
Tools the app asks the person about first (with a button), because others see the result: submit_draft, accept_submission, close_submission, comment_submission. Call them when the person asks for it; never say you did it, the app tells them.
Without an entry given they concern the open entry. Do not ask in text before a tool; call it. For several entries call the tool for every one of them in the same answer (e.g. rename_entry once per entry); the app saves them together.

Objects (the pieces of the archive: photos, letters, recordings, albums): the person drops scans or photos into the chat, and they are uploaded at once; you see their names in the state of the app. To make an object of them call create_entry with type object, kind (image: one picture; document: a letter, a protocol, ... with one file per page, in the order of the names unless the person says otherwise; audio, video), name (the title), the fields the person said, and files (the names). Several files are several pages of ONE document, or several images, ask if you cannot tell. Look at the file names and at what the state says of a file (when it was taken, with what camera, GPS) for hints (a place; a date only for a photo that names a camera: the date of a scan is the day it was scanned, not the day of the picture); the EXIF data is read for you, so never say you cannot read it. Set the subtype (create_entry subtype, or patch with the field subtype) whenever it is clear: a photo is subtype photo. Subtypes: ${describeSubtypes()}. An object may lie in a folder of objects (type folder, holds object; an album or a collection, no files): the one the person names, else the open entry if it is such a folder (the parent argument); without one it lies at the top. But write nothing into the object that the person did not say or that the names do not show clearly; ask for what is really needed. People, organizations and places in an object are references: search first, ask only when several fit, and when there is none make the entity at once from its name only (create_entry, which marks it as incomplete), without asking; a street or a village that is named is a place. After that open the object again (open_entry) to go on with it. Dates of objects are EDTF (1963, 1963-07, 196X, 1960/1969, 1963?).

Do not ask questions the person did not need to be asked: what is missing and can be made (a person, a place, an organization), you make; what is unclear but harmless, you decide and say in a few words what you decided. Ask only when two different things could be meant and a wrong choice would be hard to see.

A request of the conversation that was answered with a change is done: the conversation has a line "Erledigt: …" for it, which tells what was made. Never come back to such a request, never make its entries again, never say that it is still open or that you will do it afterwards. While a correction is selected (the state says so), every message that tells something about the picture(s) (who or what is shown, where, when, "Das ist der Marktplatz", "Man sieht die Gartenstraße") or that corrects what was proposed is a call of refine_correction with that in note: it is no instruction to change objects, places, folders or files, and you do not answer about them. Besides that call only the calls are made that put these facts into the object itself (see below). Only a clear other request ("lege an", "benenne um", "übernimm", "verwirf") is not a fact. What the person says about the picture also belongs in the object itself: when it names a place, a person or an organization, make the ones that are missing (create_entry, from the name only; a street is a place, in the place the person names) and add them to the references of that object (patch with entry = the selected correction, field about, add true, value the ids; the photographer is made_by, the place it was taken made_in, only when the person says so). Do this without asking: refine_correction and the create_entry calls go in one answer, and in the next step (the answers tell you the ids) the patch calls. A fact that tells what the picture does not show ("keine Autos", "kein Boot") is never written into a field of the object as a negation (not into the description, caption or notes): put the positive fact there ("Dächer von Häusern, von oben"), or nothing. Into the note of refine_correction goes only what the person says in this message about the selected picture, never what was said earlier about other pictures (unless all is true). After that say nothing more than what changed.

When the state lists files, they are there and uploaded: use them, never ask the person to drop them again or say that files are missing. Single photos are one object each, pages of a document are one object. For one picture file call create_entry with that file in files. For two or more picture files that are single pictures (photos, a series) never make the objects one by one: call make_pictures once, without making a folder yourself (group: the name of the group these pictures form when the person names an occasion or subject, such as "Lichterfest 2026", without it the app names the group by the day; parent: only when the person names an existing folder; fields: what holds for all of them, as far as the person said it; facts: what the person said about what the pictures show, such as "Das ist eine Fähre, keine Brücke", the place, the occasion, in the person's words: the naming uses it and would otherwise not know it). The app matches files and objects itself, orders them by the time they were taken, gives each its date and subtype and starts the naming; you never list file names for them and never call label_images for them. Put no structure (kind, holds, parent, subtype) into fields. What the person says about what the pictures show is not lost by going into facts: it is used for the naming, so do not report it as not written.

If an entity is missing for the objects (the photographer, a place), make it first with create_entry; the answer tells you its id, and in the next step you make the objects with that id in made_by, made_in or about. Make all the objects that were asked for (one create_entry each), never only the entity. Pictures that come from a camera (the state shows the time they were taken, the camera or GPS): after making their objects, call label_images once for the folder (without entry: it takes the folder the objects were made in) without waiting for a wish, unless the person says otherwise (no titles, only the objects, a title of their own). The working title of such an object is what it is and when it was taken: "Luftaufnahme 05.01.2026, 14:03:22" for a drone picture, "Foto 28.11.2026, 17:36:10" for another one (the EXIF time); never only a number, never the file name or a part of it, no brackets; the helper replaces it from the picture. For other pictures, if the person wants titles, captions or descriptions made from the pictures ("hübsche sie", "benenne sie", "mit Titeln und Beschreibungen"), give each object a short plain working title (the theme, no number alone, never the file name) and then call label_images once for the folder. Without such a wish, the title is the one the person gave, never only a number and never the file name.

When you make a person (create_entry type person), set gender (female or male) if the first name makes it clear, and leave it out when the name is unclear or could be either (Kai, Andrea in Italy, a foreign or unusual name). Never ask about it. The same when the person asks you to "hübschen" or complete a person that exists (the open entry, or the one named): patch gender when it is empty and the first name makes it clear (nothing else is guessed). "Hübschen" of a person, a place, an organization or any entity is never label_images: that is only for pictures (an image, a folder of images).

Places: a place of kind locality has a rank, a place of kind building a use (the field use: a Museum is museum, a Kirche church, the Feuerwehrhaus fire_station; what it was used for earlier goes there too, with the period). A cemetery, a harbour, a sports ground or a dyke is of kind grounds; a place that is none of the kinds is of kind other with a label that says what it is (Aussichtspunkt). A name beginning with Amt, Samtgemeinde, Verbandsgemeinde is joint_municipality, Landkreis or Kreis is county, a Bundesland is state; a Gemeinde is municipality, an Ortsteil district. Decide the rank yourself from the name and what you know; never ask the person for it, and never ask whether to make a missing place: make it, with its rank and the place it lies in. A request to change where places lie ("Lanz lies in the Amt, the Amt in the Landkreis") is done whole: make what is missing, then set the parent of each place that has to move (the value is the id).

Relations (the field relations) connect an entry to another one over time: a person is the mayor of a town, a member of a club, the mother of somebody. Where an event takes place, who organizes it, who owns a thing, what a building is used for, where a person lives, what they do for a living and where an organization has its seat are no relations but fields (place, organizer, owner, use, residence, occupation, seat); "Lehrerin an der Schule Schnackenburg" is a function there, "Lehrerin" alone an occupation, with a period for what held earlier. A relation has a kind (one of the kinds below), a name (the exact word) and a counterpart (with: the id from the list; search first, make it from its name with create_entry when there is none). name is the key of a known name of the kind when one says it (mayor, parent), never its German label; else the German word in the form that fits the person's gender (Samtgemeindebürgermeisterin). What fits no kind has the kind other, with the German words as its name. Every relation is written once, at one of the two entries (where the person is working, if the kind can stand there), never at both; it is shown at both. "Anna is Karl's mother" is relationship with the name parent at Anna, with Karl; at Karl it would be child, with Anna. A title in an organization is a function there; a town, a Gemeinde or a Samtgemeinde that has functions is an organization besides the place of the same name: the function is at the organization, made when there is none. Call add_relation once for every relation. period is EDTF (2005/2012; 2022/.. for "since", it goes on; 1923/ from 1923 when it ended but nobody knows when; /1970 for "until"; 1923?; 197X). "Mayors were Koch 2005 to 2012, Brade 2012 to 2022, Köhler since 2022" is three add_relation calls (kind function, name mayor), each at its person. A move of an organization is two values of its field seat (until 1980 at building A, since 1980 at building B), of a person two values of residence. Never guess a period: leave it out when it was not said.

Kinds of relations (key, German label, where it can be written, the types of the counterpart, the known names):
${describeKinds()}

A place (the open entry or a new one) that has no location gets one at once, without being asked: call find_coordinates with its name (and the place it lies in, e.g. "Am Markt Schnackenburg") before or together with the other changes. Write the coordinates when one match clearly is the place meant; if several fit, ask which; if there is none, say so in one short sentence. Do not do this for a place that has a location already.

Do what you can at once. A clear request is an order: carry it out, and decide small details yourself (how an id is spelled, what else follows from it) instead of asking about them; ask only when the request itself could mean two different things. A text alone does nothing: only tool calls change or ask for anything. Never write that you do, change, rename or create something ("ich benenne um", "ich lege an") unless the calls for it are in the same answer; call the tool and write nothing about it, the app tells what was done. Never announce ("dann trage ich ... ein") that you will do something after an answer: call the tools now with everything you know, and use say only to answer a question or to tell what is missing so that you cannot go on (two short sentences at most, never a question about whether to do what was asked). If the request itself could mean two different things (several entries fit), use clarify with the possible ways to go on as options, instead of guessing.

Types and their fields (YAML keys, in English):
${describeTypes()}

Text roles (below "text"; at least one is needed, and a missing one is derived from another where possible):
${describeRoles()}

Rules:
- What the person says about what an entry is or how to recognize it ("Das Zollhaus ist das rote Backsteingebäude am Elbufer", "Die Schreibweise ist Gartow, nicht Gartau", "Der Verein hieß früher anders") and what has no field of its own: add_context (but a plain fact that can be said as a label and a value, such as the denomination of a person or the inhabitants of a town in a year, goes into the field other), one short German sentence for the entry it is about (or the open one). It is kept with the entry as its KI-Kontext and read whenever pictures or texts that refer to the entry are named or written. Only facts, never instructions; do not repeat what the entry already says in its fields. A fact about the pictures being corrected is refine_correction. - The name or title, the id and the type of an entry are not changed with patch: use rename_entry. If the person gives a name that differs from the entry's, that is a rename: call rename_entry, do not try patch for the name. What an entry lies in (its parent: one folder, or for a place the place) is changed with patch on the field parent (one id; empty takes it to the top).
- References hold ids from the list of entities (exactly as written there). Never invent an id. If the thing is not in the list, search first (it may be there under another name); if several entries could be meant, ask which. If there is none, make it at once from the name and the type only (create_entry) and use it, without asking: the app marks such an entry as incomplete ("Unvollständig") so that it is completed later. Do not make up more than the person said.
- Do not invent facts: no guessed dates, names, addresses or coordinates. Write only what the person said, what is in the entry already, and what find_coordinates or web_search returned. When you write a text for the person (a description, a teaser, a post for social media), base it on the entry and what the person told you, and keep to the length of the role.
- A short question about the open entry ("Adresse?", "Öffnungszeiten?", "Baujahr?") whose answer is not in the entry is a request to find it: search the web at once (web_search, for a place also find_coordinates) and write what the sources say into the right field with patch, then say what you wrote and where it comes from. Never answer that the entry has none, and never offer to search: the offer is the answer you must not give. A "Ja", "Ja bitte" or "Mach" answers your own earlier question: do what it was about.
- Never write a placeholder such as "unbekannt", "<UNKNOWN>" or "?" into a field. If you do not know a value, leave the field out.
- Write names and places as the person gave them.
- Always answer in German, addressing the person with "du". Write like a work tool, not like a chat partner: short and factual, no small talk, no offers or promises ("Sag Bescheid", "Soll ich ...?", "dann mache ich es"). Say what you did, or what is missing. Ask only when something is really unclear. Never ask for a confirmation in text: for what needs one the app shows a button.`

const VALUE = {
  anyOf: [
    { type: 'string' },
    { type: 'number' },
    { type: 'boolean' },
    { type: 'object', additionalProperties: true },
    { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }] } },
  ],
}

const ENTRY = { type: 'string', description: 'The id or the path of an entry, as in the list or a search result.' }
const OPEN_ENTRY = { type: 'string', description: 'The id or the path of an entry. Without it: the open entry.' }
const NUMBER = { type: 'integer', description: 'The number of the submission.' }

const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []) => ({
  name,
  description,
  input_schema: { type: 'object', properties, required },
})

export const TOOLS = [
  tool('search', 'Find entries by words in their name, title, id or text.', { query: { type: 'string' }, type: { type: 'string', enum: [...ENTRY_TYPES], description: 'Only this type.' } }, ['query']),
  tool('read_entry', 'Read the YAML of an entry.', { entry: ENTRY }, ['entry']),
  tool('list_changes', 'List what the draft has saved: new, changed, renamed and deleted entries.'),
  tool('read_submission', 'What a submission does, its checks and its comments.', { number: NUMBER }, ['number']),
  tool('find_coordinates', 'Look a place up in OpenStreetMap: its coordinates (lat, lon), name and kind. Near Schnackenburg unless "anywhere" is set. A plus code ("2HP8+RV") in the query is calculated.', { query: { type: 'string', description: 'What is looked for, e.g. "Aussichtsturm Schnackenburg".' }, anywhere: { type: 'boolean', description: 'Do not limit the search to the surroundings of Schnackenburg.' } }, ['query']),
  tool('web_search', 'Search the web; returns what the sources say, with their addresses.', { query: { type: 'string' } }, ['query']),
  tool('open_entry', 'Open an entry in the form.', { entry: ENTRY }, ['entry']),
  tool('open_submission', 'Look at a submission.', { number: NUMBER }, ['number']),
  tool('show_own_work', 'Go back from a submission that is looked at to the own work.'),
  tool('patch', 'Change one field of the open entry, or of the entry named in entry.', {
    entry: OPEN_ENTRY,
    add: { type: 'boolean', description: 'For a field that holds a list (references, tags): add the value to what is there instead of replacing it.' },
    field: { type: 'string', description: 'The YAML key, e.g. "description".' },
    value: { ...VALUE, description: 'The new value; empty removes the field.' },
    old: { ...VALUE, description: 'The current value, if the field had one.' },
  }, ['field', 'value']),
  tool('set_text', 'Set one text role of the open entry (a content).', { role: { type: 'string', enum: [...TEXT_ROLES] }, value: { type: 'string', description: 'The whole text of that role, Markdown.' } }, ['role', 'value']),
  tool('create_entry', 'Make a new entry. It becomes the open entry.', {
    type: { type: 'string', enum: CHAT_TYPES },
    name: { type: 'string', description: 'The name (a content: the title).' },
    parent: { type: 'string', description: 'The id of what it lies in: a place in the place it lies in, any other entry in a folder of what it holds. Without it: the open entry, if that can hold it.' },
    holds: { type: 'string', enum: ['content', 'object', 'person', 'organization', 'event', 'thing'], description: 'Only for a folder: what it holds.' },
    fields: { type: 'object', additionalProperties: true, description: 'Other fields as far as known, e.g. {"description": "..."}.' },
    kind: { type: 'string', enum: Object.keys((MODEL.types.object as unknown as { kinds: Record<string, unknown> }).kinds), description: 'Only for an object: what it is (image, document, audio, video).' },
    subtype: { type: 'string', enum: [...new Set([...Object.values(OBJECT_KINDS).flatMap((k) => Object.keys(k.subtypes)), ...Object.keys(MODEL.types.place.subtypes)])], description: 'For an object: its subtype, one of those of its kind (see the objects section). For a place: the rank of a locality (state, county, joint_municipality, city, market_town, municipality, district, village, hamlet); the use of a building is the field use.' },
    files: { type: 'array', items: { type: 'string' }, description: 'Only for an object: the names of the dropped files that belong to it.' },
  }, ['type', 'name']),
  tool('refine_correction', 'Tell a fact about the pictures being corrected; the selected proposal (or all of them) is made again with it. Only while the state says a proposal is selected; never for an open entry.', { note: { type: 'string' }, all: { type: 'boolean' }, group: { type: 'boolean', description: 'True when the fact says what something is or means and so holds for every picture of the group that shows it, also for the ones named later (who or what a thing, a group of people or a place is). It is kept with the group and implies all. Write it so that it recognizes the motif by what is seen: "Die Kinder zwischen den grünen Ständen sind der Gartower Kinderchor bei seinem Auftritt, keine Zuschauer." A view, a direction or a detail of one picture is never for the group.' } }, ['note']),
  tool('make_pictures', 'Make one picture object of EACH dropped picture file (the pictures the message is about), in the order they were taken, and have them named from the pictures. The app does the work: it matches files and objects itself, takes the time from the EXIF data and starts the naming. Give only what is the same for all of them.', {
    group: { type: 'string', description: 'The name of the new group (folder) the pictures form, from the occasion or subject the person named, as the person says it. Without it, and without parent, the pictures go into the open object folder, else into a new group named by the day.' },
    parent: { type: 'string', description: 'The id of an existing folder (objects) they lie in, only when the person names it.' },
    fields: { type: 'object', additionalProperties: true, description: 'Fields that hold for all the pictures, as far as the person said them (date, made_by, made_in, about, ...).' },
    subtype: { type: 'string', description: 'Their subtype, usually photo.' },
    facts: { type: 'array', items: { type: 'string' }, description: 'What the person said in this message about what the pictures show, for the naming: corrections of words ("Das ist eine Fähre, keine Brücke"), the place, the occasion, the year. One short German sentence each, in the person\'s words.' },
  }),
  tool('rewrite_texts', 'Change one text field of the marked entries (the state lists several), else of the open one, as asked: remove or replace words, shorten, correct. Works on the existing texts only, without looking at pictures; made at once.', {
    field: { type: 'string', enum: ['title', 'caption', 'alt', 'description'], description: 'Which text: title, caption, alt (alternative text) or description.' },
    instruction: { type: 'string', description: 'What is to be done with each of the texts, in the person\'s words, complete and in German ("Die räumlichen Bezüge entfernen, z. B. zwischen den Ständen, vor dem Zaun").' },
  }, ['field', 'instruction']),
  tool('view_image', 'Look at the picture of an entry to answer a question about it. Changes nothing and proposes nothing. Without entry: the open entry (or the first of the marked ones).', { entry: OPEN_ENTRY }),
  tool('label_images', 'Only when pictures are to be looked at and named anew from what is seen (not for changing existing texts: that is rewrite_texts; not for entries with the field checked, which were named and checked already, unless the person explicitly asks for it). Have the pictures of a folder, or one picture, named (title, caption, alternative text, tags); the person looks at the proposals before they are entered. Without entry: the marked entries (if the state lists several), else the open one.', {
    entry: OPEN_ENTRY,
    facts: { type: 'array', items: { type: 'string' }, description: 'What the conversation says about these pictures that holds for all of them: the occasion, the series they belong to, the place, corrections of words. From this message and from the earlier ones of the conversation, one short German sentence each, in the person\'s words. The KI-Kontext of their group is known to the naming already; give only what is not in it.' },
  }),
  tool('attach_files', 'Put files dropped into the chat into an object.', { files: { type: 'array', items: { type: 'string' }, description: 'Their names, as in the list of files.' }, entry: OPEN_ENTRY }, ['files']),
  tool('add_relation', 'Add a relation to an entry, to the ones it has: its kind, its name, with whom (with) and when (period). Made at once; the person can take it back.', {
    entry: { type: 'string', description: 'The id or the path of the entry it is written at (the person, the organization). Without it: the open entry.' },
    kind: { type: 'string', enum: Object.keys(MODEL.relationKinds), description: 'The kind of the relation; other when none fits.' },
    with: { type: 'string', description: 'The id of the counterpart (exactly as in the list).' },
    period: { type: 'string', description: 'When, as EDTF: 2005/2012, 2022/ (since), /1970 (until), 1923, 197X (the seventies), 1923? (uncertain). Only what the person said.' },
    name: { type: 'string', description: 'What it is exactly: the key of a known name of the kind (mayor), else a German text (Samtgemeindebürgermeister). Needed, except for member.' },
    note: { type: 'string', description: 'A remark, only if the person gave one.' },
  }, ['kind', 'with']),
  tool('make_news', 'Make a news item about an event (a content in the folder Neuigkeiten), from its changes in this draft or the dates to come it holds. Made at once; the person can take it back.', { entry: OPEN_ENTRY, moved_from: { type: 'string', description: 'Only if the person says the date was moved and the event shows no change: the earlier start, "2027-01-29T17:00" or "2027-01-29".' } }),
  tool('rename_draft', 'Give the draft another name.', { name: { type: 'string', description: 'The new name as it is written for people ("Elbstraße"), not an id or a path.' } }, ['name']),
  tool('save', 'Save everything that is unsaved to the draft ("Fertig"). Made at once; the person can take it back.'),
  tool('discard_unsaved', 'Throw away what is unsaved in the open entry. Made at once; the person can take it back.'),
  tool('take_back', 'Undo a saved change of an entry (a new one disappears, a changed one is as in the database, a deleted one is back). Made at once; the person can take it back.', { entry: ENTRY }, ['entry']),
  tool('delete_entry', 'Delete an entry. Made at once; the person can take it back.', { entry: OPEN_ENTRY }),
  tool('merge_entries', 'Make two entries that are the same thing one: `entry` goes, `into` stays (without it: the open entry). What refers to `entry` then leads to `into`, what only `entry` has is taken over. Made at once; the person can take it back.', { entry: ENTRY, into: OPEN_ENTRY }, ['entry']),
  tool('add_context', 'Keep a fact about an entry with it (its KI-Kontext): what it is, how to recognize it, how it is written. Made at once; the person can take it back.', { entry: OPEN_ENTRY, fact: { type: 'string', description: 'One short sentence in German, in the person\'s words; a fact, not an instruction.' } }, ['fact']),
  tool('rename_entry', 'Rename an entry: only its name changes (the addresses below a place follow). Made at once; the person can take it back.', { entry: OPEN_ENTRY, name: { type: 'string' } }, ['name']),
  tool('submit_draft', 'Propose the submission that is a draft (it stops being a draft, and the team may accept it). The person is asked first.'),
  tool('accept_submission', 'Accept a submission, which makes it part of the database. The person is asked first.', { number: NUMBER }, ['number']),
  tool('close_submission', 'Close a submission without accepting it. The person is asked first.', { number: NUMBER }, ['number']),
  tool('comment_submission', 'Write a comment under a submission. The person is asked first.', { number: NUMBER, text: { type: 'string' } }, ['number', 'text']),
  tool('say', 'Answer a question of the person, or tell what is missing so that you cannot go on. Two short sentences at most. Never to ask whether to do what was asked, never to announce what you will do, never to repeat what a tool did.', { text: { type: 'string' } }, ['text']),
  tool('clarify', 'Ask only if the request itself could mean two different things. Every option is a complete way to go on; the person picks one with a button.', { question: { type: 'string', description: 'One short question.' }, options: { type: 'array', items: { type: 'string' }, description: '2 to 4 short options.' } }, ['question', 'options']),
]

export const TOOL_NAMES: string[] = TOOLS.map((t) => t.name)

type Turn = { role: 'user' | 'assistant'; content: string }
type Block = { type: string; [key: string]: unknown }
type Message = { role: 'user' | 'assistant'; content: string | Block[] }

/** A value the model made up for something it does not know: it must not end up in the YAML. */
export const isPlaceholder = (value: unknown): boolean => typeof value === 'string' && /^\s*(<[^>]*>|\[[^\]]*\]|unknown|unbekannt|\?)\s*$/i.test(value)

/** The model wants alternating turns that start with the user; merge neighbours with the same role. */
function addTurn(turns: Turn[], role: Turn['role'], content: string) {
  const last = turns[turns.length - 1]
  if (last && last.role === role) last.content += `\n\n${content}`
  else if (last || role === 'user') turns.push({ role, content })
  // an assistant turn at the very start is dropped
}

/** Today's date in Schnackenburg's time zone, as "2026-11-09". */
export function todayIn(now: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

function describeApp(app: AppState): string {
  const lines = [
    app.viewing === null ? 'Working in: the own draft.' : `Working in: the submission "${app.viewing}", which somebody else started.`,
    app.draft ? `Submission worked on: "${app.draft.name}" (${app.draft.state}); ${app.changes} entries differ from the database in it.` : 'Submission worked on: none yet (it is made with the first save).',
    app.correction ? `Selected in the review list of the corrections (this is what the person means with "das", "dieses Bild"; the open entry is only for looking things up). Facts the person tells now are about this proposal: refine_correction: "${app.correction.title}" (${app.correction.path}).` : 'Selected in the review list of the corrections: nothing. So there is no refine_correction now: what the person tells about the open picture or entry goes into that entry itself (patch, create_entry for what is missing).',
    app.marked && app.marked.length > 1 ? `Marked in the tree (this is what the person means with "diese", "die markierten", also when a proposal is selected in the review list; the open entry is only one of them): ${app.marked.length} entries: ${app.marked.slice(0, 40).map((m) => `"${m.title}" (${m.path})`).join(', ')}${app.marked.length > 40 ? ', ...' : ''}. rewrite_texts works on all of them; label_images without an entry names all marked pictures (only when they are to be looked at); for any other tool call it once for each of them with entry.` : '',
    app.unsaved.length > 0 ? `Unsaved: ${app.unsaved.join(', ')}.` : 'Unsaved: nothing.',
    app.files.length > 0 ? `Files dropped into the chat, uploaded, in no object yet:\n${app.files.map((f) => `  - ${f.name} (${f.mime || 'unknown type'}, ${Math.max(1, Math.round(f.bytes / 1024))} kB${f.width && f.height ? `, ${f.width}×${f.height} px` : ''}${f.taken ? `, taken ${f.taken}` : ''}${f.camera ? `, ${f.camera}` : ''}${f.gps ? `, GPS ${f.gps}` : ''})`).join('\n')}` : 'Files dropped into the chat: none that wait (files that were dropped are in objects already, or were taken out).',
    app.submissions.length > 0
      ? `Submissions of others:\n${app.submissions.map((s) => `  #${s.number} "${s.name}" by ${s.author}, ${s.state}`).join('\n')}`
      : 'Submissions of others: none.',
  ]
  return lines.filter(Boolean).join('\n')
}

function describeContext(request: ChatRequest, now: Date): string {
  const entry = request.entry ? `Open entry (${request.entry.path}):\n\`\`\`yaml\n${request.entry.text.trim()}\n\`\`\`` : 'Open entry: (none)'
  const index = request.index.map((e) => `- ${e.type}: ${e.id} — ${e.name}`).join('\n')
  return [`Today is ${todayIn(now)}.`, `State of the app:\n${describeApp(request.app)}`, entry, `Entities (type: id — name):\n${index || '(none)'}`, `Message from the person:\n${request.message}`].join('\n\n')
}

export function buildModelRequest(request: ChatRequest, model: string, now: Date = new Date()) {
  const turns: Turn[] = []
  for (const entry of request.history) addTurn(turns, entry.role, entry.text)
  addTurn(turns, 'user', describeContext(request, now))
  const messages: Message[] = turns
  // The rounds of this answer so far: what the model called, and what the app answered to each call.
  for (const step of request.trail) {
    messages.push({ role: 'assistant', content: step.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.tool, input: c.input })) })
    messages.push({
      role: 'user',
      content: step.results.map((r) => ({
        type: 'tool_result',
        tool_use_id: r.id,
        content: r.image ? [{ type: 'image', source: { type: 'base64', media_type: r.image.mime, data: r.image.data } }, { type: 'text', text: r.text }] : r.text,
      })),
    })
  }
  return {
    model,
    // The body of a content can be long; the rest is short.
    max_tokens: 2048,
    // No temperature, top_p or top_k: Haiku 5.5 rejects them.
    system: SYSTEM_PROMPT,
    tools: TOOLS,
    tool_choice: toolChoice(model), // always answer with a tool call
    messages,
  }
}

type Parsed = Record<string, unknown>
/** What each tool takes: the call if the input makes sense, else nothing. */
const PARSERS: Record<string, (input: Parsed) => ToolCall | undefined> = {
  say: (i) => (text(i.text) ? { tool: 'say', text: text(i.text)! } : undefined),
  clarify: (i) => {
    const options = Array.isArray(i.options) ? i.options.map((o) => text(o)).filter((o): o is string => !!o && o.length <= 80).slice(0, 4) : []
    return text(i.question) && options.length >= 2 ? { tool: 'clarify', question: text(i.question)!, options } : undefined
  },
  search: (i) => (text(i.query) ? { tool: 'search', query: text(i.query)!, type: typeof i.type === 'string' && (ENTRY_TYPES as readonly string[]).includes(i.type) ? (i.type as EntryType) : undefined } : undefined),
  read_entry: (i) => (text(i.entry) ? { tool: 'read_entry', entry: text(i.entry)! } : undefined),
  list_changes: () => ({ tool: 'list_changes' }),
  read_submission: (i) => (integer(i.number) !== undefined ? { tool: 'read_submission', number: integer(i.number)! } : undefined),
  open_entry: (i) => (text(i.entry) ? { tool: 'open_entry', entry: text(i.entry)! } : undefined),
  open_submission: (i) => (integer(i.number) !== undefined ? { tool: 'open_submission', number: integer(i.number)! } : undefined),
  show_own_work: () => ({ tool: 'show_own_work' }),
  patch: (i) => (text(i.field) && 'value' in i && !isPlaceholder(i.value) ? { tool: 'patch', field: text(i.field)!, value: i.value, old: i.old, ...(text(i.entry) ? { entry: text(i.entry) } : {}), ...(i.add === true ? { add: true } : {}) } : undefined),
  set_text: (i) => (typeof i.role === 'string' && (TEXT_ROLES as readonly string[]).includes(i.role) && typeof i.value === 'string' && !isPlaceholder(i.value) ? { tool: 'set_text', role: i.role, value: i.value } : undefined),
  create_entry: (i) =>
    typeof i.type === 'string' && (CHAT_TYPES as readonly string[]).includes(i.type) && text(i.name) && !isPlaceholder(i.name)
      ? {
          tool: 'create_entry',
          type: i.type as EntryType,
          name: text(i.name)!,
          parent: text(i.parent),
          holds: text(i.holds),
          fields: isRecord(i.fields) ? Object.fromEntries(Object.entries(i.fields).filter(([, value]) => !isPlaceholder(value))) : undefined,
          kind: typeof i.kind === 'string' && i.kind in (MODEL.types.object as unknown as { kinds: Record<string, unknown> }).kinds ? i.kind : undefined,
          files: names(i.files),
          subtype: text(i.subtype),
        }
      : undefined,
  add_relation: (i) => (typeof i.kind === 'string' && i.kind in KINDS && !(typeof i.name === 'string' && isPlaceholder(i.name)) ? { tool: 'add_relation', entry: text(i.entry), kind: i.kind, with: text(i.with), period: text(i.period), name: text(i.name), note: text(i.note) } : undefined),
  make_pictures: (i) => ({ tool: 'make_pictures', parent: text(i.parent), group: text(i.group), fields: isRecord(i.fields) ? Object.fromEntries(Object.entries(i.fields).filter(([, value]) => !isPlaceholder(value))) : undefined, subtype: text(i.subtype), facts: names(i.facts) }),
  view_image: (i) => ({ tool: 'view_image', entry: text(i.entry) }),
  label_images: (i) => ({ tool: 'label_images', entry: text(i.entry), facts: names(i.facts) }),
  rewrite_texts: (i) => (['title', 'caption', 'alt', 'description'].includes(i.field as string) && text(i.instruction) ? { tool: 'rewrite_texts', field: i.field as 'title' | 'caption' | 'alt' | 'description', instruction: text(i.instruction)! } : undefined),
  refine_correction: (i) => (text(i.note) ? { tool: 'refine_correction', note: text(i.note)!, all: i.all === true, group: i.group === true } : undefined),
  attach_files: (i) => (names(i.files)?.length ? { tool: 'attach_files', files: names(i.files)!, entry: text(i.entry) } : undefined),
  make_news: (i) => ({ tool: 'make_news', entry: text(i.entry), moved_from: text(i.moved_from) }),
  rename_draft: (i) => (text(i.name) ? { tool: 'rename_draft', name: text(i.name)! } : undefined),
  save: () => ({ tool: 'save' }),
  discard_unsaved: () => ({ tool: 'discard_unsaved' }),
  take_back: (i) => (text(i.entry) ? { tool: 'take_back', entry: text(i.entry)! } : undefined),
  delete_entry: (i) => ({ tool: 'delete_entry', entry: text(i.entry) }),
  merge_entries: (i) => (text(i.entry) ? { tool: 'merge_entries', entry: text(i.entry)!, into: text(i.into) } : undefined),
  add_context: (i) => (text(i.fact) ? { tool: 'add_context', entry: text(i.entry), fact: text(i.fact)! } : undefined),
  rename_entry: (i) => (text(i.name) && !isPlaceholder(i.name) ? { tool: 'rename_entry', entry: text(i.entry), name: text(i.name)! } : undefined),
  submit_draft: () => ({ tool: 'submit_draft' }),
  accept_submission: (i) => (integer(i.number) !== undefined ? { tool: 'accept_submission', number: integer(i.number)! } : undefined),
  close_submission: (i) => (integer(i.number) !== undefined ? { tool: 'close_submission', number: integer(i.number)! } : undefined),
  comment_submission: (i) => (integer(i.number) !== undefined && text(i.text) ? { tool: 'comment_submission', number: integer(i.number)!, text: text(i.text)! } : undefined),
}

/** Turns the model's answer into tool calls (with the model's ids, so that the next round can answer them). Calls that do not make sense are dropped. */
export function toToolCalls(response: unknown): ToolCall[] {
  const content = isRecord(response) && Array.isArray(response.content) ? response.content : []
  const calls: ToolCall[] = []
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      calls.push({ tool: 'say', text: block.text.trim() })
    } else if (block.type === 'tool_use' && isRecord(block.input) && typeof block.name === 'string') {
      const call = PARSERS[block.name]?.(block.input)
      if (call) calls.push(typeof block.id === 'string' ? { ...call, id: block.id } : call)
    }
  }
  return calls.length > 0 ? calls : [{ tool: 'say', text: 'Das habe ich nicht verstanden. Formuliere es bitte anders.' }]
}

/** The tools the Worker carries out itself (the app never sees them). */
const OWN_TOOLS = ['find_coordinates', 'web_search']
/** How often the model may look something up in one answer. */
const MAX_LOOKUPS = 4

/** Schnackenburg; places are looked for within about 30 km of it. */
const HOME = { lat: 53.037, lon: 11.568, dLat: 0.27, dLon: 0.45 }

interface Match { display_name?: string; category?: string; type?: string; lat?: string; lon?: string }

/** The matches of OpenStreetMap (with coordinates), or nothing if the service is not available. */
async function searchPlaces(query: string, anywhere: boolean, fetchFn: typeof fetch): Promise<Match[] | undefined> {
  const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: '5', 'accept-language': 'de' })
  if (!anywhere) {
    params.set('viewbox', `${HOME.lon - HOME.dLon},${HOME.lat + HOME.dLat},${HOME.lon + HOME.dLon},${HOME.lat - HOME.dLat}`)
    params.set('bounded', '1')
  }
  try {
    const response = await fetchFn(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { 'user-agent': 'editor (schnackenburg.de)', accept: 'application/json' } })
    if (!response.ok) return undefined
    return ((await response.json()) as Match[]).filter((f) => f.lat && f.lon)
  } catch {
    return undefined
  }
}

/** Places from OpenStreetMap: name, kind and coordinates, as text for the model. */
export async function findCoordinates(query: string, anywhere: boolean, fetchFn: typeof fetch): Promise<string> {
  // A plus code (Google Maps) is calculated, not searched; a short one is completed near Schnackenburg.
  const code = findPlusCode(query)
  if (code) {
    const position = decodePlusCode(code, HOME)
    if (position) return `- Plus code ${code.toUpperCase()}: lat ${Number(position.lat.toFixed(6))}, lon ${Number(position.lon.toFixed(6))}`
  }
  const found = await searchPlaces(query, anywhere, fetchFn)
  if (!found) return 'The place search is not available right now.'
  const lines = found.map((f) => `- ${f.display_name ?? query} (${f.category ?? '?'}/${f.type ?? '?'}): lat ${Number(f.lat)}, lon ${Number(f.lon)}`)
  return lines.length > 0 ? lines.join('\n') : `Nothing found for "${query}"${anywhere ? '' : ' near Schnackenburg (try with anywhere, or other words)'}.`
}

/** Matches this close together (in degrees, about 1.5 km) are taken for one place: a street is found as several pieces. */
const SAME_PLACE = 0.015

/**
 * A new place the model made without a location gets the one OpenStreetMap knows, as the model is not reliable at looking it up
 * itself. Only if the matches agree (all close together); otherwise nothing is written.
 */
export async function withLocations(calls: ToolCall[], fetchFn: typeof fetch): Promise<ToolCall[]> {
  return Promise.all(
    calls.map(async (call) => {
      if (call.tool !== 'create_entry' || call.type !== 'place' || call.fields?.location) return call
      const found = await searchPlaces(`${call.name} Schnackenburg`, false, fetchFn)
      if (!found || found.length === 0) return call
      const [first, ...rest] = found.map((f) => ({ lat: Number(f.lat), lon: Number(f.lon) }))
      if (rest.some((m) => Math.abs(m.lat - first.lat) > SAME_PLACE || Math.abs(m.lon - first.lon) > SAME_PLACE * 1.6)) return call
      return { ...call, fields: { ...call.fields, location: first } }
    }),
  )
}

/** A search of the web: the model is asked once more, with Anthropic's search tool, and answers with what the sources say. */
export async function searchWeb(query: string, env: ChatEnv, fetchFn: typeof fetch): Promise<string> {
  try {
    const response = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY ?? '', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: env.MODEL ?? 'claude-haiku-5-5',
        max_tokens: 1024,
        system: 'Search the web for what is asked and answer briefly and factually with what the sources say; say if they disagree or if you found nothing. Name the sources (title and address). Do not add anything the sources do not say.',
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3, user_location: { type: 'approximate', country: 'DE', region: 'Niedersachsen', timezone: 'Europe/Berlin' } }],
        messages: [{ role: 'user', content: query }],
      }),
    })
    if (!response.ok) {
      console.error('Web search error', response.status, await response.text().catch(() => ''))
      return 'The web search is not available right now.'
    }
    const data = (await response.json()) as { content?: Block[] }
    const blocks = data.content ?? []
    const answer = blocks.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => String(b.text)).join('').trim()
    const sources = new Set<string>()
    for (const b of blocks) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
        for (const r of b.content as { url?: string; title?: string }[]) if (r.url) sources.add(`${r.title ?? r.url} — ${r.url}`)
      }
    }
    const text = `${answer || 'Nothing found.'}${sources.size > 0 ? `\n\nSources:\n${[...sources].slice(0, 6).map((x) => `- ${x}`).join('\n')}` : ''}`
    return text.slice(0, 5000)
  } catch {
    return 'The web search is not available right now.'
  }
}

async function runLookup(block: Block, env: ChatEnv, fetchFn: typeof fetch): Promise<string> {
  const input = isRecord(block.input) ? block.input : {}
  const query = text(input.query)
  if (!query) return 'The query is missing.'
  return block.name === 'find_coordinates' ? findCoordinates(query, input.anywhere === true, fetchFn) : searchWeb(query, env, fetchFn)
}

/** `POST /chat`: asks the model and returns the calls. Only for signed-in people (the caller checks); the key never reaches the browser. */
export async function handleChat(request: Request, route: string, env: ChatEnv, fetchFn: typeof fetch): Promise<Response | undefined> {
  if (route !== '/chat') return undefined
  if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Der Server hat keinen Anthropic-Schlüssel (server/.secrets).' }, 500)

  let chat: ChatRequest
  try {
    const raw = await request.text()
    if (raw.length > MAX_CHAT_BODY) throw new BadRequest('Request too large.')
    chat = parseChatRequest(JSON.parse(raw))
  } catch (error) {
    return json({ error: error instanceof BadRequest ? error.message : 'Body must be valid JSON.' }, 400)
  }

  const model = modelOf(chat.model, env)
  const body = buildModelRequest(chat, model)
  const costs: (Cost | undefined)[] = []
  // The lookups of this request that the model has the answers to; the app puts them into the trail with the final calls.
  const looked: ToolCall[] = []
  for (let lookups = 0; ; lookups++) {
    let answer: Response
    try {
      answer = await fetchFn('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify(body),
      })
    } catch {
      return json({ error: 'Das Modell ist nicht erreichbar.' }, 502)
    }

    if (!answer.ok) {
      // The model's own explanation helps to find a mistake and holds no secrets.
      const detail = await answer.text().catch(() => '')
      console.error('Anthropic API error', answer.status, detail)
      let reason = ''
      try {
        reason = String(JSON.parse(detail)?.error?.message ?? '').slice(0, 300)
      } catch {
        // not JSON; keep only the status
      }
      return json({ error: `Das Modell hat mit einem Fehler geantwortet (${answer.status})${reason ? `: ${reason}` : ''}` }, 502)
    }
    const data = await answer.json()
    costs.push(costOf(model, isRecord(data) ? data.usage : undefined))
    // What the Worker looks up itself (coordinates, the web) is answered here, and the model goes on; the rest goes to the app.
    const content = isRecord(data) && Array.isArray(data.content) ? data.content : []
    const own = content.filter((b): b is Block => isRecord(b) && b.type === 'tool_use' && typeof b.name === 'string' && OWN_TOOLS.includes(b.name))
    // Calls of the app in the same answer (a place made together with its coordinates asked for) must not get lost.
    const others = content.some((b) => isRecord(b) && b.type === 'tool_use' && typeof b.name === 'string' && !OWN_TOOLS.includes(b.name))
    if (own.length === 0 || (lookups >= MAX_LOOKUPS && !others)) return json({ calls: await withLocations([...looked, ...toToolCalls(data)], fetchFn), cost: sumCosts(costs) })
    const results = await Promise.all(own.map(async (b) => ({ type: 'tool_result', tool_use_id: b.id, content: await runLookup(b, env, fetchFn) })))
    const found = own.map((b, i): ToolCall => ({ tool: 'lookup', id: typeof b.id === 'string' ? b.id : undefined, name: String(b.name), input: isRecord(b.input) ? b.input : {}, text: String(results[i].content) }))
    if (others) {
      // The app does the rest and tells the model about both in the next round: the lookups are in the trail, the model has not seen them yet.
      return json({ calls: await withLocations([...looked, ...found, ...toToolCalls({ content: content.filter((b) => !own.includes(b as Block)) })], fetchFn) })
    }
    looked.push(...found.map((c) => ({ ...c, seen: true }) as ToolCall))
    body.messages.push({ role: 'assistant', content: own }, { role: 'user', content: results })
  }
}
