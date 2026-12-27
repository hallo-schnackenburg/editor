// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import { entryPath } from '@editor/core'
import EntryForm from '../src/EntryForm.svelte'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { uid } from './ids.js'

// jsdom has none; the form measures its width with it.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

let shown: Record<string, unknown> | undefined
afterEach(() => {
  if (shown) unmount(shown)
  document.body.innerHTML = ''
})

async function form(type: string, text: string) {
  const id = uid('fest')
  const path = entryPath(type, id)
  const ws = new Workspace(new FakeApi({ [path]: `id: ${id}\n${text}` }))
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  await ws.ensure([path])
  ws.select(path)
  shown = mount(EntryForm, { target: document.body, props: { ws, ondone: () => {} } })
  flushSync()
  return ws
}

it.each([
  ['recurring', '#f-rule', 'event', 'type: event\nname:\n  - value: Fest\n'],
  ['upload', '#f-upload_until', 'folder', 'type: folder\nof: object\nsubtype: album\nname: Fest\n'],
])('"%s" is a switch beside its label: "%s" comes and goes with it', async (field, other, type, text) => {
  const ws = await form(type, text)
  const toggle = () => document.querySelector<HTMLInputElement>(`.head > .switch input#f-${field}[role="switch"]`)!
  const state = () => [toggle().checked, !!ws.selected?.data?.[field], !!document.querySelector(other)]
  expect(state()).toEqual([false, false, false])
  document.querySelector<HTMLElement>(`label[for="f-${field}"]`)!.click()
  flushSync()
  expect(state()).toEqual([true, true, true])
  toggle().click()
  flushSync()
  expect(state()).toEqual([false, false, false])
})

it('switched off by mistake, "Wiederkehrend" has its rule again', async () => {
  const rule = { rrule: 'FREQ=YEARLY;BYEASTER=-1', start: '2026-04-04' }
  const ws = await form('event', `type: event\nname:\n  - value: Fest\nrecurring: true\nrule:\n  rrule: ${rule.rrule}\n  start: "${rule.start}"\n`)
  const toggle = () => { document.querySelector<HTMLInputElement>('#f-recurring')!.click(); flushSync() }
  toggle()
  expect([ws.selected?.data?.recurring, ws.selected?.data?.rule]).toEqual([undefined, undefined])
  toggle()
  expect(ws.selected?.data?.rule).toEqual(rule)
})
