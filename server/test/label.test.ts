import { describe, expect, it } from 'vitest'
import { BadLabel, buildLabelModelRequest, handleLabel, labelOf, parseLabelRequest, sanitizeLabel, parseUnifyRequest, sanitizeUnify, parseRewriteRequest, sanitizeRewrite, type LabelRequest } from '../src/label.js'

const request = (over: Partial<LabelRequest> = {}): LabelRequest => ({
  title: '1',
  caption: 'Auftritt in den 1980er Jahren',
  alt: 'Auftritt in den 1980er Jahren',
  notes: '',
  tags: ['_import'],
  contexts: [{ title: 'Gemischter Chor Schnackenburg', topic: 'Kultur', text: 'Der Chor singt.' }],
  known: ['Chor', 'Musik', 'Fähre'],
  ...over,
})

describe('parsing what the browser sends', () => {
  it('cuts the lists and keeps only a known image type', () => {
    const parsed = parseLabelRequest({ title: 'x', contexts: Array(9).fill({ title: 'a', text: 'b' }), known: ['a', 3], image: { mime: 'image/jpeg', data: 'AAAA' } })
    expect(parsed.contexts).toHaveLength(5)
    expect(parsed.known).toEqual(['a'])
    expect(parsed.image?.mime).toBe('image/jpeg')
    expect(parseLabelRequest({ image: { mime: 'application/pdf', data: 'x' } }).image).toBeUndefined()
  })
  it('refuses what is not an object, and too large a picture', () => {
    expect(() => parseLabelRequest('x')).toThrow(BadLabel)
    expect(() => parseLabelRequest({ image: { mime: 'image/png', data: 'A'.repeat(400_000) } })).toThrow(/too large/)
  })
})

describe('what of the answer is taken', () => {
  it('keeps only what differs, cut to length', () => {
    const answer = sanitizeLabel({ title: 'Gemischter Chor, Auftritt in den 1980er Jahren', caption: 'Auftritt in den 1980er Jahren', alt: 'x'.repeat(500) }, request())
    expect(answer.title).toBe('Gemischter Chor, Auftritt in den 1980er Jahren')
    expect(answer.caption).toBeUndefined()
    expect(answer.alt).toHaveLength(300)
  })
  it('uses the spelling of a tag that exists, drops internal ones and those the object has, and takes at most five', () => {
    const answer = sanitizeLabel({ tags: ['chor', '_stub', 'Faehre', 'Neu', '_import', 'a', 'b', 'c', 'd'] }, request())
    expect(answer.tags).toEqual(['Chor', 'Fähre', 'Neu', 'a', 'b'])
  })
  it('does not say in the description what the picture is kept with', () => {
    const of = (description: string) => sanitizeLabel({ description }, request()).description
    expect(of('Rechts ein Kreuz mit dem Spruch „Für uns!“. Die Karte gehört zu einer Sammlung von Ephemera aus drei Postkarten, einer Quittung und einer Trauerkarte.')).toBe('Rechts ein Kreuz mit dem Spruch „Für uns!“.')
    expect(of('Eine Postkarte. Sie gehört zu den Ephemera des Archivs. Der Stempel nennt Lauban.')).toBe('Eine Postkarte. Der Stempel nennt Lauban.')
    const kept = 'Der Hof gehört zu den ältesten der Stadt. Die Karte stammt aus der Sammlung Meyer.'
    expect(of(kept)).toBe(kept)
  })
  it('is empty for nonsense', () => {
    expect(sanitizeLabel('x', request())).toEqual({})
    expect(sanitizeLabel({ tags: 3 }, request())).toEqual({})
  })
  it('finds the answer in the call of the tool', () => {
    expect(labelOf({ content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name: 'suggest', input: { title: 'T' } }] })).toEqual({ title: 'T' })
    expect(labelOf({ content: [] })).toBeUndefined()
  })
})

