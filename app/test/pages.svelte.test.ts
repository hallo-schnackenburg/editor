// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, describe, expect, it } from 'vitest'
import FilesField from '../src/FilesField.svelte'
import TranscriptField from '../src/TranscriptField.svelte'
import { Activities } from '../src/activity.svelte.js'
import { makeEntry, withText } from '../src/logic.js'
import { byName, dropped, layoutOf, placeName, readingCost, replaced, visible } from '../src/pages.js'
import { Transcriber } from '../src/transcriber.svelte.js'

const page = (sha256: string, num: number, more = {}) => ({ role: 'page', num, sha256, mime: 'image/jpeg', original_name: `${sha256}.jpg`, path: `files/${sha256}.jpg`, ...more })
const pages = (n: number) => Array.from({ length: n }, (_, i) => page(`p${i + 1}`, i + 1))
const order = (files: Record<string, unknown>[]) => files.map((f) => `${f.sha256}:${f.num}`)

describe('the pages of an object', () => {
  it('are laid out by their number', () => {
    expect([0, 1, 2, 3, 4, 24].map(layoutOf)).toEqual(['none', 'one', 'few', 'few', 'many', 'many'])
  })
  it('show what fits, always with the chosen one', () => {
    expect(visible(5, 5, 0)).toEqual([0, 1, 2, 3, 4])
    expect(visible(24, 6, 2)).toEqual([0, 1, 2, 3, 4])
    expect(visible(24, 6, 16)).toEqual([0, 1, 2, 3, 16])
  })
  it('have a name when there are several, a preview is none of them', () => {
    expect(placeName(pages(1), 'p1', true)).toBe('')
    expect(placeName(pages(3), 'p2', true)).toBe('Seite 2 von 3')
    const files = [{ ...page('x', 0), role: 'thumbnail' }, ...pages(2)]
    expect([placeName(files, 'x', true), placeName(files, 'p1', true)]).toEqual(['Vorschau', 'Seite 1 von 2'])
  })
  it('are numbered anew where one is dropped', () => {
    expect(order(dropped(pages(4), 'p4', 'p2', false, true))).toEqual(['p1:1', 'p4:2', 'p2:3', 'p3:4'])
    expect(order(dropped(pages(4), 'p1', 'p3', true, true))).toEqual(['p2:1', 'p3:2', 'p1:3', 'p4:4'])
    expect(order(dropped(pages(4), 'p1', 'p3', false, true))).toEqual(['p2:1', 'p1:2', 'p3:3', 'p4:4'])
    const same = pages(3)
    expect(dropped(same, 'p2', 'p1', true, true)).toBe(same)
  })
  it('keep their place when the file is replaced, not what was written on the old one', () => {
    const files = [page('p1', 1), page('p2', 2, { transcript: { text: 'Gruß' } })]
    const next = replaced(files, 'p2', { role: 'main', sha256: 'neu' })
    expect(next).toEqual({ files: [files[0], { role: 'page', num: 2, sha256: 'neu' }] })
    expect(replaced(files, 'p2', { sha256: 'p1' })).toHaveProperty('problem')
  })
  it('come in the order of their names', () => {
    expect(byName([{ name: 'scan_10' }, { name: 'scan_2' }]).map((f) => f.name)).toEqual(['scan_2', 'scan_10'])
  })
  it('say what reading them costs', () => {
    expect(readingCost(24)).toBe('Das kostet etwa 1,20 bis 2,40 $.')
  })
})

