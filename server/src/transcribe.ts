// `POST /transcribe`: what is written on a picture. The body is the picture alone (a JPEG as base64), so that the Worker passes it on without
// taking a large JSON apart. One call is one reading; the browser asks twice, the second time with the picture turned when something is
// written sideways, and puts the two readings together (app/src/transcript.ts).

import { json } from '@editor/lib/common'
import type { Auth } from '@editor/lib/session'
import type { ChatEnv } from './chat.js'
import { costOf, READING_MODEL } from './usage.js'

/** As base64, about 2 MB as a file: a scan of 2400 pixels fits. */
export const MAX_SCAN = 3_000_000
const MAX_CALLS = 6
const WINDOW_MS = 10_000
const lastCalls = new Map<string, number[]>()

export const TRANSCRIBE_PROMPT = `You transcribe what is written on scans of old German papers (print, typewriter, handwriting also in Kurrent and Sütterlin, stamps). Write exactly what stands there: the old spelling, the abbreviations and the line breaks, nothing corrected, nothing completed. Work area by area (heading each with "## " and a short German name such as "Nachricht", "Adresse", "Stempel", "Aufdruck"). A word you are not sure of is written with [?] right after it, a word you cannot read as [...]. Never invent a likely sentence: an honest gap is worth more than a guess.

The first line of your answer says how the scan has to be turned: "TURN 0" when all writing stands upright. When some of it runs sideways or upside down, "TURN 90", "TURN 180" or "TURN 270": the degrees the scan has to be turned clockwise so that this writing stands upright (writing that runs from the bottom to the top needs 90, from the top to the bottom 270), then the names of these areas as in your headings, separated by commas: "TURN 90 Nachricht, Grüße". Only one turn: when writing runs in several directions, the one with the most of it. The transcription follows from the second line on. When nothing at all is written on the picture, answer only "NONE".`

export interface Reading {
  /** The transcription; empty when nothing is written there. */
  text: string
  /** How far the picture has to be turned clockwise to read the areas in `sideways`. */
  turn: 0 | 90 | 180 | 270
  sideways: string[]
}

export const buildTranscribeRequest = (image: string): string =>
  // The picture is put into the finished text as it is: parsing and writing megabytes of JSON costs more time than a Worker has.
  JSON.stringify({
    model: READING_MODEL,
    max_tokens: 16_000,
    system: TRANSCRIBE_PROMPT,
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: '@' } }, { type: 'text', text: 'Transcribe.' }] }],
  }).replace('"@"', () => `"${image}"`)

export function readingOf(answer: string): Reading {
  // It sometimes writes Markdown and shields a character that means something there.
  const lines = answer.trim().replace(/\\([*_#[\]])/g, '$1').split('\n')
  const found = lines[0].match(/^\W*TURN\W+(0|90|180|270)\b\W*(.*)$/i)
  const text = (found ? lines.slice(1) : lines).map((line) => line.trimEnd()).join('\n').trim()
  if (/^NONE\W*$/i.test(text) || !text) return { text: '', turn: 0, sideways: [] }
  const turn = Number(found?.[1] ?? 0) as Reading['turn']
  return { text, turn, sideways: turn === 0 ? [] : found![2].split(/TURN/i)[0].split(',').map((name) => name.replace(/["#]/g, '').trim()).filter(Boolean) }
}

/** Only for signed-in people (the caller checks); the key never reaches the browser. */
export async function handleTranscribe(request: Request, route: string, session: Auth, env: ChatEnv, fetchFn: typeof fetch, now: () => number = Date.now): Promise<Response | undefined> {
  if (route !== '/transcribe') return undefined
  if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
  const recent = (lastCalls.get(session.login) ?? []).filter((t) => now() - t < WINDOW_MS)
  if (recent.length >= MAX_CALLS) return json({ error: 'Zu viele Anfragen.' }, 429)
  lastCalls.set(session.login, [...recent, now()])
  if (Number(request.headers.get('content-length') ?? 0) > MAX_SCAN) return json({ error: 'Das Bild ist zu groß.' }, 413)
  const image = await request.text()
  if (image.length > MAX_SCAN) return json({ error: 'Das Bild ist zu groß.' }, 413)
  if (!/^[A-Za-z0-9+/]+=*$/.test(image)) return json({ error: 'Das Bild ist nicht lesbar.' }, 400)
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Der Server hat keinen Anthropic-Schlüssel (server/.secrets).' }, 500)
  let answer: Response
  try {
    answer = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: buildTranscribeRequest(image),
    })
  } catch {
    return json({ error: 'Das Modell ist nicht erreichbar.' }, 502)
  }
  if (!answer.ok) {
    console.error('Anthropic API error (transcribe)', answer.status, await answer.text().catch(() => ''))
    return json({ error: `Das Modell hat mit einem Fehler geantwortet (${answer.status}).` }, 502)
  }
  const reply = (await answer.json()) as { content?: { type?: string; text?: string }[]; stop_reason?: string; usage?: unknown }
  const cost = costOf(READING_MODEL, reply.usage)
  const text = (Array.isArray(reply.content) ? reply.content : []).flatMap((part) => (part.type === 'text' && typeof part.text === 'string' ? [part.text] : [])).join('')
  // Half a text would look like a whole one.
  if (reply.stop_reason !== 'end_turn' || !text.trim()) return json({ error: 'Das Modell konnte das Bild nicht vollständig lesen.', ...(cost ? { cost } : {}) }, 502)
  return json({ ...readingOf(text), model: READING_MODEL, ...(cost ? { cost } : {}) })
}