describe('the request to the model', () => {
  it('sends the picture first, then what the object has and the tags that exist, and forces the tool', () => {
    const built = buildLabelModelRequest(request({ image: { mime: 'image/jpeg', data: 'AAAA' } }), 'm')
    const content = built.messages[0].content as { type: string; text?: string }[]
    expect(content[0].type).toBe('image')
    expect(JSON.parse(content[1].text!)).toMatchObject({ title: '1', existing_tags: ['Chor', 'Musik', 'Fähre'], shown_in_contents: [{ title: 'Gemischter Chor Schnackenburg' }] })
    expect(built.tool_choice).toEqual({ type: 'tool', name: 'suggest' })
  })
})

describe('the buildings and things a picture shows', () => {
  const candidates = [
    { id: 'ilka', name: 'Fähre Ilka', kind: 'Ding', context: 'Der Name steht am Bug.' },
    { id: 'kirche', name: 'St.-Nicolai-Kirche', kind: 'Gebäude', metres: 40 },
  ]
  const image = { mime: 'image/jpeg', data: 'AAAA' }

  it('tells the model the candidates by short keys, and shows it the pictures to compare with after the picture itself', () => {
    const built = buildLabelModelRequest(request({ image, candidates, references: [{ id: 'kirche', mime: 'image/jpeg', data: 'BBBB' }] }), 'm')
    const content = built.messages[0].content as { type: string; text?: string; source?: { data: string } }[]
    expect(content.map((c) => c.type)).toEqual(['image', 'text', 'text', 'image'])
    expect(content[0].source?.data).toBe('AAAA')
    const known = JSON.parse(content[1].text!).known_buildings_and_things
    expect(known).toEqual([
      { key: 'k1', name: 'Fähre Ilka', what: 'Ding', how_to_recognize: 'Der Name steht am Bug.' },
      { key: 'k2', name: 'St.-Nicolai-Kirche', what: 'Gebäude', metres_from_the_camera: 40 },
    ])
    expect(content[1].text).not.toContain('"id"')
    expect(content[2].text).toContain('k2 (St.-Nicolai-Kirche)')
    expect(content[3].source?.data).toBe('BBBB')
  })
  it('takes only keys that were given, as ids, and none the object refers to already', () => {
    const caption = 'Die Fähre Ilka vor der St.-Nicolai-Kirche'
    expect(sanitizeLabel({ shows: ['k2', 'k9', 'kirche', 3, 'k1', 'k1'] }, request({ caption, candidates })).about).toEqual(['ilka', 'kirche'])
    expect(sanitizeLabel({ shows: ['k1'] }, request({ caption, candidates, object: { about: ['ilka'] } }))).toEqual({})
    expect(sanitizeLabel({ shows: 'k1' }, request({ caption, candidates }))).toEqual({})
    expect(sanitizeLabel({ shows: ['k1'] }, request({ caption }))).toEqual({})
  })
  it('takes what the texts do not name only when there was a picture of it to compare with, and never from Haiku', () => {
    const references = [{ id: 'kirche', mime: 'image/jpeg', data: 'BBBB' }]
    const of = (over: Partial<LabelRequest>, model = 'claude-sonnet-5-5') => sanitizeLabel({ shows: ['k2'] }, request({ candidates, ...over }), model).about
    expect(of({})).toBeUndefined()
    expect(of({ caption: 'Dorfkirche Kapern' })).toBeUndefined()
    expect(of({ references })).toEqual(['kirche'])
    expect(of({ references }, 'claude-haiku-5-5')).toBeUndefined()
    expect(of({ hint: 'Das ist die St. Nicolai Kirche.' }, 'claude-haiku-5-5')).toEqual(['kirche'])
    expect(of({ object: { files: [{ original_name: 'St.-Nicolai-Kirche_001.jpg' }] } }, 'claude-haiku-5-5')).toEqual(['kirche'])
    const museum = [{ id: 'museum', name: 'Grenzlandmuseum', kind: 'Gebäude' }]
    expect(sanitizeLabel({ shows: ['k1'] }, request({ candidates: museum, caption: 'Garten des Grenzlandmuseums' }), 'claude-haiku-5-5').about).toEqual(['museum'])
  })
  it('takes no picture to compare with that is too large, of no candidate, or one too many', () => {
    const one = { id: 'ilka', mime: 'image/jpeg', data: 'AAAA' }
    const parsed = parseLabelRequest({ candidates, references: [{ ...one, data: 'A'.repeat(90_000) }, { ...one, id: 'x' }, ...Array(9).fill(one)] })
    expect(parsed.references).toHaveLength(6)
    expect(parseLabelRequest({ references: [one] }).references).toBeUndefined()
  })
})

