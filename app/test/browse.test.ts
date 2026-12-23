// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import Browse from '../src/Browse.svelte'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'

// jsdom measures nothing and has no ResizeObserver, which the form uses for its width.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

// The component in a real (jsdom) document: its effects run, unlike in the rendering on the server of the other tests.
let shown: Record<string, unknown> | undefined
afterEach(() => {
  if (shown) unmount(shown)
  shown = undefined
  document.body.innerHTML = ''
})

async function browse(prepare: (ws: Workspace) => void = () => {}) {
  const ws = new Workspace(new FakeApi())
  prepare(ws)
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  const target = document.createElement('div')
  document.body.append(target)
  shown = mount(Browse, { target, props: { ws } })
  flushSync()
  return { ws, target }
}

it('opens the form of a new entry and tells the workspace, without its effects going round in circles', async () => {
  const { ws, target } = await browse()
  Array.from(target.querySelectorAll('button')).find((b) => b.textContent?.trim().startsWith('Entitäten'))!.click() // the folder with the places
  flushSync()
  expect(() => {
    target.querySelector<HTMLButtonElement>('button[aria-label="Neu anlegen: Orte"]')!.click()
    flushSync()
  }).not.toThrow()
  expect(ws.formOpen).toBe(true)
  expect(ws.formPath).toBe(ws.selectedPath)
})

const GONE = 'entities/z/z/01kb4z8m3q7xv2n5r6t9c0zzzz.yaml'

it('says that a link points to no entry', async () => {
  const { ws } = await browse((ws) => {
    ws.route = { view: 'entry', path: GONE }
    ws.routeByLink = true
  })
  expect(ws.error).toBe('Unter dieser Adresse gibt es keinen Eintrag.')
})

it('says nothing when the address that points to no entry is the one kept from before (the page loaded again, the sign-in)', async () => {
  const { ws } = await browse((ws) => {
    ws.route = { view: 'entry', path: GONE }
  })
  expect(ws.error).toBeUndefined()
  expect(ws.selectedPath).toBeUndefined()
})