describe('the head of the form', () => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  const shown: Record<string, unknown>[] = []
  afterEach(() => {
    shown.splice(0).forEach((s) => void unmount(s))
    document.body.innerHTML = ''
  })
  const idle = { running: [], said: {}, available: true, reading: {}, read: () => {} }

  function form(files: Record<string, unknown>[], kind = 'document', writing = false) {
    const props = $state({ value: files, kind, writing, elsewhere: false, base: 'http://localhost/b', transcriber: idle as never, path: 'x', chosen: undefined as string | undefined, upload: (() => {}) as never, onchange: (next: Record<string, unknown>[]) => { props.value = next } })
    shown.push(mount(FilesField, { target: document.body, props: { ...props, get value() { return props.value }, get chosen() { return props.chosen }, set chosen(v) { props.chosen = v } } }))
    flushSync()
    const button = (label: string) => [...document.querySelectorAll<HTMLElement>('button, [role="button"]')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label)
    return { props, button, click: (label: string) => { button(label)!.click(); flushSync() }, about: () => document.querySelector('.about')?.textContent }
  }

  it('chooses a page with a click and says which one it is', () => {
    const f = form(pages(5))
    expect(f.about()).toContain('Seite 1 von 5')
    f.click('Seite 4 von 5')
    expect(f.props.chosen).toBe('p4')
    expect(f.about()).toContain('Seite 4 von 5 · p4.jpg')
  })
  it('takes a page out, numbers the others and goes to the next one', () => {
    const f = form(pages(3))
    f.click('Seite 2 von 3')
    expect([...document.querySelectorAll('.acts > *')].map((e) => e.textContent)).toEqual(['Öffnen', 'Entfernen', 'Ersetzen'])
    f.click('Entfernen')
    expect(order(f.props.value)).toEqual(['p1:1', 'p3:2'])
    expect(f.about()).toContain('Seite 2 von 2 · p3.jpg')
  })
  it('moves a page with Alt and an arrow', () => {
    const f = form(pages(3))
    f.button('Vergrößern')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true }))
    flushSync()
    expect(order(f.props.value)).toEqual(['p2:1', 'p1:2', 'p3:3'])
  })
  it('has no room for a second file in a picture, and none of the words of the schema', () => {
    form([page('a', 1, { role: 'main' })], 'image')
    expect(document.querySelector('.add')).toBeNull()
    expect(document.body.textContent).not.toContain('main')
  })

  it('offers to read a picture only when something is written on it', () => {
    const photo = [page('a', 1, { role: 'main', variants: [{ kind: 'preview', path: 'a.jpg' }] })]
    expect(form(photo, 'image').button('Abschreiben')).toBeUndefined()
    document.body.innerHTML = ''
    expect(form(photo, 'image', true).button('Abschreiben')).toBeDefined()
    document.body.innerHTML = ''
    expect(form(photo, 'document', true).button('Abschreiben')).toBeUndefined()
  })

  it('offers to mark faces beside the picture, before what is done with the file, and shows the marks', () => {
    let marked = 0
    const props = { value: [page('a', 1, { role: 'main', variants: [{ kind: 'preview', path: 'a.jpg' }] })], kind: 'image', writing: true, people: [{ value: 'unknown', at: { x: 0.5, y: 0.5, w: 0.1, h: 0.2 } }, { value: 'anna' }], onmark: () => marked++, elsewhere: false, base: 'http://localhost/b', transcriber: idle as never, path: 'x', upload: (() => {}) as never, onchange: () => {} }
    shown.push(mount(FilesField, { target: document.body, props }))
    flushSync()
    const acts = [...document.querySelectorAll<HTMLElement>('.acts > *')]
    expect(acts.map((e) => e.textContent)).toEqual(['Abschreiben', 'Gesichter markieren', 'Öffnen', 'Entfernen', 'Ersetzen'])
    acts[1].click()
    expect(marked).toBe(1)
    expect([...document.querySelectorAll<HTMLElement>('.ring')].map((e) => [e.style.left, e.style.top])).toEqual([['45%', '40%']])
  })

  it('asks before it reads all pages, and reads them one after the other', async () => {
    let entry = makeEntry('objects/k.yaml', `id: k\ntype: object:document\ntitle: K\nfiles:\n${['aa', 'bb', 'cc'].map((s, i) => `  - role: page\n    num: ${i + 1}\n    sha256: ${s}\n    mime: image/jpeg\n`).join('')}`)
    const files = () => entry.data!.files as Record<string, unknown>[]
    const ws = { busy: new Activities(), editable: true, formPath: 'objects/k.yaml', get entries() { return [entry] }, ensure: async () => {}, setTextOf: (_: string, next: string) => (entry = withText(entry, next)), sync: async () => {} }
    let [now, most, calls] = [0, 0, 0]
    const transcriber = new Transcriber(ws as never, { transcribe: async () => { calls++; most = Math.max(most, ++now); await tick(); now--; return { text: 'Gruß', turn: 0, sideways: [], model: 'm' } } } as never, async () => 'AAAA')
    shown.push(mount(TranscriptField, { target: document.body, props: { files: files(), file: files()[0], transcriber, path: entry.path, editable: true, onopen: () => {} } }))
    flushSync()
    const click = (label: string) => { [...document.querySelectorAll('button')].find((b) => b.textContent === label)!.click(); flushSync() }
    click('Alle abschreiben')
    expect(calls).toBe(0)
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('3 Seiten abschreiben?')
    click('Ja, abschreiben')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect([calls, most, transcriber.reading]).toEqual([6, 1, {}])
    expect(files().map((f) => (f.transcript as { text: string }).text)).toEqual(['Gruß', 'Gruß', 'Gruß'])
  })
  it('stops reading at a page that fails, and when somebody says so', async () => {
    const make = (transcribe: () => Promise<unknown>) => {
      const entry = makeEntry('objects/k.yaml', 'id: k\ntype: object:document\ntitle: K\nfiles: []\n')
      return new Transcriber({ busy: new Activities(), editable: true, entries: [entry], ensure: async () => {}, setTextOf: () => {}, sync: async () => {} } as never, { transcribe } as never, async () => 'AAAA')
    }
    let calls = 0
    const bad = make(async () => { calls++; throw new Error('Kaputt') })
    await bad.readAll('objects/k.yaml', pages(3))
    expect([calls, bad.reading]).toEqual([1, {}])
    calls = 0
    const stopped = make(async () => { calls++; stopped.stop('objects/k.yaml'); return { text: '', turn: 0, sideways: [], model: 'm' } })
    await stopped.readAll('objects/k.yaml', pages(3))
    expect(calls).toBe(2)
  })
})
