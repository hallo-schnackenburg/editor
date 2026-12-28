// The helper that gives a picture of the archive a proper title, caption, alternative text and tags: `POST /label`, one object per call
// (the browser loops, so that it can show how far it is and stop). The browser sends what the object has, the contents that use it and a
// small copy of the picture; the answer holds only what differs from what the object has. The model never changes anything itself: what
// it says is cut to length and the tags are matched to the ones that exist, then the person looks at it before anything is entered.

import { flowing, isDate } from '@editor/core'
import { MAX_BODY, json } from '@editor/lib/common'
import { costOf, modelOf, toolChoice, sumCosts, type Cost } from './usage.js'
import type { ChatEnv } from './chat.js'
import type { Auth } from '@editor/lib/session'
import { objectUrl } from '@editor/lib/s3'
import { s3Config, type UploadEnv } from '@editor/lib/upload'

export class BadLabel extends Error {}

export interface LabelRequest {
  /** The model the person chose (haiku, sonnet, opus). */
  model?: string
  /** What the object has now. */
  title: string
  caption: string
  alt: string
  notes: string
  tags: string[]
  /** The contents that use the picture: what it is shown for. */
  contexts: { title: string; topic: string; summary?: string; text: string }[]
  /** All the other fields of the object (also the original file names), as a hint: a name in a file name may be the person in the picture. */
  object?: Record<string, unknown>
  /** The description the object has: the model writes one only when there is none. */
  description?: string
  /** What is written on the picture (its transcript), and whether a person compared it with the picture. */
  transcript?: { text: string; checked: boolean }
  /** The date the object has (EDTF); the model proposes one only when there is none. */
  date?: string
  /** What the person said about the picture (or the pictures of the run): facts to be used, e.g. the occasion. */
  hint?: string
  /** What the object is (`image`, `image:photo`), and what it could be (key to name): the model says it only when it is clear. */
  type?: string
  types?: Record<string, string>
  /** The picture is one of a series (the pictures of a run): how many, and the titles of the ones before it. */
  series?: { total: number; titles: string[] }
  /** The tags that exist (without the internal ones): they are used before new ones are made. */
  known: string[]
  /** A small copy of the picture, base64. */
  image?: { mime: string; data: string }
  /** The buildings and things of the town that the picture could show. */
  candidates?: Candidate[]
  /** Pictures that are known to show one of the candidates (`id`), small copies: to compare with. */
  references?: { id: string; mime: string; data: string }[]
  /** Set for a content (an article) instead of a picture: the model writes its teaser and summary and proposes tags. */
  content?: { body: string; teaser: string; summary: string; topic: string; objects: { title: string; description?: string }[] }
}

export interface Candidate {
  id: string
  /** Its name, and the other names it has or had. */
  name: string
  names?: string[]
  /** What it is, in words ("Gebäude", "Ding"). */
  kind: string
  /** What it lies in, or where it is. */
  place?: string
  description?: string
  /** What people told about it (its KI-Kontext): what it is, how to recognize it. */
  context?: string
  /** How far from it the camera was, in metres, when both are known. */
  metres?: number
}

