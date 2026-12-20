// The little helper that makes the sentences of a news item read well: `POST /phrase`. It gets sentences that were made from data and puts
// in the articles and prepositions that are missing ("auf dem Marktplatz", "in der Alten Schule"), nothing else. What the model answers is
// checked here (`keepsText`): a sentence that changed in any other way is not taken, the original stays.

import { keepsText } from '@editor/core'
import { MAX_BODY, json } from '@editor/lib/common'
import type { ChatEnv } from './chat.js'
import type { Auth } from '@editor/lib/session'
import { costOf, modelOf, toolChoice } from './usage.js'

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

export const PHRASE_PROMPT = `You get German sentences about events, written from data. Names of events and places stand in them bare, without the articles and prepositions that German needs. Put these little words in, in the right case and gender, so that each sentence reads as natural German:
- an event that is the subject of a sentence gets its article ("Der Gemeindeputz findet statt ...", "Die Versammlung beginnt ...", "Das Sommerfest hat ...");
- a place gets the preposition and article that fits it ("... , auf dem Marktplatz", "... , in der Alten Schule", "... , im Gemeindehaus", "... , an der Fähre"), also after "statt" and "für".
Change nothing else: not a single other word, not the order, not the punctuation (keep every comma and full stop where it is), not the mark ~~ (it stays around exactly the same words as before; a word that you put in stays outside of it, in front of the marked name). Never shorten, reword or add anything but such little words. Only a sentence that already reads naturally stays as it is.
Example: "Sommerfest findet statt am Samstag, 4. Juli 2026 um 15:00 Uhr, Festwiese." becomes "Das Sommerfest findet statt am Samstag, 4. Juli 2026 um 15:00 Uhr, auf der Festwiese."
Answer only with a call of the tool phrase, with the sentences in the same order and number.`

const PHRASE_TOOL = {
  name: 'phrase',
  description: 'The sentences, each with the missing little words put in.',
  input_schema: { type: 'object', properties: { texts: { type: 'array', items: { type: 'string' } } }, required: ['texts'] },
}

export function buildPhraseModelRequest(texts: string[], model: string): { model: string; max_tokens: number; system: string; tools: unknown[]; tool_choice: unknown; messages: unknown[] } {
  return {
    model,
    max_tokens: 2000,
    system: PHRASE_PROMPT,
    tools: [PHRASE_TOOL],
    tool_choice: toolChoice(model, 'phrase'),
    messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify({ texts }) }] }],
  }
}

/** Each sentence as the model made it if that only put little words in, else as it was. */
export function sanitizePhrase(reply: unknown, texts: string[]): string[] {
  const content = isRecord(reply) && Array.isArray(reply.content) ? reply.content : []
  const call = content.find((b) => isRecord(b) && b.type === 'tool_use' && b.name === 'phrase')
  const answered = isRecord(call) && isRecord(call.input) && Array.isArray(call.input.texts) ? call.input.texts : []
  return texts.map((text, i) => {
    const said = answered[i]
    if (typeof said === 'string' && keepsText(text, said)) return said.trim()
    console.warn('phrase: answer refused (more than little words changed, or nothing answered)', JSON.stringify({ text, said }))
    return text
  })
}

const MIN_GAP_MS = 600
const lastCall = new Map<string, number>()

export async function handlePhrase(request: Request, route: string, session: Auth, env: ChatEnv, fetchFn: typeof fetch, now: () => number = Date.now): Promise<Response | undefined> {
  if (route !== '/phrase') return undefined
  if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
  if (now() - (lastCall.get(session.login) ?? 0) < MIN_GAP_MS) return json({ error: 'Zu viele Anfragen.' }, 429)
  lastCall.set(session.login, now())
  let texts: string[]
  try {
    const raw = await request.text()
    if (raw.length > MAX_BODY) throw new Error('too large')
    const data = JSON.parse(raw)
    texts = isRecord(data) && Array.isArray(data.texts) ? data.texts.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.slice(0, 1000)).slice(0, 10) : []
  } catch {
    return json({ error: 'Body must be valid JSON.' }, 400)
  }
  if (texts.length === 0) return json({ error: 'No texts.' }, 400)
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Der Server hat keinen Anthropic-Schlüssel (server/.secrets).' }, 500)
  const model = modelOf('haiku', env)
  let answer: Response
  try {
    answer = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(buildPhraseModelRequest(texts, model)),
    })
  } catch {
    return json({ error: 'Das Modell ist nicht erreichbar.' }, 502)
  }
  if (!answer.ok) {
    console.error('Anthropic API error (phrase)', answer.status, await answer.text().catch(() => ''))
    return json({ error: `Das Modell hat mit einem Fehler geantwortet (${answer.status}).` }, 502)
  }
  const reply = await answer.json()
  const cost = costOf(model, isRecord(reply) ? reply.usage : undefined)
  return json({ texts: sanitizePhrase(reply, texts), ...(cost ? { cost } : {}) })
}
