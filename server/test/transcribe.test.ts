import { describe, expect, it } from 'vitest'
import { buildLabelModelRequest, parseLabelRequest } from '../src/label.js'
import { buildTranscribeRequest, handleTranscribe, MAX_SCAN, readingOf } from '../src/transcribe.js'

let person = 0
const ask = async (body: string, reply: unknown = { content: [{ type: 'text', text: 'TURN 0\nGruß' }], stop_reason: 'end_turn', usage: { input_tokens: 5000, output_tokens: 500 } }, login = `p${person++}`) => {
  const sent: string[] = []
  const response = await handleTranscribe(new Request('http://x/transcribe', { method: 'POST', body }), '/transcribe', { login } as never, { ANTHROPIC_API_KEY: 'k' } as never, (async (_: string, init: RequestInit) => {
    sent.push(String(init.body))
    return new Response(JSON.stringify(reply))
  }) as typeof fetch)
  return { status: response!.status, data: (await response!.json()) as Record<string, unknown>, sent }
}

describe('the answer of a reading', () => {
  it('says how the picture is to be turned, and which areas need it', () => {
    expect(readingOf('TURN 270 Nachricht, Grüße\n## Nachricht\nMittwoch  \n')).toEqual({ text: '## Nachricht\nMittwoch', turn: 270, sideways: ['Nachricht', 'Grüße'] })
    expect(readingOf('TURN 0\nText')).toEqual({ text: 'Text', turn: 0, sideways: [] })
  })
  it('takes the first turn when it names several, and a text without one', () => {
    expect(readingOf('TURN 270 Nachricht, TURN 180 Grüße\nA')).toEqual({ text: 'A', turn: 270, sideways: ['Nachricht'] })
    expect(readingOf('## Stempel\nLAUBAN')).toEqual({ text: '## Stempel\nLAUBAN', turn: 0, sideways: [] })
  })
  it('has one sign for the end of a line, none where the line ends anyway, and no hyphen beside it', () => {
    expect(readingOf('TURN 0\ndas ⏎ Pa-↵cket ↩︎ kam ↵\n↵ Bahn- ↵ und Bus').text).toBe('das ↵ Pa↵cket ↵ kam\nBahn- ↵ und Bus')
  })
  it('is empty when nothing is written there, and has no Markdown shields', () => {
    expect(readingOf('NONE').text).toBe('')
    expect(readingOf('TURN 0\nNONE').text).toBe('')
    expect(readingOf('TURN 0\n\\* 1 b').text).toBe('* 1 b')
  })
})

describe('POST /transcribe', () => {
  it('passes the picture on to the model for old handwriting, whatever else is chosen, and says what it cost', async () => {
    const { status, data, sent } = await ask('AAAA')
    expect(status).toBe(200)
    expect(data).toMatchObject({ text: 'Gruß', turn: 0, model: 'claude-opus-5-6', cost: { usd: 0.03 } })
    const body = JSON.parse(sent[0])
    expect(body.model).toBe('claude-opus-5-6')
    expect(body.messages[0].content[0].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: 'AAAA' })
  })
  it('refuses what is no picture before it reaches the model', async () => {
    for (const body of ['', 'AA"},{"x":"', 'A'.repeat(MAX_SCAN + 1)]) {
      const { status, sent } = await ask(body)
      expect(status).toBeGreaterThanOrEqual(400)
      expect(sent).toEqual([])
    }
  })
  it('does not pass half a text off as a whole one', async () => {
    const { status, data } = await ask('AAAA', { content: [{ type: 'text', text: 'TURN 0\nGru' }], stop_reason: 'max_tokens', usage: { input_tokens: 1000, output_tokens: 100 } })
    expect(status).toBe(502)
    expect(data.text).toBeUndefined()
    expect(data.cost).toBeDefined()
  })
  it('limits how often one person asks', async () => {
    const states = []
    for (let i = 0; i < 8; i++) states.push((await ask('AAAA', undefined, 'eilig')).status)
    expect(states.filter((s) => s === 429)).toHaveLength(2)
  })
  it('puts a large picture in without looking at it', () => {
    expect(JSON.parse(buildTranscribeRequest('A'.repeat(2_000_000))).messages[0].content[0].source.data).toHaveLength(2_000_000)
  })
})

describe('naming a picture that has a transcript', () => {
  it('gets the text and whether a person checked it', () => {
    const request = parseLabelRequest({ title: '1', transcript: { text: 'Lauban, den 16. 6. 1915', checked: true } })
    const content = buildLabelModelRequest(request, 'm').messages[0].content as { text?: string }[]
    expect(content.map((c) => c.text ?? '').join('')).toContain('"transcript":{"text":"Lauban, den 16. 6. 1915","checked_by_a_person":true}')
    const doubtful = buildLabelModelRequest(parseLabelRequest({ title: '1', transcript: { text: 'Gertrud Naumann [?]\n17. [?] 6. [?] Lauban' } }), 'm').messages[0].content as { text?: string }[]
    expect(doubtful.map((c) => c.text ?? '').join('')).toContain('"text":"Gertrud [...]\\n[...] Lauban"')
    const lines = buildLabelModelRequest(parseLabelRequest({ title: '1', transcript: { text: 'das Pa↵cket ↵ kam' } }), 'm').messages[0].content as { text?: string }[]
    expect(lines.map((c) => c.text ?? '').join('')).toContain('"text":"das Packet kam"')
    expect(parseLabelRequest({ title: '1', transcript: { text: '' } }).transcript).toBeUndefined()
  })
})