export interface LabelAnswer {
  /** The ids of the candidates the picture shows (only ones the object does not name yet). */
  about?: string[]
  teaser?: string
  summary?: string
  description?: string
  date?: string
  /** What the object is instead (`document:postcard`). */
  type?: string
  /** Whether the picture shows faces that somebody could name. Never whose. */
  faces?: boolean
  /** Whether something is written on it that is worth transcribing. */
  writing?: boolean
  title?: string
  caption?: string
  alt?: string
  /** The tags the object should have in addition to its own (never internal ones). */
  tags?: string[]
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const text = (x: unknown, max: number): string => (typeof x === 'string' ? x.trim().slice(0, max) : '')
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const MAX_IMAGE = 330_000
const MAX_TEXT = 6500
const MAX_CANDIDATES = 200
const MAX_REFERENCES = 6
const MAX_REFERENCE = 80_000
/** The picture, the pictures to compare with and the texts. */
const MAX_LABEL_BODY = MAX_BODY + MAX_REFERENCES * MAX_REFERENCE

export function parseLabelRequest(data: unknown): LabelRequest {
  if (!isRecord(data)) throw new BadLabel('Body must be an object.')
  const list = (x: unknown, max: number, each: number) => (Array.isArray(x) ? x.flatMap((t) => (typeof t === 'string' && t.trim() ? [t.trim().slice(0, each)] : [])).slice(0, max) : [])
  const image = isRecord(data.image) && typeof data.image.data === 'string' && MIMES.includes(String(data.image.mime)) ? { mime: String(data.image.mime), data: data.image.data } : undefined
  if (image && image.data.length > MAX_IMAGE) throw new BadLabel('Image too large.')
  const candidates = (Array.isArray(data.candidates) ? data.candidates : [])
    .flatMap((c): Candidate[] => {
      if (!isRecord(c) || !text(c.id, 40) || !text(c.name, 120)) return []
      const names = list(c.names, 6, 120)
      return [{ id: text(c.id, 40), name: text(c.name, 120), ...(names.length > 0 ? { names } : {}), kind: text(c.kind, 40), place: text(c.place, 120) || undefined, description: text(c.description, 300) || undefined, context: text(c.context, 600) || undefined, metres: typeof c.metres === 'number' && c.metres >= 0 ? Math.round(c.metres) : undefined }]
    })
    .slice(0, MAX_CANDIDATES)
  const references = (Array.isArray(data.references) ? data.references : [])
    .flatMap((r) => (isRecord(r) && candidates.some((c) => c.id === r.id) && MIMES.includes(String(r.mime)) && typeof r.data === 'string' && r.data.length <= MAX_REFERENCE ? [{ id: String(r.id), mime: String(r.mime), data: r.data }] : []))
    .slice(0, MAX_REFERENCES)
  return {
    model: typeof data.model === 'string' ? data.model : undefined,
    title: text(data.title, 300),
    caption: text(data.caption, 600),
    alt: text(data.alt, 600),
    notes: text(data.notes, 600),
    tags: list(data.tags, 30, 60),
    contexts: (Array.isArray(data.contexts) ? data.contexts : []).slice(0, 5).flatMap((c) => (isRecord(c) ? [{ title: text(c.title, 200), topic: text(c.topic, 100), summary: text(c.summary, 700) || undefined, text: text(c.text, 1500) }] : [])),
    known: list(data.known, 400, 60),
    hint: text(data.hint, 1200) || undefined,
    series: isRecord(data.series) && Number.isInteger(data.series.total) && (data.series.total as number) > 1 ? { total: Math.min(data.series.total as number, 5000), titles: list(data.series.titles, 80, 150) } : undefined,
    date: text(data.date, 40) || undefined,
    description: text(data.description, 1500) || undefined,
    type: text(data.type, 60) || undefined,
    types: isRecord(data.types) ? Object.fromEntries(Object.entries(data.types).flatMap(([k, v]) => (typeof v === 'string' ? [[text(k, 60), text(v, 80)]] : [])).slice(0, 20)) : undefined,
    transcript: isRecord(data.transcript) && text(data.transcript.text, 4000) ? { text: text(data.transcript.text, 4000), checked: data.transcript.checked === true } : undefined,
    object: isRecord(data.object) && JSON.stringify(data.object).length <= 4000 ? data.object : undefined,
    image,
    candidates: candidates.length > 0 ? candidates : undefined,
    references: references.length > 0 ? references : undefined,
    content: isRecord(data.content)
      ? {
          body: text(data.content.body, MAX_TEXT),
          teaser: text(data.content.teaser, 400),
          summary: text(data.content.summary, 600),
          topic: text(data.content.topic, 100),
          objects: (Array.isArray(data.content.objects) ? data.content.objects : []).slice(0, 12).flatMap((o) => (isRecord(o) ? [{ title: text(o.title, 200), description: text(o.description, 400) || undefined }] : [])),
        }
      : undefined,
  }
}

export const LABEL_PROMPT = `You name the pictures of the archive and the website of the town of Schnackenburg an der Elbe. The pictures were imported from an old website: their titles are file names or numbers, and their caption and alternative text are often the same short line. You get what the object has now, all its other fields (also the original file names), the contents (articles) that show it, and the picture itself. A name in a file name or another field (a person, a place) may be a hint for the subject; use it only when it fits the picture, and never because a file name says so alone.

Rules (answer in German):
- facts_from_the_person are told by the person who knows the occasion: take them as true and use them in title, caption, alternative text and tags where they fit what you see (for example the occasion or the year). They do not replace what the picture shows. But when they correct a word or a name ("Das ist eine Fähre, keine Brücke", "Das ist ein Sportplatz, kein Acker"), the correction wins over your impression of the picture: the wrong word appears in no field any more, the right one stands in its place ("Fähre" instead of "Brücke").
- shown_in_contents has for each content its summary (when it has one, otherwise the beginning of its text) and the lines around the picture.
- The picture comes first: look at it and say what it shows. The contents that show it only help to name the subject (the club, the place, the occasion) and only when they fit what you see. A picture is often used to illustrate a text about something else, so never take the topic of the article for the picture. When the picture and the texts disagree, trust the picture. Read what is legible in the picture (headings, signs, captions) and use it: a printed song, a letter, a poster, a newspaper clipping or a map is named as exactly that, with its own heading.
- transcript: what is written on the picture, read word by word. It is better than your own reading of the writing: take names, places and dates from it, also the date of the picture (a letter or a postmark that is dated). [...] stands for what could not be read for certain. Do not read it yourself from the picture and do not guess it: a name or a date that is not whole in the transcript goes into no field ("an ein Fräulein in Musterstadt"), and neither does the mark. Do not copy the text into the description; say in a sentence who writes to whom and what it is about, as far as it is told.
- facts_from_the_person win over the titles of a series: when a fact tells what something shown is, the earlier titles that say otherwise are wrong, and their wording is not followed. Where a fact tells who or what the people or things in a picture are, use that name and not a general description of them ("the choir", not "children", when the fact says they are the choir).
- Keep what the object already tells: the occasion, the year, the place and the source in its old title, caption and alternative text must not get lost. Put them into the new title as far as it fits (a year belongs into it) and into the caption.
- series: when it is given, the picture is one of "total" pictures of a series, and "titles" are the titles of the ones before it. Titles of a series are all of one cast: the same kind of wording and length, each saying what is special about its picture (the motif, a view, a direction, a detail). They do not share a common beginning, and they do not repeat what holds for the whole series (the occasion, the year, the place): that belongs into the caption. Without titles you make the first one, with a form that the others can follow (a subject that holds for all of them, not a detail of this one). With titles you keep their form and wording and change only what differs in this picture, and no two pictures of the series get the same title. When the picture shows the same motif as an earlier title (the same subject doing the same thing), it takes the words of that title for the subject and for the activity exactly, never other words for the same thing (not a synonym, not another verb form, not another word order). When several earlier titles name this motif in different words, it takes the one that stands first. It names the difference in an added detail (a view, a position, a part); only a picture with another motif gets a title with other main words. Caption and alternative text follow the same wording. A view, a direction, a position or a detail that is named in an earlier title or in facts_from_the_person only for another picture ("Blick Richtung Kirche") is not taken over: it stays out unless this picture shows it. A picture that shows something quite different from the titles gets a name of its own.
- seeing: say only what you can clearly make out. Small, distant or low-contrast areas are easily misread (snow, roofs or shadows for water, a hedge for a wall): name a thing only when its typical signs are visible, and leave it out when you are not sure. Never name an object just to fill a sentence. When the picture is hard to read, write less and a plain title. Facts that tell what the picture does NOT show ("keine Autos", "kein Boot") are corrections: leave out what they deny and never write the negation into a field.
- people: never describe a person: no gender, age, looks or clothing, in no field (not "eine Frau", "ein älterer Mann"). At most "Person", "Personen" or "Kinder", and only when it matters for what the picture shows.
- fresh pictures: when the title the object has is only a working title ("Luftaufnahme", "Foto", either with a date and a time such as "Luftaufnahme 05.01.2026, 14:03:22", a number, a file name), the picture is new in the archive and has no old texts to keep. Then the title names only the motif, what is seen, in a few words: no date and no names of people (date and people are fields of the object, not part of its title); a place only when the person told it (facts_from_the_person), then by its name ("Hamburg"), never by a generic word like "Dorf" or "Stadt". In a series each title names its own motif ("Fachwerkhaus im Sonnenlicht", "Kirche von oben"); never the same title twice.
- title: a short name that says what the picture shows, for a list of many pictures (up to about 50 characters). Only the motif: not the name of the group the picture lies in, not the occasion, the year or a place that holds for a whole series (they are in the caption, the description and the tags; the caption must be understandable alone, with occasion, place and date, because a picture is also shown without its title). Never where the motif stands in relation to its surroundings ("zwischen den Ständen", "vor dem Zaun", "neben dem Haus", "im Hintergrund"): that is no part of a title unless the surroundings are the motif itself; it belongs into the caption or the description. No file names, no numbers alone, no "Bild" or "Foto". A picture with old texts keeps the occasion and the time that they tell in its caption, and in the title only when they are what makes it distinct. Write decades out ("1980er Jahre"), not "80er".
- date: the date of the picture as EDTF (1950, 1950-06, 1950-06-14, 195X for a decade, 1950? when it is not sure), only when the object has no date (see date) and the old title, caption, texts, transcript or file name tell it clearly: a year in the caption, a date in a file name such as 20230812_154131. Never guess it from how the picture looks.
- description: two to four plain sentences for the archive: what the picture shows, and what the old texts and the contents tell about the occasion, the time and the place, so that somebody who knows nothing about it understands it. Only when the object has no description (see description); never make up facts, say less. Not the same as the caption or the alternative text. It is about this one picture alone and never about what it is kept with: no sentence that it belongs to a collection, a group, a folder, a series, the archive or a kind of papers ("gehört zu einer Sammlung", "gehört zu den Ephemera des Archivs", "Teil einer Gruppe"), and no list of what else is there. That is only so for now and the text stays. It holds also when facts_from_the_person say it: a fact that lists what a group holds ("drei Postkarten und eine Quittung") is only there to tell you which of them this picture is.
- type: what the object is, a key of types_to_choose_from, only when the picture clearly is one of them; otherwise leave it out. What counts is the thing that was scanned or photographed for the archive: where the writing is the main thing (a letter, the written side of a postcard, a receipt, a printed card, a certificate, a page of a book) it is a document, with the kind of document when one fits and "document" alone when none does. Where the picture is the main thing (a photograph, a drawing) it is an image. A postcard has two sides: only the side with the message, the address or the stamp is a document (document:postcard); the side with the picture is an image, also with a title, a greeting or the name of the place printed on it, and even when a text says that it is a postcard. A printed card that was not made to be sent as a postcard (a card of mourning or of congratulation, an invitation), also a folded one, is document:card. A bill or a receipt (for goods, work, a fee) is document:receipt. A text cut out of or copied from a newspaper or a magazine, also one with a picture in it, is document:article. A book or a page of one (a chronicle, a church register) is document:book; a thin stapled booklet or a leaflet is document:brochure. A photograph of a sign, a poster on a wall or a building with writing on it stays a photograph.
- faces: true when at least one real face can be seen from the front or the side, large enough to make out its eyes, nose and mouth, also in a group (a choir, a class, a band) and on an old photograph; false when there is none, or only people from behind, or so far away or blurred that their faces are only spots. In doubt true: a person looks at it. Drawn, painted or printed portraits of real people count, faces of figures, statues, dolls and advertisements do not. Say only that there are faces: never who it is, and nothing about the people. Always answer it for an image.
- writing: true when the picture shows words that an archive would want to have as a text, large and sharp enough to be read at least in part: handwriting or a stamp on the picture or on its back, an inscription, a notice, a memorial, a gravestone, a poster, a banner, a chart, a drawing with explanations, the printed text on a picture postcard, a page or a paper that is seen from close by. False when there is none, and when it is only there by the way: number plates, brand names, labels, a street sign, the name of a shop or of a boat, letters on clothes, the date or the mark of the camera, writing that is too small or too blurred to be read. In doubt false: a person can tick it. Always answer it for an image.
- caption: one short sentence for the readers of the website. Keep the old one when it is already good.
- alt: what can be seen, for people who cannot see the picture: one or two plain sentences, without "Bild von" and without guessing. Name people, places or dates only when the texts or the picture itself (a sign, a caption in the picture) say so.
- tags: up to five keywords. Use the tags that exist whenever one fits; make a new tag only when none fits. Never a tag that starts with an underscore.
- shows: the buildings and things of the town that this picture shows, by their "key" in known_buildings_and_things. A wrong one is worse than none, because others will rely on it: name one only when you can see it in the picture and one of these holds: the title, caption, texts, file name or facts_from_the_person name it; its name can be read in the picture; it is clearly the same one as in a comparison picture (the same shape, roof, windows, colours, structure, not only the same kind of thing); its description or how_to_recognize fits it alone. A building or a boat that only could be it is not named, nor one that only the text around the picture is about. For the inside of a building the building is named when the texts or a comparison picture say which one it is. metres_from_the_camera is only a hint: close by does not mean that it is in the picture. Leave shows out when nothing holds.
- comparison pictures: they come after the picture, each with the key of what it shows. They serve only to recognize; never describe them, and take nothing of them into any field.
- When you name one in shows, use its name in the texts instead of a general word ("Fähre Ilka", not "eine Fähre").
- Before you answer, take out of every field each sentence that says what the picture belongs to or what it is kept with.
- Never make up facts, and never copy wording from these rules. When the texts and the picture do not tell, say less. Leaving a field out is right when what the object has is already good.
- Answer by calling suggest.`

export const CONTENT_PROMPT = `You write the short texts of the contents (articles, pages) of the website of the town of Schnackenburg an der Elbe: the teaser, the summary and the tags. You get the title, the topic, the beginning and the end of the text, the teaser and the summary the content has now, its tags, and the titles of the pictures it shows.

Rules (answer in German):
- facts_from_the_person are told by the person who knows the subject: take them as true and use them where they fit.
- teaser: the lead-in on overviews and tiles, one or two plain sentences, at most 180 characters. It makes the reader want to read on and does not repeat the title. Only when the content has no teaser (see teaser).
- summary: what the text says, in two or three plain sentences, at most 280 characters, for somebody who does not read the text. Only when the content has no summary (see summary). It must not be the teaser again.
- Say only what the text says. Never make up facts, names, dates or numbers; when the text is thin, write less. Do not copy long passages of the text and do not copy wording from these rules.
- tags: up to five keywords for what the text is about (a subject, a place, a club, an occasion). Use the tags that exist whenever one fits; make a new tag only when none fits. Never a tag that starts with an underscore, and never a tag the content already has.
- Leaving a field out is right when there is nothing good to say.
- Answer by calling suggest.`

const CONTENT_TOOL = {
  name: 'suggest',
  description: 'The teaser, the summary and the tags for the content.',
  input_schema: {
    type: 'object',
    properties: {
      teaser: { type: 'string' },
      summary: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
    },
  },
}

const TOOL = {
  name: 'suggest',
  description: 'The title, caption, alternative text and tags for the picture.',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      type: { type: 'string', description: 'A key of types_to_choose_from.' },
      faces: { type: 'boolean', description: 'Whether there are faces that somebody could name.' },
      writing: { type: 'boolean', description: 'Whether there is writing that is worth transcribing.' },
      shows: { type: 'array', items: { type: 'string' }, description: 'Keys of known_buildings_and_things that the picture shows.' },
      date: { type: 'string' },
      description: { type: 'string' },
      caption: { type: 'string' },
      alt: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
    },
  },
}

