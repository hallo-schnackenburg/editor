import { describe, expect, it, vi } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'
import { PATH } from './ids.js'

const ERIKA = PATH.erika

async function started(api = new FakeApi()) {
  const ws = new Workspace(api)
  ws.mirror = false
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive()
  return { api, ws }
}
const textOf = async (api: FakeApi, path: string, branch?: string) => (await api.entry(path, branch))?.text
const rename = async (ws: Workspace, to: string) => {
  await ws.select(ERIKA)
  ws.edit(ws.selected!.text.replace(/^  - value: .*$/m, `  - value: ${to}`))
}

describe('the switch "Direkt" at the main version', () => {
  it('is off at the start: a change makes a submission', async () => {
    const { api, ws } = await started()
    expect(ws.direct).toBe(false)
    await rename(ws, 'Erika M.')
    await ws.finish()
    expect(ws.draft).toBeDefined()
    expect(await textOf(api, ERIKA)).not.toContain('Erika M.')
  })

  it('saves straight into the main version, again and again, and makes no submission', async () => {
    const { api, ws } = await started()
    ws.direct = true
    for (const name of ['Erika M.', 'Erika N.']) {
      await rename(ws, name)
      expect(await ws.finish()).toBe(true)
      expect(await textOf(api, ERIKA)).toContain(name)
    }
    expect([ws.branch, ws.dirty, ws.changes]).toEqual([undefined, [], []])
    expect(await api.submissions()).toHaveLength(1)
  })

  it('holds for deleting too, with the references that go with it', async () => {
    const { api, ws } = await started()
    ws.direct = true
    await ws.select(PATH.osterfeuer)
    expect(await ws.remove()).toBe(true)
    await vi.waitFor(async () => expect(await textOf(api, PATH.osterfeuer)).toBeUndefined())
    expect(await api.submissions()).toHaveLength(1)
    expect(ws.entries.some((e) => e.path === PATH.osterfeuer)).toBe(false)
  })

  it('does nothing while a submission is worked on', async () => {
    const { api, ws } = await started()
    ws.direct = true
    await ws.work(ws.submissions[0]!)
    expect(ws.straight).toBe(false)
    await rename(ws, 'Erika M.')
    await ws.finish()
    expect(await textOf(api, ERIKA)).not.toContain('Erika M.')
    expect(await textOf(api, ERIKA, ws.branch)).toContain('Erika M.')
  })

  it('does not save an entry that is not complete, and says what is missing', async () => {
    const { api, ws } = await started()
    ws.direct = true
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace(/^name:\n  - value: .*\n/m, ''))
    const direct = vi.spyOn(api, 'direct')
    expect(await ws.sync()).toBe(false)
    expect(direct).not.toHaveBeenCalled()
    expect(ws.error).toMatch(/noch nicht vollständig: Name fehlt/)
    expect(ws.dirty).toHaveLength(1)
  })

  it('writes over nobody: what somebody else changed meanwhile makes a submission, from the state that was seen, and the header says so', async () => {
    const { api, ws } = await started()
    ws.direct = true
    await rename(ws, 'Erika M.')
    const other = (await textOf(api, ERIKA))!.replace(/^  - value: .*$/m, '  - value: Erika von Bernd')
    await api.direct([{ path: ERIKA, text: other }], [], { [ERIKA]: (await api.entry(ERIKA))!.sha })
    const commit = vi.spyOn(api, 'commit')
    const seen = (await new FakeApi().index()).commit
    expect(await ws.finish()).toBe(true)
    expect(await textOf(api, ERIKA)).toContain('Erika von Bernd')
    expect(ws.draft).toMatchObject({ author: 'anna', state: 'draft' })
    expect(await textOf(api, ERIKA, ws.branch)).toContain('Erika M.')
    expect(commit.mock.calls[0]![5]).toBe(seen)
    expect(ws.busy.list).toMatchObject([{ label: 'Direkt speichern', error: expect.stringContaining('von jemand anderem geändert') }])
  })

  it('takes the change back into the editor when the server cannot be reached', async () => {
    const { api, ws } = await started()
    ws.direct = true
    api.direct = async () => Promise.reject(new Error('Kein Netz.'))
    await rename(ws, 'Erika M.')
    expect(await ws.finish()).toBe(false)
    expect(ws.dirty.map((e) => e.path)).toEqual([ERIKA])
    expect(ws.branch).toBeUndefined()
    expect(ws.error).toBe('Kein Netz.')
    ws.signedOut()
  })

  it('goes off when a name is given for a new submission', async () => {
    const { ws } = await started()
    ws.direct = true
    await ws.rename('Fest')
    expect(ws.direct).toBe(false)
  })
})
