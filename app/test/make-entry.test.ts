import { expect, it } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { idOf, titleOf, typeOf } from '../src/logic.js'
import { Workspace } from '../src/workspace.svelte.js'

it('makes an entry on the fly: only the name is set, nothing is opened or guessed', async () => {
  const ws = new Workspace(new FakeApi())
  await ws.start()
  ws.stopLive()
  const before = ws.selectedPath
  const id = ws.make('person', 'Klaus Reinecke')
  const made = ws.entries.find((e) => idOf(e) === id)!
  expect(typeOf(made)).toBe('person')
  expect(titleOf(made)).toBe('Klaus Reinecke')
  expect(ws.selectedPath).toBe(before)
  const again = ws.make('person', 'Klaus Reinecke')
  expect(again).not.toBe(id)
  expect(new Set(ws.entries.map((e) => e.path)).size).toBe(ws.entries.length)
})

it('makes a place without a kind and without a parent', async () => {
  const ws = new Workspace(new FakeApi())
  await ws.start()
  ws.stopLive()
  const id = ws.make('place', 'Alter Hafen')
  const made = ws.entries.find((e) => idOf(e) === id)!
  expect(made.data?.kind).toBeUndefined()
  expect(made.data?.parent).toBeUndefined()
})
