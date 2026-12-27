// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, describe, expect, it } from 'vitest'
import Select from '../src/Select.svelte'

const options = [
  { value: '', label: '–' },
  { value: 'photo', label: 'Foto' },
  { value: 'film', label: 'Film' },
  { value: 'letter', label: 'Brief' },
]

describe('the choice among known values', () => {
  let shown: Record<string, unknown> | undefined
  afterEach(() => {
    if (shown) void unmount(shown)
    shown = undefined
  })

  function make(value = 'photo') {
    const got: string[] = []
    const props = $state({ value, options, label: 'Typ', onchange: (v: string) => { got.push(v); props.value = v } })
    shown = mount(Select, { target: document.body, props })
    flushSync()
    const field = document.querySelector<HTMLButtonElement>('[role="combobox"]')!
    const settle = async () => { flushSync(); await tick(); await tick() }
    return {
      got,
      field,
      rows: () => [...document.querySelectorAll('[role="option"]')].map((o) => `${o.textContent}${o.classList.contains('active') ? '*' : ''}`),
      text: () => field.querySelector('.shown')?.textContent,
      click: async (el: Element) => { (el as HTMLElement).click(); await settle() },
      key: async (key: string) => { field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await settle() },
    }
  }

  it('opens at the chosen one and takes a click', async () => {
    const s = make()
    expect([s.text(), s.rows()]).toEqual(['Foto', []])
    await s.click(s.field)
    expect(document.activeElement).toBe(s.field)
    expect(s.rows()).toEqual(['–', 'Foto*', 'Film', 'Brief'])
    await s.click(document.querySelectorAll('[role="option"]')[3])
    expect([s.got, s.rows(), s.text()]).toEqual([['letter'], [], 'Brief'])
  })

  it('works with the keys alone', async () => {
    const s = make()
    await s.key('ArrowDown')
    await s.key('ArrowDown')
    expect(s.got).toEqual([])
    await s.key('Enter')
    expect([s.got, s.rows()]).toEqual([['film'], []])
    await s.key('ArrowDown')
    await s.key('Home')
    await s.key('Escape')
    expect([s.got, s.rows(), s.text()]).toEqual([['film'], [], 'Film'])
  })

  it('goes to what is typed, the same letter again to the next one', async () => {
    const s = make('')
    await s.key('f')
    await s.key('f')
    expect(s.got).toEqual(['photo', 'film'])
  })

  it('is the only one: no select box of the system in the app', () => {
    const files = readdirSync(`${process.cwd()}/src`).filter((f) => f.endsWith('.svelte'))
    expect(files.filter((f) => /<select\b/.test(readFileSync(`${process.cwd()}/src/${f}`, 'utf8')))).toEqual([])
  })
})