describe('a series of pictures', () => {
  it('passes how many there are and the titles before, and is silent about it for a single picture', () => {
    const parsed = parseLabelRequest({ title: 'x', series: { total: 4, titles: ['Winter an der Elbe, Luftbild', 3, ''] } })
    expect(parsed.series).toEqual({ total: 4, titles: ['Winter an der Elbe, Luftbild'] })
    expect(parseLabelRequest({ title: 'x', series: { total: 1, titles: [] } }).series).toBeUndefined()
    const built = buildLabelModelRequest(request({ series: parsed.series }), 'm')
    expect(JSON.parse((built.messages[0].content as { text: string }[]).at(-1)!.text).series).toEqual({ total: 4, titles: ['Winter an der Elbe, Luftbild'] })
    expect(JSON.stringify(buildLabelModelRequest(request(), 'm'))).not.toContain('"series"')
  })
})

describe('POST /label', () => {
  const session = { login: 'sven', name: 'Sven', avatar: '', role: 'editor' }
  const post = (body: unknown) => new Request('https://x/label', { method: 'POST', body: JSON.stringify(body) })
  const model = (input: unknown) => (async () => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'suggest', input }] }), { status: 200 })) as unknown as typeof fetch
  it('answers with the cleaned suggestion', async () => {
    const response = await handleLabel(post(request()), '/label', session as never, { ANTHROPIC_API_KEY: 'k' }, model({ title: 'Gemischter Chor', tags: ['chor'] }), () => 10_000)
    expect(await response!.json()).toEqual({ title: 'Gemischter Chor', tags: ['Chor'] })
  })
  it('asks once more when the model answered without the tool, and fails when it does again', async () => {
    let calls = 0
    const text = (async () => (calls++, new Response(JSON.stringify({ content: [{ type: 'text', text: 'Ein Bild.' }] }), { status: 200 }))) as unknown as typeof fetch
    const failed = await handleLabel(post(request()), '/label', session as never, { ANTHROPIC_API_KEY: 'k' }, text, () => 50_000)
    expect(failed!.status).toBe(502)
    expect(calls).toBe(2)
    let n = 0
    const later = (async () => new Response(JSON.stringify({ content: n++ === 0 ? [{ type: 'text', text: 'Ein Bild.' }] : [{ type: 'tool_use', name: 'suggest', input: { title: 'Gemischter Chor' } }] }), { status: 200 })) as unknown as typeof fetch
    const answer = await handleLabel(post(request()), '/label', session as never, { ANTHROPIC_API_KEY: 'k' }, later, () => 90_000)
    expect(await answer!.json()).toEqual({ title: 'Gemischter Chor' })
  })
  it('needs the key, and is not for other routes', async () => {
    expect((await handleLabel(post(request()), '/label', { ...session, login: 'a' } as never, {}, model({}), () => 10_000))!.status).toBe(500)
    expect(await handleLabel(post({}), '/other', session as never, {}, model({}))).toBeUndefined()
  })
  it('lets a run look at several pictures at once, and stops a loop that is too fast', async () => {
    const env = { ANTHROPIC_API_KEY: 'k' }
    const user = { ...session, login: 'b' } as never
    for (let i = 0; i < 10; i++) expect((await handleLabel(post(request()), '/label', user, env, model({}), () => 50_000 + i))!.status).toBe(200)
    expect((await handleLabel(post(request()), '/label', user, env, model({}), () => 50_100))!.status).toBe(429)
    // A moment later it is allowed again.
    expect((await handleLabel(post(request()), '/label', user, env, model({}), () => 53_000))!.status).toBe(200)
  })
})

