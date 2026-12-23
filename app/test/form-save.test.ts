import { describe, expect, it } from 'vitest'
import { entryPath } from '@editor/core'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { setValue } from '../src/logic.js'
import { uid } from './ids.js'

const OPEN = uid('form-open')
const OTHER = uid('form-other')
const seed = {
  [entryPath('place', OPEN)]: `id: ${OPEN}\ntype: place\nkind: locality\nname:\n  - value: Schützenplatz\n`,
  [entryPath('place', OTHER)]: `id: ${OTHER}\ntype: place\nkind: locality\nname:\n  - value: Marktplatz\n`,
}

async function started() {
  const ws = new Workspace(new FakeApi(seed))
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  await ws.ensure([entryPath('place', OPEN), entryPath('place', OTHER)])
  return ws
}

const change = (ws: Workspace, path: string, address: string) => {
  const entry = ws.entries.find((e) => e.path === path)!
  ws.setTextOf(path, setValue(entry, 'address', 'string', address))
}

describe('what is saved while a form is open', () => {
  it('keeps the changes of the open entry in the form, and saves the changes to other entries at once', async () => {
    const ws = await started()
    ws.select(entryPath('place', OPEN))
    ws.formPath = entryPath('place', OPEN)
    change(ws, entryPath('place', OPEN), 'Am Schützenplatz')
    change(ws, entryPath('place', OTHER), 'Am Markt')
    expect(await ws.sync({ wait: false })).toBe(true)
    await ws.sync()
    expect(ws.dirty.map((e) => e.path)).toEqual([entryPath('place', OPEN)])
  })

  it('saves the open entry with the form itself ("Speichern")', async () => {
    const ws = await started()
    ws.select(entryPath('place', OPEN))
    ws.formPath = entryPath('place', OPEN)
    change(ws, entryPath('place', OPEN), 'Am Schützenplatz')
    expect(await ws.finish(undefined, { wait: false })).toBe(true)
    await ws.sync()
    expect(ws.dirty).toEqual([])
  })

  it('saves everything again once no form is open', async () => {
    const ws = await started()
    ws.select(entryPath('place', OPEN))
    ws.formPath = entryPath('place', OPEN)
    change(ws, entryPath('place', OPEN), 'Am Schützenplatz')
    await ws.sync()
    expect(ws.dirty).toHaveLength(1)
    ws.formPath = undefined
    await ws.sync()
    expect(ws.dirty).toEqual([])
  })
})
