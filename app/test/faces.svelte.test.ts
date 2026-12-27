// @vitest-environment jsdom
import type { Value } from '@editor/core'
import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import DepictedField from '../src/DepictedField.svelte'
import Faces from '../src/Faces.svelte'
import { fieldChanges } from '../src/diff.js'
import { asSeen, hasFaces, makeEntry } from '../src/logic.js'
import { REF_CREATE } from '../src/refcreate.js'

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  HTMLElement.prototype.setPointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  Object.defineProperties(HTMLElement.prototype, { clientWidth: { configurable: true, get: () => 1000 }, clientHeight: { configurable: true, get: () => 700 } })
  Element.prototype.animate ??= (() => ({ cancel() {}, finished: Promise.resolve() })) as never
})

const at = (x: number, y = 0.5) => ({ x, y, w: 0.1, h: 0.1 })
const anna = makeEntry('entities/a/anna.yaml', 'id: anna\ntype: person\nname:\n  - value: Anna Beispiel\n')
const tile = { sha256: 'x', name: 'klasse.jpg', preview: 'http://localhost/p.jpg', entry: { width: 800, height: 600 } }

let shown: Record<string, unknown> | undefined
afterEach(() => {
  if (shown) unmount(shown)
  shown = undefined
  document.body.innerHTML = ''
})

function open(value: Value[], editable = true) {
  const props = $state({ tile, value, entries: [anna], onchange: editable ? (next: Value[]) => { props.value = next } : undefined, onclose: () => { closed = true } })
  let closed = false
  const made: string[] = []
  shown = mount(Faces, { target: document.body, props, context: new Map([[REF_CREATE, { allowed: () => true, make: (_: string, name: string) => { made.push(name); return `neu-${made.length}` } }]]) })
  flushSync()
  const frame = document.querySelector<HTMLElement>('.frame')!
  frame.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect
  const click = async (x: number, y: number) => {
    document.querySelector('.area')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
    await tick()
    flushSync()
  }
  const input = () => document.querySelector<HTMLInputElement>('.panel input')
  const type = (text: string) => {
    input()!.value = text
    input()!.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  const key = (name: string) => {
    input()!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    flushSync()
  }
  const people = () => $state.snapshot(props.value) as Value[]
  return { people, click, input, type, key, made, closed: () => closed, list: () => [...document.querySelectorAll('aside .who')].map((e) => e.textContent) }
}

describe('marking faces', () => {
  it('makes a mark with a click and asks for the name: a person who is there', async () => {
    const f = open([])
    await f.click(400, 300)
    expect(f.people()).toMatchObject([{ value: 'unknown', at: { x: 0.5, y: 0.5 } }])
    expect(document.activeElement).toBe(f.input())
    f.type('anna')
    f.key('Enter')
    expect(f.people()).toMatchObject([{ value: 'anna', at: { x: 0.5, y: 0.5 } }])
    expect(f.input()).toBeNull()
    expect(f.list()).toEqual(['Anna Beispiel'])
  })
  it('takes a name as a text, or makes the person', async () => {
    const f = open([])
    await f.click(400, 300)
    f.type('Frau Lehrerin')
    f.key('Enter')
    expect(f.people()).toMatchObject([{ value: 'other', label: 'Frau Lehrerin' }])
    await f.click(200, 300)
    f.type('Karl Neu')
    f.key('ArrowDown')
    f.key('Enter')
    expect(f.made).toEqual(['Karl Neu'])
    expect(f.people()[1]).toMatchObject({ value: 'neu-1', at: { x: 0.25 } })
  })
  it('leaves somebody unknown when the next face is clicked, and takes a mark back with Escape', async () => {
    const f = open([])
    await f.click(400, 300)
    await f.click(200, 300)
    expect(f.people().map((v) => v.value)).toEqual(['unknown', 'unknown'])
    f.key('Escape')
    expect(f.people().map((v) => v.at!.x)).toEqual([0.5])
    expect(f.closed()).toBe(false)
  })
  it('takes nobody by mistake: Enter in the empty field leaves the face unknown', async () => {
    const f = open([])
    await f.click(400, 300)
    expect(document.querySelector('.panel li')).toBeNull()
    f.key('Enter')
    expect(f.people().map((v) => v.value)).toEqual(['unknown'])
    expect(f.input()).toBeNull()
  })
  it('keeps what was typed when the next face is clicked', async () => {
    const f = open([])
    await f.click(400, 300)
    f.type('Otto')
    f.input()!.blur()
    flushSync()
    await f.click(200, 300)
    expect(f.people()).toMatchObject([{ value: 'other', label: 'Otto' }, { value: 'unknown' }])
    expect(f.input()).not.toBeNull()
  })
  it('moves a circle and makes it bigger, and letting go marks nobody', async () => {
    const f = open([{ value: 'anna', at: at(0.5) }])
    const pointer = (target: Element, type: string, x: number, y: number) => {
      target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }), { pointerId: 1 }))
      flushSync()
    }
    const drag = async (selector: string, dx: number, dy: number) => {
      const target = document.querySelector(selector)!
      pointer(target, 'pointerdown', 400, 300)
      pointer(target, 'pointermove', 400 + dx, 300 + dy)
      pointer(target, 'pointerup', 400 + dx, 300 + dy)
      await f.click(600, 500)
    }
    await drag('.ring', 80, 0)
    expect(f.people()).toHaveLength(1)
    expect(f.people()[0].at!.x).toBeGreaterThan(0.55)
    document.querySelector('.mark')!.dispatchEvent(new MouseEvent('pointerenter'))
    flushSync()
    await drag('.grip', 30, 30)
    expect(f.people()).toHaveLength(1)
    expect(f.people()[0].at!.w).toBeGreaterThan(0.1)
    pointer(document.querySelector('.area')!, 'pointerdown', 100, 100)
    pointer(document.querySelector('.area')!, 'pointerup', 100, 100)
    await f.click(100, 100)
    expect(f.people()).toHaveLength(2)
  })
  it('gives somebody who had no place yet the place of the next click, with all that was said', async () => {
    const f = open([{ value: 'anna', note: 'laut Otto' }])
    document.querySelector<HTMLElement>('aside .who')!.click()
    flushSync()
    await f.click(400, 300)
    expect(f.people()).toMatchObject([{ value: 'anna', note: 'laut Otto', at: { x: 0.5 } }])
  })
  it('shows only who it is when nothing can be changed', async () => {
    const f = open([{ value: 'anna', at: at(0.2) }, { value: 'unknown', at: at(0.1) }], false)
    await f.click(400, 300)
    expect(f.list()).toEqual(['Unbekannt', 'Anna Beispiel'])
    expect(document.querySelector('.remove, .panel')).toBeNull()
  })
})