/** What the model calls a candidate: a short key, which it copies without a mistake (an id it may not). */
const keyOf = (index: number): string => `k${index + 1}`

const wordsOf = (s: string): string[] => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2)

/** Whether the texts around the picture name the candidate: every word of one of its names is there, also with an ending ("des Grenzlandmuseums") or in a file name. */
function named(c: Candidate, request: LabelRequest): boolean {
  const said = wordsOf([request.title, request.caption, request.alt, request.notes, request.description, request.hint, ...request.contexts.flatMap((x) => [x.title, x.summary, x.text]), JSON.stringify(request.object?.files ?? '')].filter(Boolean).join(' '))
  return [c.name, ...(c.names ?? [])].some((name) => {
    const words = wordsOf(name)
    return words.length > 0 && words.every((w) => said.some((x) => x.startsWith(w)))
  })
}

/**
 * The candidates the model named, by their ids; not the ones the object refers to already, at most five. From the picture alone a model takes one
 * brick church for another: what the texts do not name counts only when there was a picture of it to compare with, and never from Haiku, which
 * names wrong ones even then (tried with pictures of the archive, 2026-12-23).
 */
function shown(raw: unknown, request: LabelRequest, model: string): string[] {
  if (!Array.isArray(raw)) return []
  const have = Array.isArray(request.object?.about) ? request.object.about : []
  const compared = (c: Candidate) => !model.includes('haiku') && !!request.references?.some((x) => x.id === c.id)
  const ids = (request.candidates ?? []).filter((c, i) => raw.includes(keyOf(i)) && !have.includes(c.id) && (named(c, request) || compared(c))).map((c) => c.id)
  return ids.slice(0, 5)
}