describe('GET /label/image', () => {
  const env = { S3_ENDPOINT: 'https://nbg1.example.com', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' }
  const session = { login: 'sven' } as never
  const get = (url: string, fetchFn: typeof fetch) => handleLabel(new Request(`https://w.example/label/image?url=${encodeURIComponent(url)}`), '/label/image', session, env, fetchFn)
  const png = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })

  it('passes on a picture of the own bucket', async () => {
    const answer = await get('https://b.nbg1.example.com/a/b.png', async () => png())
    expect(answer?.status).toBe(200)
    expect(answer?.headers.get('content-type')).toBe('image/png')
  })
  it('does not fetch from anywhere else', async () => {
    let called = false
    const answer = await get('https://evil.example.com/a.png', async () => ((called = true), png()))
    expect(answer?.status).toBe(404)
    expect(called).toBe(false)
  })
  it('passes on nothing but pictures', async () => {
    const answer = await get('https://b.nbg1.example.com/a.html', async () => new Response('x', { headers: { 'content-type': 'text/html' } }))
    expect(answer?.status).toBe(502)
  })
})

describe('the other fields of the object', () => {
  it('are passed on to the model, but not when they are huge', () => {
    const small = parseLabelRequest({ title: 'x', object: { source: 'Priess' } })
    expect(small.object).toEqual({ source: 'Priess' })
    expect(JSON.stringify(buildLabelModelRequest(small, 'm'))).toContain('Priess')
    expect(parseLabelRequest({ title: 'x', object: { source: 'x'.repeat(5000) } }).object).toBeUndefined()
  })
})

describe('what the picture is', () => {
  const types = { image: 'Bild', 'image:photo': 'Bild · Foto', document: 'Dokument', 'document:postcard': 'Dokument · Postkarte' }
  const image = { mime: 'image/jpeg', data: 'AAAA' }
  const said = (raw: object, request: object) => sanitizeLabel(raw, parseLabelRequest({ title: 'x', type: 'image', types, image, ...request }))
  it('is taken when it is offered and nobody has said it yet', () => {
    expect(said({ type: 'image:photo' }, {})).toEqual({ type: 'image:photo' })
    expect(said({ type: 'document:postcard' }, {})).toEqual({ type: 'document:postcard' })
    expect(said({ type: 'document' }, { type: 'image:photo' })).toEqual({ type: 'document' })
  })
  it('is not taken when it is not offered, or when the object has one already', () => {
    expect(said({ type: 'document:letter' }, {})).toEqual({})
    expect(said({ type: 'image' }, {})).toEqual({})
    expect(said({ type: 'image:photo' }, { type: 'image:drawing' })).toEqual({})
    expect(said({ type: 'document' }, { type: 'image:drawing' })).toEqual({})
    expect(said({ type: 'image:photo' }, { types: undefined })).toEqual({})
  })
  it('names what is to be seen of an image only', () => {
    const more = { candidates: [{ id: 'ilka', name: 'Ilka', kind: 'Ding' }], caption: 'Fähre Ilka' }
    expect(said({ shows: ['k1'] }, more)).toEqual({ about: ['ilka'] })
    expect(said({ shows: ['k1'], type: 'document' }, more)).toEqual({ type: 'document' })
  })
  it('is offered to the model with its words', () => {
    expect(JSON.stringify(buildLabelModelRequest(parseLabelRequest({ title: 'x', type: 'image', types }), 'm'))).toContain('Dokument · Postkarte')
  })
  it('says of an image whether there are faces and writing, never of a document or without a picture', () => {
    expect(said({ faces: false }, { type: 'image:photo' })).toEqual({ faces: false })
    expect(said({ faces: 'yes' }, {})).toEqual({})
    expect(said({ writing: true }, { type: 'image:photo' })).toEqual({ writing: true })
    expect(said({ type: 'document', writing: true }, {})).toEqual({ type: 'document' })
    expect(said({ writing: 'yes' }, {})).toEqual({})
    expect(said({ title: 'y' }, {})).toEqual({ title: 'y' })
    expect(said({ type: 'document', faces: true }, {})).toEqual({ type: 'document' })
    expect(said({ faces: true }, { type: 'document' })).toEqual({})
    expect(said({ faces: true }, { image: undefined })).toEqual({})
  })
})

