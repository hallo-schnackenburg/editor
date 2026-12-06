// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { arrowList } from '../src/keys.js'

const SPEC = { selector: '.row > button.entry, .row > button.folder', current: '.row.active', passive: 'button.folder' }

function list() {
  const box = document.createElement('div')
  box.innerHTML =
    '<div class="row active"><button class="entry" id="a">A</button><button class="plus" id="p">+</button></div>' +
    '<div class="row"><button class="folder" id="g" aria-expanded="false">G</button></div>' +
    '<div class="row"><button class="entry" id="b">B</button></div>' +
    '<div class="row"><input id="f" /><button class="entry" id="c">C</button></div>'
  document.body.append(box)
  const clicked: string[] = []
  box.addEventListener('click', (e) => clicked.push((e.target as HTMLElement).id))
  const press = (from: string | undefined, key: string, init: KeyboardEventInit = {}) => {
    const el = from ? box.querySelector<HTMLElement>(`#${from}`)! : document.body
    el.focus()
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    el.dispatchEvent(event)
    return event
  }
  return { box, clicked, press }
}

describe('cursor keys in a list', () => {
  it('moves through the rows in order, folders only get the focus (a click would open or close them)', () => {
    const { box, clicked, press } = list()
    const action = arrowList(box, SPEC)
    press('a', 'ArrowDown')
    expect(document.activeElement?.id).toBe('g')
    press('g', 'ArrowDown')
    expect(document.activeElement?.id).toBe('b')
    press('b', 'ArrowUp')
    expect(document.activeElement?.id).toBe('g')
    press('g', 'ArrowUp')
    expect(document.activeElement?.id).toBe('a')
    expect(clicked).toEqual(['b', 'a'])
    action.destroy()
  })
  it('selects a folder that has an entry in its own way, so that a click does not open it', () => {
    const { box, clicked, press } = list()
    box.querySelector('#b')!.setAttribute('aria-expanded', 'false')
    ;(box.querySelector('#b')!.closest('.row') as HTMLElement).dataset.path = 'folders/b.yaml'
    const chosen: string[] = []
    const action = arrowList(box, { ...SPEC, select: (row) => (row.matches('[aria-expanded]') ? (chosen.push((row.closest('.row') as HTMLElement).dataset.path!), true) : false) })
    press('g', 'ArrowDown')
    expect(document.activeElement?.id).toBe('b')
    expect(chosen).toEqual(['folders/b.yaml'])
    expect(clicked).toEqual([])
    action.destroy()
  })
  it('goes to what a row lies in with left, when the row is not open itself', () => {
    const { box, press } = list()
    const went: string[] = []
    const action = arrowList(box, { ...SPEC, back: (row) => (went.push(row.id), true) })
    expect(press('b', 'ArrowLeft').defaultPrevented).toBe(true)
    expect(went).toEqual(['b'])
    box.querySelector('#g')!.setAttribute('aria-expanded', 'true')
    press('g', 'ArrowLeft')
    expect(went).toEqual(['b'])
    action.destroy()
  })
  it('opens a closed folder with right and closes an open one with left', () => {
    const { box, clicked, press } = list()
    const action = arrowList(box, SPEC)
    press('g', 'ArrowRight')
    expect(clicked).toEqual(['g'])
    press('g', 'ArrowLeft')
    expect(clicked).toEqual(['g'])
    box.querySelector('#g')!.setAttribute('aria-expanded', 'true')
    press('g', 'ArrowLeft')
    expect(clicked).toEqual(['g', 'g'])
    action.destroy()
  })
  it('goes on from the selected row when nothing has the focus (a click does not focus a button in every browser)', () => {
    const { box, clicked, press } = list()
    const action = arrowList(box, SPEC)
    box.dispatchEvent(new Event('pointerdown'))
    ;(document.activeElement as HTMLElement | null)?.blur()
    const event = press(undefined, 'ArrowDown')
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement?.id).toBe('g')
    expect(clicked).toEqual([])
    action.destroy()
  })
  it('goes on from a button that is no row, and leaves the ends alone', () => {
    const { box, press } = list()
    const action = arrowList(box, SPEC)
    press('p', 'ArrowDown')
    expect(document.activeElement?.id).toBe('g')
    expect(press('a', 'ArrowUp').defaultPrevented).toBe(false)
    action.destroy()
  })
  it('leaves the keys to a field and ignores other keys and modifiers', () => {
    const { box, clicked, press } = list()
    const action = arrowList(box, SPEC)
    expect(press('f', 'ArrowDown').defaultPrevented).toBe(false)
    expect(press('a', 'Enter').defaultPrevented).toBe(false)
    expect(press('a', 'ArrowDown', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(clicked).toEqual([])
    action.destroy()
  })
  it('does nothing any more when the list is gone', () => {
    const { box, clicked, press } = list()
    arrowList(box, SPEC).destroy()
    press('a', 'ArrowDown')
    expect(clicked).toEqual([])
  })

  it('right on a row opens it and calls enter; on one that is open already it only calls enter', () => {
    const { box, clicked, press } = list()
    const entered: string[] = []
    const action = arrowList(box, { ...SPEC, enter: (row) => entered.push(row.id) })
    press('g', 'ArrowRight')
    expect(clicked).toEqual(['g'])
    expect(entered).toEqual(['g'])
    box.querySelector('#g')!.setAttribute('aria-expanded', 'true')
    press('g', 'ArrowRight')
    expect(clicked).toEqual(['g'])
    expect(entered).toEqual(['g', 'g'])
    action.destroy()
  })

  it('lets the innermost of two lists handle a click that marks the list for the keys', () => {
    const outer = document.createElement('div')
    outer.innerHTML = '<button class="card" id="o1">1</button><div class="inner"><button class="item" id="i1">a</button><button class="item" id="i2">b</button></div>'
    document.body.append(outer)
    const inner = outer.querySelector<HTMLElement>('.inner')!
    const clicked: string[] = []
    outer.addEventListener('click', (e) => clicked.push((e.target as HTMLElement).id))
    const a = arrowList(inner, { selector: '.item', current: '.none' })
    const b = arrowList(outer, { selector: 'button.card', current: '.none', passive: 'button.card' })
    inner.querySelector('#i1')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    document.body.focus()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    // Nothing had the focus: the list that was clicked last (the inner one) goes on from its first item... which has no selected row, so from the start.
    expect(clicked).toEqual(['i1'])
    a.destroy()
    b.destroy()
  })

  it('leaves the keys alone while something modal is open', () => {
    const { box, clicked, press } = list()
    const action = arrowList(box, SPEC)
    const modal = document.createElement('div')
    modal.setAttribute('aria-modal', 'true')
    document.body.append(modal)
    press('a', 'ArrowDown')
    expect(clicked).toEqual([])
    expect(document.activeElement?.id).toBe('a')
    modal.remove()
    press('a', 'ArrowDown')
    expect(document.activeElement?.id).toBe('g')
    action.destroy()
  })
})
