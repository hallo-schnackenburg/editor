// @vitest-environment jsdom
import type { Transcript } from '@editor/core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Activities } from '../src/activity.svelte.js'
import TranscriptView from '../src/TranscriptView.svelte'
import { fieldChanges } from '../src/diff.js'
import { makeEntry, makeStub, withText, withTranscript, writtenOn, type Entry } from '../src/logic.js'
import { Transcriber } from '../src/transcriber.svelte.js'
import { combined, type Reading } from '../src/transcript.js'

const reading = (text: string, turn: Reading['turn'] = 0, ...sideways: string[]): Reading => ({ text, turn, sideways })
const both = (a: string, b: string) => combined(reading(a), reading(b))

describe('two readings put together', () => {
  it('leaves alone what both say, also with other punctuation, case and long s', () => {
    expect(both('## Nachricht\nLiebe Anna,\ndas Haus iſt groß.', '## Text\nLiebe anna\ndas Haus ist groß')).toBe('## Nachricht\nLiebe Anna,\ndas Haus iſt groß.')
  })
  it('doubts each word that the other reading does not have', () => {
    expect(both('Die Cottbuser sind hier', 'Die Cottbusser sind hier')).toBe('Die Cottbuser [?] sind hier')
    expect(both('Wir fahren morgen nach Hause', 'Wir fahren nach Hause')).toBe('Wir fahren morgen [?] nach Hause')
  })
  it('keeps the doubt of either reading, and one mark only', () => {
    expect(both('Frau Naumann kommt', 'Frau Naumann [?] kommt')).toBe('Frau Naumann [?] kommt')
    expect(both('Frau Naumann[?], kommt', 'Frau Naumann [?] kommt')).toBe('Frau Naumann, [?] kommt')
  })
  it('fills a gap with what the other reading saw, as a doubt', () => {
    expect(both('Grüße an [...] und Kinder', 'Grüße an Martha und Kinder')).toBe('Grüße an Martha [?] und Kinder')
    expect(both('Grüße an Martha und Kinder', 'Grüße an [...] und Kinder')).toBe('Grüße an Martha [?] und Kinder')
    expect(both('Grüße an [...] und Kinder', 'Grüße an [...] und Kinder')).toBe('Grüße an [...] und Kinder')
  })
  it('puts in what the first reading left out', () => {
    expect(both('Wir fahren nach Hause', 'Wir fahren morgen früh nach Hause')).toBe('Wir fahren morgen [?] früh [?] nach Hause')
  })
  it('takes what stands sideways from the turned picture, and the rest from the upright one', () => {
    const first = reading('## Nachricht\nnutzen Sie die Zert recht aus\n\n## Adresse\nFrau Stadtrat Floegel', 270, 'Nachricht')
    const second = reading('## Adresse\nFrau Stadtrat Flögel\n\n## Text\nnutzen Sie die Zeit\nrecht aus')
    expect(combined(first, second)).toBe('## Text\nnutzen Sie die Zeit [?]\nrecht aus\n\n## Adresse\nFrau Stadtrat Floegel [?]')
  })
  it('does not double an area that the other reading divides', () => {
    const one = '## Nachricht\nHeute schönes Wetter gehabt\nEs grüßt herzlich Lina Wagner'
    const two = '## Nachricht\nHeute schönes Wetter gehabt\n\n## Grüße\nEs grüßt herzlich Lina Wagner'
    expect(both(one, two)).toBe(one)
    expect(both(two, one)).toBe(two)
    expect(combined({ ...reading(two), turn: 90, sideways: ['Nachricht', 'Grüße'] }, reading(one))).toBe(one)
  })
  it('keeps what only one reading saw, with one doubt a line', () => {
    expect(both('## Stempel\nLAUBAN eins', '## Stempel\nLAUBAN eins\n\n## Rand\nviele liebe Grüße\nvon uns')).toBe('## Stempel\nLAUBAN eins\n\n## Rand\nviele liebe Grüße [?]\nvon uns [?]')
    expect(both('', '')).toBe('')
  })
  it('keeps the lines, also the empty ones', () => {
    expect(both('Eins\n\nzwei drei\nvier', 'Eins zwei drei vier')).toBe('Eins\n\nzwei drei\nvier')
  })
})

const text = (said = '') => `id: karte\ntype: object:document\ntitle: Karte\nfiles:\n  - role: page\n    sha256: aa\n    mime: image/jpeg\n${said}`