describe('markup the model leaks into its answer', () => {
  const request = parseLabelRequest({ title: 'x', known: ['Chor'] })
  it('is cut off, and what is cut off is not taken as tags', () => {
    const answer = sanitizeLabel({ alt: 'Ein Chor steht abends im Freien.</alt>\n<parameter name="tags">["C', tags: ['Chor', 'Kultur</tags>', '<parameter'] }, request)
    expect(answer.alt).toBe('Ein Chor steht abends im Freien.')
    expect(answer.tags).toEqual(['Chor', 'Kultur'])
  })
  it('leaves text with a "<" that is no markup alone', () => {
    expect(sanitizeLabel({ title: 'Plakat 3 < 5 Jahre' }, request).title).toBe('Plakat 3 < 5 Jahre')
  })
})

describe('the date', () => {
  it('is taken as EDTF when the object has none', () => {
    const none = parseLabelRequest({ title: 'x' })
    expect(sanitizeLabel({ date: '1950' }, none)).toEqual({ date: '1950' })
    expect(sanitizeLabel({ date: '195X' }, none)).toEqual({ date: '195X' })
    expect(sanitizeLabel({ date: '1950-06-14' }, none)).toEqual({ date: '1950-06-14' })
  })
  it('is not taken when it is no EDTF, or when the object has a date already', () => {
    expect(sanitizeLabel({ date: 'um 1950' }, parseLabelRequest({ title: 'x' }))).toEqual({})
    expect(sanitizeLabel({ date: '1950' }, parseLabelRequest({ title: 'x', date: '1951' }))).toEqual({})
  })
})

describe('the description', () => {
  it('is taken only when the object has none', () => {
    expect(sanitizeLabel({ description: 'Ein Tor.' }, parseLabelRequest({ title: 'x' }))).toEqual({ description: 'Ein Tor.' })
    expect(sanitizeLabel({ description: 'Ein Tor.' }, parseLabelRequest({ title: 'x', description: 'Schon da.' }))).toEqual({})
  })
})

describe('a content', () => {
  const content = { body: 'Der Chor singt seit 1950.', teaser: '', summary: '', topic: 'Kultur', objects: [{ title: 'Auftritt' }] }
  const asked = () => request({ content, contexts: [], tags: ['Chor'] })

  it('is read from the request and given its own prompt and tool', () => {
    const parsed = parseLabelRequest({ title: 'Chor', content: { ...content, body: 'x'.repeat(9000) } })
    expect(parsed.content?.body).toHaveLength(6500)
    const model = buildLabelModelRequest(asked(), 'm') as { system: string; tools: { input_schema: { properties: object } }[] }
    expect(model.system).toContain('teaser')
    expect(Object.keys(model.tools[0].input_schema.properties)).toEqual(['teaser', 'summary', 'tags'])
  })
  it('takes a teaser and a summary only where there are none, cut to length, and new tags', () => {
    const answer = sanitizeLabel({ teaser: 'T'.repeat(300), summary: 'Der Chor singt.', tags: ['chor', 'Musik', '_x'] }, asked())
    expect(answer.teaser).toHaveLength(200)
    expect(answer.summary).toBe('Der Chor singt.')
    expect(answer.tags).toEqual(['Musik'])
    expect(sanitizeLabel({ teaser: 'Neu', summary: 'Neu 2' }, request({ content: { ...content, teaser: 'alt', summary: 'alt' } }))).toEqual({})
  })
})

