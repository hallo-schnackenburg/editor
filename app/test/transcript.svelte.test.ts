// @vitest-environment jsdom
import type { Transcript } from '@editor/core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Activities } from '../src/activity.svelte.js'
import TranscriptView from '../src/TranscriptView.svelte'
import { fieldChanges } from '../src/diff.js'
import { FakeApi } from '../src/fake.js'
import { makeEntry, makeStub, withText, withTranscript, writtenOn, type Entry } from '../src/logic.js'
import { MemoryTextStore } from '../src/texts.js'
import { Transcriber } from '../src/transcriber.svelte.js'
import { combined, type Reading } from '../src/transcript.js'
import { Workspace } from '../src/workspace.svelte.js'

const reading = (text: string, turn: Reading['turn'] = 0, ...sideways: string[]): Reading => ({ text, turn, sideways })
const both = (a: string, b: string) => combined(reading(a), reading(b))

describe('two readings put together', () => {
  it('leaves alone what both say, also with other punctuation, case and long s', () => {
    expect(both('## Nachricht\nLiebe Anna,\ndas Haus iſt groß.', '## Text\nLiebe anna\ndas Haus ist groß')).toBe('## Nachricht\nLiebe Anna,\ndas Haus iſt groß.')
  })
  it('doubts each word that the other reading does not have', () => {
    expect(both('Die Cottbuser sind hier', 'Die Cottbusser sind hier')).toBe('Die Cottbuser [?Cottbusser] sind hier')
    expect(both('Wir fahren morgen nach Hause', 'Wir fahren nach Hause')).toBe('Wir fahren morgen [?] nach Hause')
  })
  it('keeps with each word the one of the other reading that is most like it', () => {
    expect(both('mit herzlichen Grüßen an alle', 'mit herzlichsten Küssen, an alle')).toBe('mit herzlichen [?herzlichsten] Grüßen [?Küssen] an alle')
    expect(both('kommt am Montag an', 'kommt im nächsten Monat an')).toBe('kommt am [?im nächsten] Montag [?Monat] an')
    expect(both('das ganz neue Haus hier', 'das neu Haus hier')).toBe('das ganz [?] neue [?neu] Haus hier')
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
    expect(combined(first, second)).toBe('## Text\nnutzen Sie die Zeit [?Zert]\nrecht aus\n\n## Adresse\nFrau Stadtrat Floegel [?Flögel]')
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
  it('keeps the ends of the lines in running text, and compares without them', () => {
    expect(both('das ↵ ich das Pa↵cket erhalten ↵ habe', 'das ich ↵ das Packet erhalten\nhabe')).toBe('das ↵ ich das Pa↵cket erhalten ↵ habe')
    expect(both('Gruß an ↵ Anna ↵ heim', 'Gruß an ↵ Anne ↵ heim')).toBe('Gruß an ↵ Anna [?Anne] ↵ heim')
    expect(both('Eins ↵ [?], zwei', 'Eins ↵ zwei')).toBe('Eins [?] ↵ , zwei')
    expect(both('A', 'A\n\n## Rand\nviele Grüße ↵ von uns')).toBe('A\n\n## Rand\nviele Grüße [?] ↵ von uns [?]')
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
    expect((t.entry().data!.files as { transcript: Transcript }[])[0].transcript).toEqual({ text: 'Gruß Anna [?Anne]', model: 'm' })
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
    expect(writtenOn(makeEntry('a', text('    transcript:\n      text: "Gruß [?Grüße] Anna [?]"\n')))).toBe('Gruß Anna')
    expect(writtenOn(makeStub({ path: 'a', sha: '1', id: 'karte', type: 'object', title: 'Karte', written: true }), new Map([['1', 'Gruß Anna']]))).toBe('Gruß Anna')
  })
  it('finds a word that is divided at the end of a line', () => {
    expect(writtenOn(makeEntry('a', text('    transcript:\n      text: "das ↵ Pa↵cket [?] ↵ kam"\n')))).toBe('das Packet kam')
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
    const type = (value: string) => { area().focus(); area().value = value; area().dispatchEvent(new Event('input', { bubbles: true })); flushSync() }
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
  const settle = async () => { await new Promise((resolve) => setTimeout(resolve)); flushSync() }
  const picked = (v: ReturnType<typeof open>) => v.area().value.slice(v.area().selectionStart, v.area().selectionEnd)
  const press = async (v: ReturnType<typeof open>, key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
    ;(document.activeElement ?? v.area()).dispatchEvent(event)
    flushSync()
    await settle()
    return event.defaultPrevented
  }
  /** Typing over what is selected, as the browser does it. */
  const over = (v: ReturnType<typeof open>, word: string) => {
    for (const char of word) {
      const { value, selectionStart: from, selectionEnd: to } = v.area()
      v.area().value = value.slice(0, from) + char + value.slice(to)
      v.area().setSelectionRange(from + 1, from + 1)
      v.area().dispatchEvent(new Event('input', { bubbles: true }))
      flushSync()
    }
  }
  const stored = (v: ReturnType<typeof open>) => (v.props.files[0].transcript as Transcript).text

  it('goes from doubt to doubt: Return is right, typing replaces, the other reading can be taken', async () => {
    const v = open({ text: '## Nachricht\nLiebe [?] Anna, [?Anne] wir [...] morgn [?] heim [?hin]', model: 'm' })
    await settle()
    expect(v.area().value).toBe('Nachricht\nLiebe Anna, wir [...] morgn heim')
    expect(picked(v)).toBe('Liebe')
    expect(document.querySelector('[role=listbox]')).toBeNull()
    await press(v, 'Enter')
    expect(picked(v)).toBe('Anna')
    expect([...document.querySelectorAll('[role=option]')].map((o) => o.textContent)).toEqual(['Anna', 'Anne'])
    await press(v, 'ArrowDown')
    await press(v, 'Enter')
    expect(picked(v)).toBe('[...]')
    await press(v, 'Enter')
    expect(picked(v)).toBe('morgn')
    over(v, 'morgen')
    await press(v, 'Enter')
    expect(picked(v)).toBe('heim')
    expect(stored(v)).toBe('## Nachricht\nLiebe Anne, wir [...] morgen heim [?hin]')
    await press(v, 'Enter')
    expect(stored(v)).toBe('## Nachricht\nLiebe Anne, wir [...] morgen heim')
    expect(document.activeElement).toBe(v.button('Geprüft'))
  })
  it('leaves Return alone where no doubt is selected, and Tab goes over the doubts', async () => {
    const v = open({ text: 'Eins [?] zwei drei [?]', model: 'm' })
    await settle()
    expect(await press(v, 'Tab')).toBe(true)
    expect(picked(v)).toBe('drei')
    expect(await press(v, 'Tab')).toBe(false)
    await press(v, 'Tab', { shiftKey: true })
    expect(picked(v)).toBe('Eins')
    v.area().setSelectionRange(7, 7)
    expect(await press(v, 'Enter')).toBe(false)
    expect(stored(v)).toBe('Eins [?] zwei drei [?]')
  })
  it('puts in the end of a line with Shift and Return, within a word without spaces, and takes it back', async () => {
    const v = open({ text: 'Das Packet kam [?] an', model: 'm' })
    await settle()
    v.area().setSelectionRange(6, 6)
    expect(await press(v, 'Enter', { shiftKey: true })).toBe(true)
    expect(stored(v)).toBe('Das Pa↵cket kam [?] an')
    expect(v.area().selectionStart).toBe(7)
    v.area().setSelectionRange(11, 11)
    await press(v, 'Enter', { shiftKey: true })
    expect(stored(v)).toBe('Das Pa↵cket ↵ kam [?] an')
    expect([...document.querySelectorAll('.under .end')].map((e) => e.textContent)).toEqual(['↵', ' ↵'])
    expect(document.querySelector('.under')!.textContent).toBe(`${v.area().value}\n`)
    await press(v, 'z', { metaKey: true })
    expect(stored(v)).toBe('Das Pa↵cket kam [?] an')
  })
  it('confirms all that is selected, or everything, and takes it back', async () => {
    const v = open({ text: 'Eins [?] zwei [?] drei [?]', model: 'm' })
    await settle()
    v.area().setSelectionRange(0, 9)
    await press(v, 'Enter')
    expect(stored(v)).toBe('Eins zwei drei [?]')
    v.click('Alle stimmen')
    expect(stored(v)).toBe('Eins zwei drei')
    expect(v.button('Alle stimmen')).toBeUndefined()
    v.area().focus()
    await press(v, 'z', { metaKey: true })
    await press(v, 'z', { metaKey: true })
    expect(stored(v)).toBe('Eins [?] zwei [?] drei [?]')
    await press(v, 'z', { metaKey: true, shiftKey: true })
    expect(stored(v)).toBe('Eins zwei drei [?]')
  })
  it('undoes a word that was typed over in one go', async () => {
    const v = open({ text: 'Eins [?eine] zwei', model: 'm' })
    await settle()
    over(v, 'Einst')
    expect(stored(v)).toBe('Einst zwei')
    await press(v, 'z', { metaKey: true })
    expect(stored(v)).toBe('Eins [?eine] zwei')
    expect(picked(v)).toBe('Eins')
  })
  it('keeps the doubts that are left when the text is checked', async () => {
    const v = open({ text: 'Eins [?] zwei', model: 'm' })
    v.click('Geprüft')
    expect(stored(v)).toBe('Eins [?] zwei')
    expect(document.querySelectorAll('.under .doubt')).toHaveLength(1)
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

describe('the search for what is written', () => {
  const PATH = 'objects/z/z/01m9zzzzzzzzzzzzzzzzzzzzzz.yaml'
  const card = (said: string) => `id: 01m9zzzzzzzzzzzzzzzzzzzzzz\ntype: object:document\ntitle: Karte\nfiles:\n  - role: page\n    path: x\n    sha256: ${'a'.repeat(64)}\n    transcript:\n      text: ${said}\n`
  class Counting extends FakeApi {
    reads: string[][] = []
    async read(paths: string[], branch?: string) {
      this.reads.push(paths)
      return super.read(paths, branch)
    }
  }
  async function started(texts = new MemoryTextStore()) {
    const api = new Counting({ [PATH]: card('Gruß an Anna') })
    const ws = new Workspace(api, undefined, undefined, texts)
    ws.mirror = false
    await ws.start()
    ws.stopLive()
    return { api, ws, found: () => writtenOn(ws.entries.find((e) => e.path === PATH)!, ws.written) }
  }
  it('reads the texts when they are asked for, once, and leaves the entries unread', async () => {
    const { api, ws, found } = await started()
    expect(found()).toBe('')
    await ws.readWritten()
    expect(found()).toBe('Gruß an Anna')
    expect(api.reads).toEqual([[PATH]])
    await ws.readWritten()
    expect(api.reads).toHaveLength(1)
    expect(ws.entries.find((e) => e.path === PATH)!.unloaded).toBe(true)
  })
  it('takes them from the copy on this computer, if they are there', async () => {
    const texts = new MemoryTextStore()
    await (await started(texts)).ws.readWritten()
    const again = await started(texts)
    await again.ws.readWritten()
    expect(again.found()).toBe('Gruß an Anna')
    expect(again.api.reads).toEqual([])
  })
})