describe('the reading of a file', () => {
  function setup(over: { transcribe?: () => Promise<Reading & { model: string }>; formPath?: string } = {}) {
    let entry = makeEntry('objects/karte.yaml', text())
    const [turns, synced]: [number[], string[]] = [[], []]
    let n = 0
    const ws = {
      busy: new Activities(),
      editable: true,
      formPath: over.formPath,
      get entries(): Entry[] {
        return [entry]
      },
      ensure: async () => {},
      setTextOf: (_: string, next: string) => (entry = withText(entry, next)),
      sync: async () => synced.push('x'),
    }
    const transcribe = over.transcribe ?? (async () => ({ ...reading(n++ === 0 ? 'Gruß Anna' : 'Gruß Anne', 90, 'x'), model: 'm' }))
    const transcriber = new Transcriber(ws as never, { transcribe } as never, async (_, turn) => {
      turns.push(turn)
      return 'AAAA'
    })
    return { transcriber, ws, turns, synced, read: () => transcriber.read(entry.path, (entry.data!.files as Record<string, unknown>[])[0]), entry: () => entry, write: (next: string) => (entry = withText(entry, next)) }
  }

  it('reads twice, the second time turned, and enters the text as not checked', async () => {
    const t = setup()
    await t.read()
    expect(t.turns).toEqual([0, 90])
    expect((t.entry().data!.files as { transcript: Transcript }[])[0].transcript).toEqual({ text: 'Gruß Anna [?]', model: 'm' })
    expect(t.synced).toHaveLength(1)
    expect(t.transcriber.running).toEqual([])
  })
  it('leaves the text in the form when that is open', async () => {
    const t = setup({ formPath: 'objects/karte.yaml' })
    await t.read()
    expect(t.synced).toEqual([])
    expect(writtenOn(t.entry())).toBe('Gruß Anna')
  })
  it('does not write over what a person typed meanwhile', async () => {
    const t = setup()
    const run = t.read()
    t.write(text('    transcript:\n      text: Von Hand\n'))
    await run
    expect(writtenOn(t.entry())).toBe('Von Hand')
  })
  it('says when nothing is written there, and what went wrong', async () => {
    const none = setup({ transcribe: async () => ({ ...reading(''), model: 'm' }) })
    await none.read()
    expect(none.transcriber.said.aa).toBe('Keine Schrift gefunden.')
    const bad = setup({ transcribe: async () => Promise.reject(new Error('Kaputt')) })
    await bad.read()
    expect(bad.transcriber.said.aa).toBe('Kaputt')
    expect(bad.ws.busy.list[0]).toMatchObject({ error: 'Kaputt' })
    expect(bad.ws.busy.list[0].retry).toBeTypeOf('function')
  })
})

describe('the search and the comparison', () => {
  it('finds the text of an entry that was read and of one that was not', () => {
    expect(writtenOn(makeEntry('a', text('    transcript:\n      text: "Gruß [?] Anna"\n')))).toBe('Gruß Anna')
    expect(writtenOn(makeStub({ path: 'a', sha: '1', id: 'karte', type: 'object', title: 'Karte', written: 'Gruß Anna' }))).toBe('Gruß Anna')
  })
  it('shows a changed text as "Abschrift", not as a change of the files', () => {
    const changes = fieldChanges(text(), text('    transcript:\n      text: Gruß\n      model: m\n'))
    expect(changes.map((c) => [c.label, c.after])).toEqual([['Abschrift', 'Gruß']])
  })
})

describe('the picture beside its text', () => {
  beforeAll(() => {
    globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
    Element.prototype.animate ??= (() => ({ cancel() {}, finished: Promise.resolve() })) as never
  })
  let shown: Record<string, unknown> | undefined
  afterEach(() => {
    if (shown) unmount(shown)
    shown = undefined
    document.body.innerHTML = ''
  })
  function open(transcript?: Transcript) {
    const tiles = ['aa', 'bb'].map((sha256) => ({ sha256, name: sha256, preview: 'http://localhost/p.jpg', entry: { width: 800, height: 600 } }))
    const reads: string[] = []
    const props = $state({
      tiles, start: 0, files: withTranscript([{ sha256: 'aa' }, { sha256: 'bb' }], 'aa', transcript), running: [] as string[], said: {}, today: '2026-12-23', by: 'anna',
      read: (file: Record<string, unknown>) => { reads.push(String(file.sha256)) },
      onchange: (sha: string, next: Transcript | undefined) => { props.files = withTranscript(props.files, sha, next) },
      onclose: () => {},
    })
    shown = mount(TranscriptView, { target: document.body, props })
    flushSync()
    const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label)
    const area = () => document.querySelector('textarea')!
    const type = (value: string) => { area().value = value; area().dispatchEvent(new Event('input', { bubbles: true })); flushSync() }
    const click = (label: string) => { button(label)!.click(); flushSync() }
    return { props, reads, button, click, area, type, state: () => document.querySelector('.state')?.textContent }
  }

  it('is not checked until a person says so', () => {
    const v = open({ text: 'Gruß', model: 'm' })
    expect(v.state()).toBe('ungeprüft')
    v.type('Gruß Anna')
    expect(v.state()).toBe('ungeprüft')
    v.click('Geprüft')
    expect(v.state()).toBe('geprüft')
    expect(v.props.files[0].transcript).toEqual({ text: 'Gruß Anna', model: 'm', checked: { at: '2026-12-23', by: 'anna' } })
    expect(v.button('Geprüft')).toBeUndefined()
  })
  it('has the file read that is shown, and each page has its own text', () => {
    const v = open({ text: 'Gruß', model: 'm' })
    expect(v.button('Abschreiben')).toBeUndefined()
    v.click('Nächste Datei')
    expect(v.area().value).toBe('')
    v.click('Abschreiben')
    expect(v.reads).toEqual(['bb'])
    v.props.running = ['bb']
    flushSync()
    expect(v.button('Abschreiben')!.getAttribute('aria-busy')).toBe('true')
    expect(v.area().readOnly).toBe(true)
  })
  it('takes a text a person writes, without a doubt about it, and an empty one away', () => {
    const v = open()
    v.type('Selbst gelesen')
    expect(v.props.files[0].transcript).toEqual({ text: 'Selbst gelesen' })
    expect(v.state()).toBeUndefined()
    v.type(' ')
    expect('transcript' in v.props.files[0]).toBe(false)
  })
  it('turns the picture', () => {
    const v = open()
    const picture = document.querySelector<HTMLElement>('.picture')!
    v.click('Drehen')
    expect(picture.style.transform).toContain('rotate(90deg)')
    expect(document.querySelector<HTMLElement>('.frame')!.style.width).toBe(picture.style.height)
  })
})