describe('POST /label/unify', () => {
  const session = { login: 'u' } as never
  const post = (body: unknown) => new Request('https://x/label/unify', { method: 'POST', body: JSON.stringify(body) })
  const model = (titles: unknown) => (async () => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'unify', input: { titles } }] }), { status: 200 })) as unknown as typeof fetch
  const body = { batch: [{ id: 'a', title: 'Auftritt des Chors' }, { id: 'b', title: 'Chor beim Auftritt, vier Kinder' }], earlier: ['Chor beim Auftritt'] }

  it('parses the batch and the earlier wordings, and needs at least one title', () => {
    expect(parseUnifyRequest({ ...body, earlier: ['x', 3, ''] }).earlier).toEqual(['x'])
    expect(() => parseUnifyRequest({ batch: [] })).toThrow(BadLabel)
  })
  it('takes only changes to titles of the batch, and only real changes', () => {
    const wanted = parseUnifyRequest(body)
    const reply = { content: [{ type: 'tool_use', name: 'unify', input: { titles: [{ id: 'a', title: 'Chor beim Auftritt' }, { id: 'b', title: 'Chor beim Auftritt, vier Kinder' }, { id: 'zzz', title: 'Anderes' }] } }] }
    expect(sanitizeUnify(reply, wanted)).toEqual([{ id: 'a', title: 'Chor beim Auftritt' }])
    expect(sanitizeUnify({ content: [{ type: 'text', text: 'ok' }] }, wanted)).toEqual([])
  })
  it('answers with the changed titles', async () => {
    const response = await handleLabel(post(body), '/label/unify', session, { ANTHROPIC_API_KEY: 'k' }, model([{ id: 'a', title: 'Chor beim Auftritt' }]), () => 10_000)
    expect(await response!.json()).toEqual({ titles: [{ id: 'a', title: 'Chor beim Auftritt' }] })
  })
  it('needs the key', async () => {
    expect((await handleLabel(post(body), '/label/unify', { login: 'k' } as never, {}, model([]), () => 10_000))!.status).toBe(500)
  })
})

describe('POST /label/rewrite', () => {
  const session = { login: 'u' } as never
  const post = (body: unknown) => new Request('https://x/label/rewrite', { method: 'POST', body: JSON.stringify(body) })
  const model = (texts: unknown) => (async () => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'rewrite', input: { texts } }] }), { status: 200 })) as unknown as typeof fetch
  const body = { field: 'title', instruction: 'Räumliche Bezüge entfernen', items: [{ id: 'a', text: 'Kinderchor zwischen zwei Ständen' }, { id: 'b', text: 'Kinderchor beim Auftritt' }] }

  it('needs a known field, an instruction and at least one text', () => {
    expect(parseRewriteRequest(body).items).toHaveLength(2)
    expect(() => parseRewriteRequest({ ...body, field: 'tags' })).toThrow(BadLabel)
    expect(() => parseRewriteRequest({ ...body, instruction: ' ' })).toThrow(BadLabel)
    expect(() => parseRewriteRequest({ ...body, items: [{ id: 'a', text: ' ' }] })).toThrow(BadLabel)
  })
  it('takes only real changes of the texts that were given', () => {
    const wanted = parseRewriteRequest(body)
    const reply = { content: [{ type: 'tool_use', name: 'rewrite', input: { texts: [{ id: 'a', text: 'Kinderchor' }, { id: 'b', text: 'Kinderchor beim Auftritt' }, { id: 'zzz', text: 'Anderes' }] } }] }
    expect(sanitizeRewrite(reply, wanted)).toEqual([{ id: 'a', text: 'Kinderchor' }])
    expect(sanitizeRewrite({ content: [{ type: 'text', text: 'ok' }] }, wanted)).toEqual([])
  })
  it('answers with the changed texts', async () => {
    const response = await handleLabel(post(body), '/label/rewrite', session, { ANTHROPIC_API_KEY: 'k' }, model([{ id: 'a', text: 'Kinderchor' }]), () => 10_000)
    expect(await response!.json()).toEqual({ texts: [{ id: 'a', text: 'Kinderchor' }] })
  })
  it('needs the key', async () => {
    expect((await handleLabel(post(body), '/label/rewrite', { login: 'k' } as never, {}, model([]), () => 10_000))!.status).toBe(500)
  })
})
