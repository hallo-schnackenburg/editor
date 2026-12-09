import { describe, expect, it } from 'vitest'
import { handlePhrase, sanitizePhrase } from '../src/phrase.js'

const was = '**Frühjahrsputz** findet statt am **Samstag, 3. April 2027** um **10:00 Uhr**, **Marktplatz**.'
const good = 'Der **Frühjahrsputz** findet statt am **Samstag, 3. April 2027** um **10:00 Uhr**, auf dem **Marktplatz**.'
const reply = (texts: unknown) => ({ content: [{ type: 'tool_use', name: 'phrase', input: { texts } }] })

describe('what of the answer is taken', () => {
  it('takes a sentence that only got little words, and keeps the original of any other', () => {
    expect(sanitizePhrase(reply([good, 'Etwas ganz anderes.']), [was, 'Neuer Ort.'])).toEqual([good, 'Neuer Ort.'])
  })
  it('keeps everything when the answer is no list', () => {
    expect(sanitizePhrase({ content: [] }, [was])).toEqual([was])
  })
})

describe('POST /phrase', () => {
  const session = { login: 'u' } as never
  const post = (body: unknown) => new Request('https://x/phrase', { method: 'POST', body: JSON.stringify(body) })
  const model = (texts: unknown) => (async () => new Response(JSON.stringify(reply(texts)), { status: 200 })) as unknown as typeof fetch

  it('answers with the checked sentences', async () => {
    const response = await handlePhrase(post({ texts: [was] }), '/phrase', session, { ANTHROPIC_API_KEY: 'k' }, model([good]), () => 10_000)
    expect(await response!.json()).toEqual({ texts: [good] })
  })
  it('needs a key and a text, and a failing model is an error', async () => {
    expect((await handlePhrase(post({ texts: [was] }), '/phrase', session, {}, model([good]), () => 20_000))!.status).toBe(500)
    expect((await handlePhrase(post({ texts: [] }), '/phrase', session, { ANTHROPIC_API_KEY: 'k' }, model([]), () => 30_000))!.status).toBe(400)
    const failing = (async () => new Response('x', { status: 500 })) as unknown as typeof fetch
    expect((await handlePhrase(post({ texts: [was] }), '/phrase', session, { ANTHROPIC_API_KEY: 'k' }, failing, () => 40_000))!.status).toBe(502)
  })
  it('is not for other routes', async () => {
    expect(await handlePhrase(post({}), '/other', session, {}, model([]))).toBeUndefined()
  })
})
