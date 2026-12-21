// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import PeriodInput from '../src/PeriodInput.svelte'

let shown: Record<string, unknown> | undefined
afterEach(() => {
  if (shown) unmount(shown)
  document.body.innerHTML = ''
})

/** The field for a date with the value the entry has; what is typed goes to `kept`. */
function field(value: string | undefined, date: string | undefined) {
  const kept: (string | undefined)[] = []
  shown = mount(PeriodInput, { target: document.body, props: { value, date, onchange: (next: string | undefined) => kept.push(next) } })
  flushSync()
  const input = document.querySelector('input')!
  const type = (text: string) => {
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    return kept.at(-1)
  }
  return { input, type }
}

it('takes a date as people write it, also an inexact one, and shows it like that', () => {
  const { input, type } = field('1888~', 'f-born')
  expect(input.value).toBe('um 1888')
  expect(type('14.7.1888')).toBe('1888-07-14')
  expect(type('1880er')).toBe('188X')
  expect(type('')).toBeUndefined()
})

it('passes on what is no date, so that the entry says it: also an open period', () => {
  const { input, type } = field(undefined, 'f-born')
  expect(type('irgendwann')).toBe('irgendwann')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(type('seit 1888')).toBe('seit 1888')
})

it('keeps to itself what is no period, in a field for a period', () => {
  const { type } = field(undefined, undefined)
  expect(type('seit 1888')).toBe('1888/..')
  expect(type('irgendwann')).toBe('1888/..')
})

it('marks what the entry already has and is no date', () => {
  expect(field('irgendwann', 'f-born').input.getAttribute('aria-invalid')).toBe('true')
})