/** A transcript without the words that are not certain: told only to leave them out, the models put a doubtful name into the title all the same. */
const certain = (text: string): string => flowing(text).replace(/[^\s\[\]]+\s*\[\?[^\]\n]*\]/g, '[...]').replace(/\[\.\.\.\](?:[ \t]+\[\.\.\.\])+/g, '[...]')

export function buildLabelModelRequest(request: LabelRequest, model: string) {
  if (request.content) {
    const state = {
      title: request.title,
      topic: request.content.topic,
      teaser: request.content.teaser || null,
      summary: request.content.summary || null,
      tags: request.tags,
      pictures_shown: request.content.objects,
      facts_from_the_person: request.hint,
      text: request.content.body,
      existing_tags: request.known,
    }
    return {
      model,
      max_tokens: 1500,
      system: CONTENT_PROMPT,
      tools: [CONTENT_TOOL],
      tool_choice: toolChoice(model, 'suggest'),
      messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(state) }] }],
    }
  }
  const state = {
    title: request.title,
    date: request.date ?? null,
    description: request.description ?? null,
    type: request.type,
    types_to_choose_from: request.types,
    caption: request.caption,
    alt: request.alt,
    notes: request.notes,
    tags: request.tags,
    facts_from_the_person: request.hint,
    series: request.series,
    transcript: request.transcript && { text: certain(request.transcript.text), checked_by_a_person: request.transcript.checked },
    other_fields_of_the_object: request.object,
    shown_in_contents: request.contexts,
    existing_tags: request.known,
    known_buildings_and_things: request.candidates?.map((c, i) => ({
      key: keyOf(i),
      name: c.name,
      other_names: c.names,
      what: c.kind,
      where: c.place,
      description: c.description,
      how_to_recognize: c.context,
      metres_from_the_camera: c.metres,
    })),
  }
  const content: unknown[] = []
  if (request.image) content.push({ type: 'image', source: { type: 'base64', media_type: request.image.mime, data: request.image.data } })
  content.push({ type: 'text', text: JSON.stringify(state) })
  for (const r of request.image ? (request.references ?? []) : []) {
    const at = (request.candidates ?? []).findIndex((c) => c.id === r.id)
    if (at < 0) continue
    content.push({ type: 'text', text: `Comparison picture, shows ${keyOf(at)} (${request.candidates![at].name}):` }, { type: 'image', source: { type: 'base64', media_type: r.mime, data: r.data } })
  }
  return {
    model,
    max_tokens: 2000,
    system: LABEL_PROMPT,
    tools: [TOOL],
    tool_choice: toolChoice(model, 'suggest'),
    messages: [{ role: 'user', content }],
  }
}

