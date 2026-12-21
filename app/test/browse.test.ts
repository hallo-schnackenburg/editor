// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import Browse from '../src/Browse.svelte'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'

// The component in a real (jsdom) document: its effects run, unlike in the rendering on the server of the other tests.
let shown: Record<string, unknown> | undefined
afterEach(() => {
  if (shown) unmount(shown)
  shown = undefined
  document.body.innerHTML = ''
})

async function browse() {
  const ws = new Workspace(new FakeApi())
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