it('lists the people in the form in the order of the rows, and names somebody unknown there', () => {
  let kept: Value[] = []
  const value: Value[] = [{ value: 'anna', at: at(0.8) }, { value: 'unknown', at: at(0.1), note: 'mit Hut' }]
  shown = mount(DepictedField, { target: document.body, props: { tile, width: 900, id: 'f-about', value, spec: { label: 'Abgebildet', kind: 'values', of: 'ref', ref: ['person'], many: true, free: true, sourced: true, at: true }, sources: {}, entries: [anna], make: () => 'neu', onchange: (v: Value[]) => (kept = v) } })
  flushSync()
  expect(document.body.textContent).not.toContain('fehlt')
  const input = document.querySelector<HTMLInputElement>('.combo input')!
  expect(input.placeholder).toBe('Unbekannt')
  input.focus()
  input.value = 'Otto'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  flushSync()
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  flushSync()
  expect(kept).toEqual([{ value: 'other', label: 'Otto', at: at(0.1), note: 'mit Hut' }, { value: 'anna', at: at(0.8) }])
})

describe('a picture with places and things', () => {
  const church = makeEntry('entities/a/kirche.yaml', 'id: kirche\ntype: place:building\nname:\n  - value: Kirche\n')
  const spec = { label: 'Abgebildet', kind: 'values', of: 'ref', ref: ['person', 'place', 'thing'], many: true, free: true, sourced: true, at: true }
  let field: { mark: () => void }
  function form(value: Value[]) {
    let kept = value
    field = shown = mount(DepictedField, { target: document.body, props: { tile, width: 900, id: 'f-about', value, spec, sources: {}, entries: [anna, church], make: () => 'neu', onchange: (v: Value[]) => (kept = v) } })
    flushSync()
    return () => kept
  }
  it('has faces to mark only when there are some, or somebody is named', () => {
    const has = (data: object) => hasFaces({ kind: 'image', about: [{ value: 'kirche' }], ...data }, [anna, church])
    expect([has({}), has({ faces: false }), has({ faces: true }), has({ about: [{ value: 'anna' }] }), has({ about: [{ value: 'unknown' }] })]).toEqual([false, false, true, true, true])
    expect(has({ kind: 'document', faces: true, about: [{ value: 'anna' }] })).toBe(false)
  })
  it('names the people from left to right, then the places and things', () => {
    expect(asSeen([{ value: 'kirche' }, { value: 'anna', at: at(0.8) }, { value: 'unknown', at: at(0.2) }], [anna, church]).map((v) => v.value)).toEqual(['unknown', 'anna', 'kirche'])
  })
  it('lists only the people while they are marked, and keeps the others', () => {
    const kept = form([{ value: 'kirche' }, { value: 'anna', at: at(0.5) }])
    field.mark()
    flushSync()
    expect([...document.querySelectorAll('aside .who')].map((e) => e.textContent)).toEqual(['Anna Beispiel'])
    document.querySelector<HTMLElement>('aside .remove')!.click()
    flushSync()
    expect(kept()).toEqual([{ value: 'kirche' }])
  })
})

it('is read as names in the list of changes', () => {
  const text = 'id: b\ntype: object:image\ntitle: B\n'
  const [change] = fieldChanges(text, `${text}about:\n  - value: anna\n  - value: unknown\n    at: {x: 0.1, y: 0.1, w: 0.1, h: 0.1}\n`, (id) => (id === 'anna' ? 'Anna Beispiel' : undefined))
  expect(change.label).toBe('Zeigt/Erwähnt')
  expect(JSON.stringify(change)).toContain('Anna Beispiel')
  expect(JSON.stringify(change)).toContain('Unbekannt')
})