/** Lower case, without accents: "Fähre" and "faehre" are one tag. */
const fold = (s: string): string =>
  s
    .toLocaleLowerCase('de')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

/** What of the model's answer is taken: cut to length, only what differs from what the object has, tags matched to the existing ones. */

/** Cut to at most `max` characters, at a word and not in the middle of one. */
const atWord = (s: string, max: number): string => {
  if (s.length <= max) return s
  const cut = s.slice(0, max + 1)
  const space = cut.lastIndexOf(' ')
  return (space > max / 2 ? cut.slice(0, space) : cut.slice(0, max)).replace(/[\s,;:–-]+$/, '')
}

/** Sometimes the model writes the markup of its own call into a text ("… zu sehen.</alt><parameter name=…"): what follows is cut off. */
const clean = (s: string): string => {
  const at = s.search(/<\/?[a-z_]+[ >/]|<parameter|<\/[a-z_]*$/i)
  return (at >= 0 ? s.slice(0, at) : s).trim()
}

/** The tags of the answer: matched to the existing ones, without the ones the object has, internal ones and doubles; at most five. */
function newTags(raw: unknown, request: LabelRequest): string[] {
  if (!Array.isArray(raw)) return []
  const known = new Map(request.known.map((t) => [fold(t), t]))
  const have = new Set(request.tags.map(fold))
  const tags: string[] = []
  for (const t of raw) {
    const tag = clean(text(t, 80)).slice(0, 40)
    if (!tag || tag.startsWith('_') || /[<>]/.test(tag)) continue
    const use = known.get(fold(tag)) ?? tag
    if (have.has(fold(use)) || tags.some((x) => fold(x) === fold(use))) continue
    tags.push(use)
  }
  return tags.slice(0, 5)
}

/**
 * A description without the sentences that say what the picture is kept with ("Die Karte gehört zu einer Sammlung von Ephemera aus …"): that is only
 * so for now. The prompt forbids them, but a small model still writes one now and then (2 of 20, tried 2026-12-23).
 */
