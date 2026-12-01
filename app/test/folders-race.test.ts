import { expect, it } from 'vitest'
import { FakeApi } from '../src/fake.js'
import { Workspace } from '../src/workspace.svelte.js'

it('keeps the topic folders it has changed when a read that began before brings the older ones', async () => {
  const ws = new Workspace(new FakeApi())
  await ws.start()
  ws.stopLive()
  const title = await ws.createTopic('Allgemein')
  const before = { ...ws.folders }
  expect(before[title]).toBeDefined()
  // A read is under way while the topic is renamed: it must not undo the renaming.
  const reading = ws.load({ quiet: true })
  await ws.renameTopic(title, 'Allgemeines')
  await reading
  expect(Object.values(ws.folders)).toContain('Allgemeines')
  expect(Object.values(ws.folders)).not.toContain('Allgemein')
})