const KEPT_WITH = /(^|[.!?“"]\s+)(?:Die|Das|Der|Sie|Es|Er)(?: \p{L}+)? gehört zu (?:einer|einem|den|der|dem) [^.!?]*?(?:Sammlung|Gruppe|Konvolut|Ephemera|Archivs?)(?!\p{L})[^.!?]*[.!?]/gu
const alone = (s: string): string => s.replace(KEPT_WITH, '$1').replace(/ {2,}/g, ' ').trim()

export function sanitizeLabel(raw: unknown, request: LabelRequest, model = ''): LabelAnswer {
  const answer: LabelAnswer = {}
  if (!isRecord(raw)) return answer
  const same = (a: string, b: string) => a.trim() === b.trim()
  if (request.content) {
    const teaser = clean(text(raw.teaser, 600)).slice(0, 200)
    const summary = clean(text(raw.summary, 800)).slice(0, 300)
    if (teaser && !request.content.teaser) answer.teaser = teaser
    if (summary && !request.content.summary && !same(summary, teaser)) answer.summary = summary
    const tags = newTags(raw.tags, request)
    if (tags.length > 0) answer.tags = tags
    return answer
  }
  const title = atWord(clean(text(raw.title, 200)), 100)
  const caption = clean(text(raw.caption, 600)).slice(0, 240)
  const alt = clean(text(raw.alt, 1000)).slice(0, 300)
  if (title && !same(title, request.title)) answer.title = title
  // What a person said it is stays; "photo" is also what a scan was called before anybody looked at it.
  const type = text(raw.type, 60)
  const open = !request.type?.includes(':') || (request.type === 'image:photo' && type.startsWith('document'))
  if (type && type !== request.type && open && request.types && Object.hasOwn(request.types, type)) answer.type = type
  if (request.image && (answer.type ?? request.type)?.startsWith('image')) {
    if (typeof raw.faces === 'boolean') answer.faces = raw.faces
    if (typeof raw.writing === 'boolean') answer.writing = raw.writing
  }
  const date = text(raw.date, 40)
  if (date && !request.date && isDate(date)) answer.date = date
  const description = alone(clean(text(raw.description, 1500))).slice(0, 800)
  if (description && !request.description) answer.description = description
  if (caption && !same(caption, request.caption)) answer.caption = caption
  if (alt && !same(alt, request.alt)) answer.alt = alt
  const about = (answer.type ?? request.type ?? 'image').startsWith('image') ? shown(raw.shows, request, model) : []
  if (about.length > 0) answer.about = about
  const tags = newTags(raw.tags, request)
  if (tags.length > 0) answer.tags = tags
  return answer
}

export function labelOf(response: unknown): unknown {
  const content = isRecord(response) && Array.isArray(response.content) ? response.content : []
  const call = content.find((b) => isRecord(b) && b.type === 'tool_use' && b.name === 'suggest')
  return isRecord(call) ? call.input : undefined
}

/** How many calls one person may make in a moment: a run looks at several pictures at once, but not at an unlimited number. */
const MAX_CALLS = 10
const WINDOW_MS = 2000
const lastCalls = new Map<string, number[]>()

/** `POST /label`. Only for signed-in people (the caller checks); the key never reaches the browser. */
const MAX_PICTURE = 15_000_000

/** A picture of the bucket, passed on: the bucket is public but allows no reading from another origin, so the browser cannot shrink its pictures itself. */
async function picture(request: Request, env: UploadEnv, fetchFn: typeof fetch): Promise<Response> {
  const storage = s3Config(env)
  const wanted = new URL(request.url).searchParams.get('url') ?? ''
  let url: URL
  try {
    url = new URL(wanted)
  } catch {
    return json({ error: 'Bad address.' }, 400)
  }
  if (!storage || url.origin !== objectUrl(storage, '').origin || url.search || url.pathname.includes('..')) return json({ error: 'Not found.' }, 404)
  let answer: Response
  try {
    answer = await fetchFn(url.toString())
  } catch {
    return json({ error: 'Das Bild ist nicht erreichbar.' }, 502)
  }
  const type = answer.headers.get('content-type') ?? ''
  if (!answer.ok || !MIMES.includes(type.split(';')[0])) return json({ error: 'Das Bild ist nicht lesbar.' }, 502)
  const bytes = await answer.arrayBuffer()
  if (bytes.byteLength > MAX_PICTURE) return json({ error: 'Das Bild ist zu groß.' }, 413)
  return new Response(bytes, { headers: { 'content-type': type, 'cache-control': 'private, max-age=3600' } })
}

/** What `POST /label/unify` is asked: the titles that were just made, and the wordings that were settled before. */
export interface UnifyRequest {
  model?: string
  batch: { id: string; title: string }[]
  earlier: string[]
}

export function parseUnifyRequest(data: unknown): UnifyRequest {
  if (!isRecord(data)) throw new BadLabel('Body must be an object.')
  const batch = (Array.isArray(data.batch) ? data.batch : []).flatMap((b) => (isRecord(b) && typeof b.id === 'string' && typeof b.title === 'string' && b.title.trim() ? [{ id: b.id.slice(0, 200), title: b.title.trim().slice(0, 200) }] : [])).slice(0, 12)
  if (batch.length === 0) throw new BadLabel('No titles.')
  const earlier = (Array.isArray(data.earlier) ? data.earlier : []).flatMap((t) => (typeof t === 'string' && t.trim() ? [t.trim().slice(0, 150)] : [])).slice(0, 100)
  return { model: typeof data.model === 'string' ? data.model : undefined, batch, earlier }
}

export const UNIFY_PROMPT = `You make the titles of one series of pictures consistent. You get "batch": titles that were just made for pictures, each with an id, and "earlier": wordings of titles that were settled before, oldest first. A title is a motif, optionally followed by a comma and a detail that tells this picture from the others.
For each title of the batch decide whether its motif (the main subject and what it does) is the same as the motif of an earlier wording or of another title of the batch, only said in other words (a synonym, another verb form, another word order, a word added or left out that does not change what is shown). If so, give it the wording that stands first (an earlier wording before one of the batch; among the batch, the one that stands first), and keep its detail after the comma unchanged. A title whose motif is different, or only possibly different, stays as it is. Never merge two motifs, never invent words that are not in the titles you got, never shorten or drop a detail.
Answer only with a call of the tool unify, listing only the titles that you changed (an empty list if none).`

const UNIFY_TOOL = {
  name: 'unify',
  description: 'The batch titles that change, each with its id and new title.',
  input_schema: {
    type: 'object',
    properties: { titles: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } }, required: ['id', 'title'] } } },
    required: ['titles'],
  },
}

export function buildUnifyModelRequest(request: UnifyRequest, model: string): { model: string; max_tokens: number; system: string; tools: unknown[]; tool_choice: unknown; messages: unknown[] } {
  return {
    model,
    max_tokens: 1000,
    system: UNIFY_PROMPT,
    tools: [UNIFY_TOOL],
    tool_choice: toolChoice(model, 'unify'),
    messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify({ earlier: request.earlier, batch: request.batch }) }] }],
  }
}

/** Only changes to titles of the batch are taken, cut to length; a title that did not change is left out. */
export function sanitizeUnify(reply: unknown, request: UnifyRequest): { id: string; title: string }[] {
  const content = isRecord(reply) && Array.isArray(reply.content) ? reply.content : []
  const call = content.find((b) => isRecord(b) && b.type === 'tool_use' && b.name === 'unify')
  const titles = isRecord(call) && isRecord(call.input) && Array.isArray(call.input.titles) ? call.input.titles : []
  const out: { id: string; title: string }[] = []
  for (const t of titles) {
    if (!isRecord(t) || typeof t.id !== 'string') continue
    const old = request.batch.find((b) => b.id === t.id)
    const title = atWord(clean(text(t.title, 200)), 100)
    if (old && title && title !== old.title && !out.some((o) => o.id === t.id)) out.push({ id: old.id, title })
  }
  return out
}

/** What `POST /label/rewrite` is asked: texts of one field of several entries, and what is to be done with them. */
export const REWRITE_FIELDS = ['title', 'caption', 'alt', 'description'] as const
export type RewriteField = (typeof REWRITE_FIELDS)[number]
const REWRITE_MAX: Record<RewriteField, number> = { title: 100, caption: 400, alt: 400, description: 1200 }

export interface RewriteRequest {
  model?: string
  field: RewriteField
  instruction: string
  items: { id: string; text: string }[]
}

export function parseRewriteRequest(data: unknown): RewriteRequest {
  if (!isRecord(data)) throw new BadLabel('Body must be an object.')
  const field = REWRITE_FIELDS.find((f) => f === data.field)
  if (!field) throw new BadLabel('Unknown field.')
  const instruction = text(data.instruction, 500)
  if (!instruction) throw new BadLabel('No instruction.')
  const items = (Array.isArray(data.items) ? data.items : []).flatMap((b) => (isRecord(b) && typeof b.id === 'string' && typeof b.text === 'string' && b.text.trim() ? [{ id: b.id.slice(0, 200), text: b.text.trim().slice(0, 2000) }] : [])).slice(0, 100)
  if (items.length === 0) throw new BadLabel('No texts.')
  return { model: typeof data.model === 'string' ? data.model : undefined, field, instruction, items }
}

export const REWRITE_PROMPT = `You change existing texts of entries of an archive as the person asks. You get "field" (which text it is: title, caption, alt for the alternative text of a picture, or description), "instruction" (what is to be done with every one of the texts, in the person's words) and "items": the texts, each with an id.
Change each text only as far as the instruction asks, and keep everything else of it as it is: the wording, the order, the language, the spelling. Take words out, replace them or reword them only where the instruction applies; a text that the instruction does not apply to stays as it is. Never add facts, names or details that the text does not have, never guess what a picture shows, never make a text longer than it was unless the instruction asks for it. What is left must still be a complete, correct text of this kind (a title stays a short title without a final full stop). Texts of one run that said the same keep saying the same, in the same words, after the change.
Answer in the language of the texts, only with a call of the tool rewrite, listing only the texts that you changed (an empty list if none).`

const REWRITE_TOOL = {
  name: 'rewrite',
  description: 'The texts that change, each with its id and new text.',
  input_schema: {
    type: 'object',
    properties: { texts: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] } } },
    required: ['texts'],
  },
}

export function buildRewriteModelRequest(request: RewriteRequest, model: string): { model: string; max_tokens: number; system: string; tools: unknown[]; tool_choice: unknown; messages: unknown[] } {
  return {
    model,
    max_tokens: 8000,
    system: REWRITE_PROMPT,
    tools: [REWRITE_TOOL],
    tool_choice: toolChoice(model, 'rewrite'),
    messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify({ field: request.field, instruction: request.instruction, items: request.items }) }] }],
  }
}

/** Only changes to texts that were given are taken, cut to length; a text that did not change is left out. */
export function sanitizeRewrite(reply: unknown, request: RewriteRequest): { id: string; text: string }[] {
  const content = isRecord(reply) && Array.isArray(reply.content) ? reply.content : []
  const call = content.find((b) => isRecord(b) && b.type === 'tool_use' && b.name === 'rewrite')
  const texts = isRecord(call) && isRecord(call.input) && Array.isArray(call.input.texts) ? call.input.texts : []
  const out: { id: string; text: string }[] = []
  for (const t of texts) {
    if (!isRecord(t) || typeof t.id !== 'string') continue
    const old = request.items.find((b) => b.id === t.id)
    const max = REWRITE_MAX[request.field]
    const changed = request.field === 'title' ? atWord(clean(text(t.text, 300)), max) : text(t.text, max)
    if (old && changed && changed !== old.text && !out.some((o) => o.id === t.id)) out.push({ id: old.id, text: changed })
  }
  return out
}

export async function handleLabel(request: Request, route: string, session: Auth, env: ChatEnv & UploadEnv, fetchFn: typeof fetch, now: () => number = Date.now): Promise<Response | undefined> {
  if (route === '/label/image') return request.method === 'GET' ? picture(request, env, fetchFn) : json({ error: 'Not found.' }, 404)
  if (route !== '/label' && route !== '/label/unify' && route !== '/label/rewrite') return undefined
  if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
  const recent = (lastCalls.get(session.login) ?? []).filter((t) => now() - t < WINDOW_MS)
  if (recent.length >= MAX_CALLS) return json({ error: 'Zu viele Anfragen.' }, 429)
  lastCalls.set(session.login, [...recent, now()])

  if (route === '/label/unify') return unify(request, env, fetchFn)
  if (route === '/label/rewrite') return rewrite(request, env, fetchFn)

  let label: LabelRequest
  try {
    const raw = await request.text()
    if (raw.length > MAX_LABEL_BODY) throw new BadLabel('Request too large.')
    label = parseLabelRequest(JSON.parse(raw))
  } catch (error) {
    return json({ error: error instanceof BadLabel ? error.message : 'Body must be valid JSON.' }, 400)
  }
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Der Server hat keinen Anthropic-Schlüssel (server/.secrets).' }, 500)
  const model = modelOf(label.model, env)
  const costs: (Cost | undefined)[] = []
  // A model that is not forced to use the tool sometimes answers with text only: then it is asked once more.
  for (let attempt = 0; attempt < 2; attempt++) {
    const body = buildLabelModelRequest(label, model)
    if (attempt > 0) {
      const last = body.messages[0].content as { type: string; text?: string }[]
      last.push({ type: 'text', text: 'Answer only with a call of the tool suggest.' })
    }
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
      console.error('Anthropic API error (label)', answer.status, await answer.text().catch(() => ''))
      return json({ error: `Das Modell hat mit einem Fehler geantwortet (${answer.status}).` }, 502)
    }
    const reply = await answer.json()
    costs.push(costOf(model, isRecord(reply) ? reply.usage : undefined))
    const raw = labelOf(reply)
    if (raw === undefined) continue
    const cost = sumCosts(costs)
    return json({ ...sanitizeLabel(raw, label, model), ...(cost ? { cost } : {}) })
  }
  return json({ error: 'Das Modell hat keinen Vorschlag geliefert.' }, 502)
}

async function unify(request: Request, env: ChatEnv & UploadEnv, fetchFn: typeof fetch): Promise<Response> {
  let wanted: UnifyRequest
  try {
    const raw = await request.text()
    if (raw.length > MAX_BODY) throw new BadLabel('Request too large.')
    wanted = parseUnifyRequest(JSON.parse(raw))
  } catch (error) {
    return json({ error: error instanceof BadLabel ? error.message : 'Body must be valid JSON.' }, 400)
  }
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Der Server hat keinen Anthropic-Schlüssel (server/.secrets).' }, 500)
  const model = modelOf(wanted.model, env)
  let answer: Response
  try {
    answer = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(buildUnifyModelRequest(wanted, model)),
    })
  } catch {
    return json({ error: 'Das Modell ist nicht erreichbar.' }, 502)
  }
  if (!answer.ok) {
    console.error('Anthropic API error (unify)', answer.status, await answer.text().catch(() => ''))
    return json({ error: `Das Modell hat mit einem Fehler geantwortet (${answer.status}).` }, 502)
  }
  const reply = await answer.json()
  const cost = costOf(model, isRecord(reply) ? reply.usage : undefined)
  return json({ titles: sanitizeUnify(reply, wanted), ...(cost ? { cost } : {}) })
}

async function rewrite(request: Request, env: ChatEnv & UploadEnv, fetchFn: typeof fetch): Promise<Response> {
  let wanted: RewriteRequest
  try {
    const raw = await request.text()
    if (raw.length > MAX_BODY) throw new BadLabel('Request too large.')
    wanted = parseRewriteRequest(JSON.parse(raw))
  } catch (error) {
    return json({ error: error instanceof BadLabel ? error.message : 'Body must be valid JSON.' }, 400)
  }
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Der Server hat keinen Anthropic-Schlüssel (server/.secrets).' }, 500)
  const model = modelOf(wanted.model, env)
  let answer: Response
  try {
    answer = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(buildRewriteModelRequest(wanted, model)),
    })
  } catch {
    return json({ error: 'Das Modell ist nicht erreichbar.' }, 502)
  }
  if (!answer.ok) {
    console.error('Anthropic API error (rewrite)', answer.status, await answer.text().catch(() => ''))
    return json({ error: `Das Modell hat mit einem Fehler geantwortet (${answer.status}).` }, 502)
  }
  const reply = await answer.json()
  const cost = costOf(model, isRecord(reply) ? reply.usage : undefined)
  return json({ texts: sanitizeRewrite(reply, wanted), ...(cost ? { cost } : {}) })
}
