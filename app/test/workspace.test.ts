import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, PENDING, SignedOut, type Api } from '../src/api.js'
import { FakeApi } from '../src/fake.js'
import type { News } from '../src/live.js'
import { entryPath, nameOf } from '@editor/core'
import { idOf, titleOf } from '../src/logic.js'
import { MemoryTextStore, type TextStore } from '../src/texts.js'
import { NEWS_GATHER_MS, POLL_MS, Workspace, defaultName } from '../src/workspace.svelte.js'
import { PATH } from './ids.js'

const ERIKA = PATH.erika
const FEST = 'submission/anna/fest'
const PARENT = '01kb4z8m3q7xv2n5r6t9c0pq6a'

async function started(api: Api = new FakeApi(), mirror = false, texts?: TextStore) {
  const ws = new Workspace(api, undefined, undefined, texts)
  ws.mirror = mirror
  ws.bundleFrom = 0
  await ws.start()
  ws.stopLive() // no timers left behind
  return ws
}
/** Makes a change to Erika and a new place, so that there is something to make a submission of. */
async function someChanges(ws: Workspace): Promise<string> {
  await ws.select(ERIKA)
  ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
  ws.create('place', 'Alte Fähre')
  return ws.selectedPath!
}

describe('starting', () => {
  it('loads the database and the submissions once somebody is signed in; changes can be made at once', async () => {
    const ws = await started()
    expect(ws.user?.login).toBe('anna')
    expect(ws.entries).toHaveLength(9)
    expect(ws.submissions.map((c) => [c.name, c.author, c.state])).toEqual([['Feuerwehr Texte', 'bernd', 'submitted']])
    expect(ws.branch).toBeUndefined()
    expect(ws.editable).toBe(true)
    expect(ws.changes).toEqual([])
  })

  it('stays at the sign-in when nobody is', async () => {
    const api = new FakeApi()
    api.me = async () => null
    const ws = await started(api)
    expect(ws.user).toBeNull()
    expect(ws.entries).toEqual([])
    expect(ws.editable).toBe(false)
  })
})

describe('the changes', () => {
  it('are the difference to the base: what was made, changed and deleted; the server gets to know when the entry is finished', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    const faehre = await someChanges(ws)
    expect(ws.changes).toEqual([]) // typed, not finished: no change, nothing at the server
    expect((await api.submissions()).length).toBe(1)
    await ws.select(PATH.osterfeuer)
    expect(await ws.remove()).toBe(true) // deleting saves, with everything that is waiting
    expect(ws.changes.map((e) => [e.kind, e.entry.path])).toEqual([
      ['new', faehre],
      ['changed', PATH.tradition], // the references to the deleted entry are taken out
      ['changed', ERIKA],
      ['changed', 'objects/a/e/01kb4z8m3q7xv2n5r6t9c0d1ae.yaml'],
      ['removed', PATH.osterfeuer],
    ])
    expect(ws.entries.some((e) => e.path === PATH.osterfeuer)).toBe(false)
    expect(ws.selected).toBeUndefined()
    expect(ws.dirty).toEqual([])
    expect(ws.draft).toMatchObject({ author: 'anna', state: 'draft' })
  })

  it('can be taken back one by one (each is saved): a new entry disappears, a changed one is as the base has it, a deleted one is back', async () => {
    const ws = await started()
    const faehre = await someChanges(ws)
    await ws.select(PATH.osterfeuer)
    await ws.remove()
    await ws.discard(faehre)
    await ws.discard(ERIKA)
    expect(ws.draft).toBeDefined()
    await ws.discard(PATH.osterfeuer)
    expect(ws.changes).toEqual([])
    expect(ws.entries).toHaveLength(9)
    expect(titleOf(ws.entries.find((e) => e.path === ERIKA)!)).toBe('Erika Mustermann')
    expect(ws.draft).toBeUndefined() // nothing left to propose: the draft is closed
  })

  it('are made for the open entry again and again: revert takes back what was typed and not saved', async () => {
    const ws = await started()
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# x\n')
    expect(ws.dirty).toHaveLength(1)
    ws.revert()
    expect(ws.dirty).toHaveLength(0)
    ws.create('person', 'Neu')
    ws.revert()
    expect(ws.selected).toBeUndefined()
    expect(ws.entries).toHaveLength(9)
  })

  it('say what is wrong while it is wrong', async () => {
    const ws = await started()
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace(/^name:\n  - value: .*\n/m, '').replace(/^names:[\s\S]*?(?=^\w)/m, ''))
    expect(ws.issues.map((i) => i.message)).toEqual(['missing field "name"'])
    expect([...ws.problems.keys()]).toEqual([]) // only what is saved in the draft counts as unfinished
    expect(await ws.finish()).toBe(true) // and it can be saved
    expect(ws.problems.get(ERIKA)).toEqual(['Name fehlt'])
    expect(ws.unfinished.map((u) => u.entry.path)).toEqual([ERIKA])
  })

  it('gives a new entry that has changes but no name a name of its own, and leaves an old one as it is', async () => {
    const ws = await started()
    ws.create('place', 'Neu', { kind: 'street', placeholder: true })
    ws.edit(ws.selected!.text.replace(/^type: .*$/m, 'type: place:building'))
    expect(await ws.finish()).toBe(true)
    expect(nameOf(ws.selected?.data)).toBe('Neu: Ort 1')
    ws.create('place', 'Neu', { kind: 'street', placeholder: true })
    ws.edit(ws.selected!.text.replace(/^type: .*$/m, 'type: place:building'))
    await ws.finish()
    expect(nameOf(ws.selected?.data)).toBe('Neu: Ort 2')
    ws.create('place', 'Neu', { placeholder: true })
    await ws.finish()
    expect(nameOf(ws.selected?.data) ?? '').toBe('')
  })

  it('make entries in a group (parents), each with an id and a file of its own, also when the name is in use', async () => {
    const ws = await started()
    ws.create('place', 'Haus', { parent: PARENT, kind: 'building' })
    const first = ws.selected!
    ws.create('place', 'Haus', { parent: PARENT, kind: 'building' })
    const second = ws.selected!
    expect(first.path).toBe(entryPath('place', idOf(first)))
    expect(second.path).not.toBe(first.path)
    expect(second.text).toContain(PARENT)
    expect(second.data).toMatchObject({ parent: [{ value: PARENT }], kind: 'building', name: [{ value: 'Haus' }] })
    ws.create('person', 'Erika Mustermann')
    expect(ws.selected?.path).not.toBe(ERIKA)
    expect(ws.entries.filter((e) => idOf(e) === idOf(ws.selected!))).toHaveLength(1)
  })

  it('stay when the entries are loaded again (what is typed is not lost to news)', async () => {
    const ws = await started()
    const faehre = await someChanges(ws)
    await ws.load()
    expect(ws.dirty.map((e) => e.path).sort()).toEqual([ERIKA, faehre].sort())
    expect(ws.changes).toEqual([])
  })
})

describe('the draft', () => {
  it('is proposed and accepted in one step ("sofort annehmen"): the base has it afterwards and nothing is left to accept', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    ws.create('place', 'Alte Fähre')
    const faehre = ws.selectedPath!
    expect(await ws.finish()).toBe(true)
    expect(await ws.acceptNow()).toBe(true)
    expect((await api.index()).entries.map((e) => e.path)).toContain(faehre)
    expect(ws.submissions.some((c) => c.author === 'anna' && (c.state === 'draft' || c.state === 'submitted'))).toBe(false)
  })

  it('is made with the first thing that is finished, named after the day, and every finish is a commit on it', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    expect(ws.draft).toBeUndefined()
    ws.create('place', 'Alte Fähre')
    const faehre = ws.selectedPath!
    expect(await ws.finish()).toBe(true)
    expect(ws.draft).toMatchObject({ name: defaultName('Anna Beispiel'), author: 'anna', state: 'draft' })
    const branch = ws.draft!.branch
    expect((await api.index(branch)).entries.map((e) => e.path)).toContain(faehre)
    // the base has nothing of it
    expect((await api.index()).entries.map((e) => e.path)).not.toContain(faehre)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# x\n')
    expect(ws.changes.map((c) => c.kind)).toEqual(['new'])
    expect(await ws.finish()).toBe(true)
    expect(ws.submissions.filter((c) => c.author === 'anna')).toHaveLength(1)
    expect((await api.read([ERIKA], branch))[0].text).toContain('# x')
    expect(ws.changes.map((c) => c.kind)).toEqual(['new', 'changed'])
  })

  it('has the name the person gave it before it was made, and can be renamed afterwards', async () => {
    const ws = await started()
    await ws.rename('  Fest   am Elbufer ')
    expect(ws.draft).toBeUndefined() // nothing to name yet
    expect(ws.planned).toBe('Fest am Elbufer')
    ws.create('place', 'Alte Fähre')
    await ws.finish()
    expect(ws.draft?.name).toBe('Fest am Elbufer')
    expect(ws.planned).toBeUndefined()
    await ws.rename('Elbfest')
    expect(ws.draft?.name).toBe('Elbfest')
    expect(ws.submissions.find((c) => c.author === 'anna')?.name).toBe('Elbfest')
  })

  it('is forgotten when it was begun with nothing in it and another one is begun or looked at', async () => {
    const ws = await started()
    await ws.rename('Fest')
    ws.unplan()
    expect(ws.planned).toBeUndefined()
    ws.create('place', 'Alte Fähre')
    await ws.finish()
    expect(ws.draft?.name).not.toBe('Fest')
  })

  it('is not written while its YAML is broken, and the entry is opened', async () => {
    const ws = await started()
    await ws.select(ERIKA)
    ws.edit('id: [erika-mustermann\ntype: person\n')
    await ws.select(undefined)
    expect(await ws.finish()).toBe(false)
    expect(ws.error).toMatch(/kaputt/)
    expect(ws.selectedPath).toBe(ERIKA)
    expect(ws.draft).toBeUndefined()
  })

  it('shows what the server refused with, and keeps what was typed', async () => {
    const api = new FakeApi()
    api.commit = async () => {
      throw new ApiError('Der Eintrag ist nicht gültig.', 422, [{ path: '/name', message: 'zu kurz' }])
    }
    const ws = await started(api)
    await someChanges(ws)
    expect(await ws.finish()).toBe(false)
    expect(ws.refused).toEqual([{ path: '/name', message: 'zu kurz' }])
    expect(ws.dirty.length).toBe(2)
  })

  it('shows the new submission at once, before the server has made it, and replaces it with the real one', async () => {
    const api = new FakeApi()
    const real = api.commit.bind(api)
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    api.commit = async (...args: Parameters<Api['commit']>) => {
      await gate
      return real(...args)
    }
    const ws = await started(api)
    ws.create('place', 'Alte Fähre')
    const saving = ws.finish()
    await vi.waitFor(() => expect(ws.active?.number).toBe(PENDING))
    expect(ws.active).toMatchObject({ number: PENDING, state: 'draft', author: 'anna', name: defaultName('Anna Beispiel') })
    expect(ws.review.shown.some((c) => c.number === PENDING)).toBe(true)
    // a refresh of the list in the meantime does not make it go away
    await ws.loadSubmissions()
    expect(ws.active?.number).toBe(PENDING)
    release()
    expect(await saving).toBe(true)
    expect(ws.submissions.filter((c) => c.number === PENDING)).toHaveLength(0)
    expect(ws.active).toMatchObject({ state: 'draft', author: 'anna' })
    expect(ws.active!.number).not.toBe(PENDING)
    expect(ws.review.selected).toBe(ws.active!.number)
  })

  it('takes the submission that was shown at once away again when the first save fails', async () => {
    const api = new FakeApi()
    api.commit = async () => {
      throw new ApiError('Der Server ist nicht erreichbar.', 502)
    }
    const ws = await started(api)
    ws.create('place', 'Alte Fähre')
    expect(await ws.finish()).toBe(false)
    expect(ws.submissions.some((c) => c.number === PENDING)).toBe(false)
    expect(ws.review.selected).toBeUndefined()
  })

  it('is proposed: it is not a draft any more, and it stays the one that is worked on', async () => {
    const ws = await started()
    await someChanges(ws)
    expect(await ws.submit()).toBe(true)
    const submitted = ws.submissions.find((c) => c.author === 'anna')!
    expect(submitted.state).toBe('submitted')
    expect(ws.draft).toBeUndefined()
    expect(ws.active).toMatchObject({ number: submitted.number, state: 'submitted' })
    expect(ws.dirty).toEqual([])
    // the base does not have it before it is accepted: it is still a change against it
    expect(ws.changes).toHaveLength(2)
    // and the person can get back to the base
    await ws.switchTo(undefined)
    expect(ws.changes).toEqual([])
    expect(titleOf(ws.entries.find((e) => e.path === ERIKA)!)).toBe('Erika Mustermann')
  })

  it('sees what was done to it elsewhere', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    const faehre = await someChanges(ws)
    await ws.finish()
    const own = ws.draft!
    await api.commit([{ path: entryPath('place', '01kb4z8m3q7xv2n5r6t9c0zf9z'), text: 'id: 01kb4z8m3q7xv2n5r6t9c0zf9z\ntype: place\nname:\n  - value: Zweite Fähre\n' }], [], { branch: own.branch, name: own.name })
    await ws.news({ type: 'pull', number: own.number })
    expect(ws.entries.map((e) => e.path)).toContain(entryPath('place', '01kb4z8m3q7xv2n5r6t9c0zf9z'))
    await api.submit(own.number)
    await ws.news({ type: 'pull', number: own.number })
    // It is handed in now, but it is still the one worked on (anybody may change it until it is accepted).
    expect(ws.draft).toBeUndefined()
    expect(ws.active?.state).toBe('submitted')
    expect(ws.editable).toBe(true)
    expect(ws.entries.map((e) => e.path)).toContain(faehre)
  })

  it('ends at the sign-in when the session is over', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    api.index = async () => {
      throw new SignedOut()
    }
    await ws.load()
    expect(ws.user).toBeNull()
    expect(ws.branch).toBeUndefined()
  })
})

describe('switching to another submission', () => {
  const BERND = 'submission/bernd/feuerwehr-texte'
  const FEUERWEHR = PATH.feuerwehr

  it('works without asking when nothing is unsaved, and anybody may change what is there', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    expect(await ws.switchTo(BERND)).toBe(true)
    expect(ws.editable).toBe(true)
    await ws.ensure([FEUERWEHR])
    expect(ws.entries.find((e) => e.path === FEUERWEHR)!.text).toContain('e. V.')
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# fixed\n')
    expect(await ws.finish()).toBe(true)
    // It went to bernd's branch, and the submission is still his.
    expect((await api.read([ERIKA], BERND))[0].text).toContain('# fixed')
    expect(ws.active).toMatchObject({ branch: BERND, author: 'bernd' })
    expect(ws.submissions.filter((c) => c.author === 'anna')).toEqual([])
  })

  it('asks first about what is unsaved, and stays where it is if the person does not want to switch', async () => {
    const ws = await started()
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# open\n')
    expect(await ws.switchTo(BERND)).toBe(false)
    expect(ws.switching).toEqual({ branch: BERND })
    await ws.answerSwitch('stay')
    expect(ws.switching).toBeUndefined()
    expect(ws.branch).toBeUndefined()
    expect(ws.dirty).toHaveLength(1)
  })

  it('throws away what is unsaved when the person says so', async () => {
    const ws = await started()
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# open\n')
    await ws.switchTo(BERND)
    await ws.answerSwitch('discard')
    expect(ws.branch).toBe(BERND)
    expect(ws.dirty).toHaveLength(0)
    await ws.ensure([ERIKA])
    expect(ws.entries.find((e) => e.path === ERIKA)!.text).not.toContain('# open')
  })

  it('saves what is unsaved to the branch that was worked on, and then switches', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# kept\n')
    await ws.switchTo(BERND)
    await ws.answerSwitch('save')
    expect(ws.branch).toBe(BERND)
    const mine = ws.submissions.find((c) => c.author === 'anna')!
    expect((await api.read([ERIKA], mine.branch))[0].text).toContain('# kept')
    expect(ws.dirty).toHaveLength(0)
  })

  it('does not ask about a new entry that still has only its placeholder', async () => {
    const ws = await started()
    ws.create('event', 'Neu', { placeholder: true })
    expect(await ws.switchTo(BERND)).toBe(true)
  })

  it('keeps several drafts apart: a new draft starts from the base, the other one stays as it was', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    const faehre = await someChanges(ws)
    await ws.finish()
    const first = ws.active!
    await ws.switchTo(undefined)
    expect(ws.branch).toBeUndefined()
    expect(ws.entries.map((e) => e.path)).not.toContain(faehre)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    await ws.finish()
    const second = ws.active!
    expect(second.branch).not.toBe(first.branch)
    expect(ws.submissions.filter((c) => c.author === 'anna' && c.state === 'draft')).toHaveLength(2)
    await ws.switchTo(first.branch)
    expect(ws.entries.map((e) => e.path)).toContain(faehre)
  })

  it('comes back to the newest own draft when the page is opened again', async () => {
    const api = new FakeApi()
    const first = await started(api)
    const faehre = await someChanges(first)
    await first.finish()
    const again = await started(api)
    expect(again.branch).toBe(first.branch)
    expect(again.entries.map((e) => e.path)).toContain(faehre)
  })
})

describe('a submission that is discarded', () => {
  it('leaves no entry open that only it had: the address then points to nothing', async () => {
    const ws = await started()
    const made = await someChanges(ws) // a new place, open
    expect(await ws.finish()).toBe(true)
    expect(ws.selectedPath).toBe(made)
    expect(await ws.review.act('close', ws.active!.number)).toBe(true)
    expect(ws.branch).toBeUndefined()
    expect(ws.selectedPath).toBeUndefined()
  })

  it('keeps an entry open that the main version has too', async () => {
    const ws = await started()
    await someChanges(ws)
    expect(await ws.finish()).toBe(true)
    await ws.select(ERIKA)
    expect(await ws.review.act('close', ws.active!.number)).toBe(true)
    expect(ws.selectedPath).toBe(ERIKA)
  })
})

describe('a submission that is accepted', () => {
  it('is in the database after that', async () => {
    const ws = await started()
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
    await ws.submit()
    const mine = ws.submissions.find((c) => c.author === 'anna')!
    await ws.review.select(mine.number)
    expect(await ws.review.act('merge')).toBe(true)
    expect(ws.branch).toBeUndefined()
    expect(titleOf(ws.entries.find((e) => e.path === ERIKA)!)).toBe('Erika M.')
    expect(ws.submissions.find((c) => c.number === mine.number)?.state).toBe('merged')
  })

  it('is noticed when it was accepted elsewhere', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    await api.merge(1)
    await ws.news({ type: 'push' })
    expect(ws.submissions[0].state).toBe('merged')
    await ws.ensure([PATH.feuerwehr])
    expect(ws.entries.find((e) => e.path === PATH.feuerwehr)!.text).toContain('e. V.')
  })
})

describe('news', () => {
  /** What the live connection of the fake hears. */
  const tell = (api: FakeApi, news: News) => (api as unknown as { listeners: Set<(news?: News) => void> }).listeners.forEach((listener) => listener(news))

  it('are listened to: what changed is asked for again', async () => {
    const api = new FakeApi()
    const ws = new Workspace(api)
    await ws.start()
    expect(ws.liveOpen).toBe(true)
    await api.close(1)
    await vi.waitFor(() => expect(ws.submissions[0].state).toBe('closed'))
    ws.stopLive()
    expect(ws.liveOpen).toBe(false)
  })

  it('that come at once (a CI run sends several) are read once', async () => {
    vi.useFakeTimers()
    try {
      const api = new FakeApi()
      const ws = new Workspace(api)
      await ws.start()
      const submissions = vi.spyOn(api, 'submissions')
      const index = vi.spyOn(api, 'index')
      for (const news of [{ type: 'pull' as const, branch: 'submission/bernd/a' }, { type: 'push' as const }, { type: 'comment' as const, number: 2 }]) tell(api, news)
      expect(submissions).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(NEWS_GATHER_MS)
      expect(submissions).toHaveBeenCalledTimes(1)
      expect(index.mock.calls.length).toBeLessThanOrEqual(1)
      ws.stopLive()
    } finally {
      vi.useRealTimers()
    }
  })

  it('about how the checks stand read only the detail of that submission, and only if it is open', async () => {
    vi.useFakeTimers()
    try {
      const api = new FakeApi()
      const ws = new Workspace(api)
      await ws.start()
      const open = ws.submissions[0]
      await ws.review.select(open.number)
      const submissions = vi.spyOn(api, 'submissions')
      const index = vi.spyOn(api, 'index')
      const detail = vi.spyOn(api, 'submission')
      const hear = (branch: string) => tell(api, { type: 'checks', branch })
      hear('submission/somebody/else')
      await vi.advanceTimersByTimeAsync(NEWS_GATHER_MS)
      expect(detail).not.toHaveBeenCalled()
      hear(open.branch)
      hear(open.branch)
      await vi.advanceTimersByTimeAsync(NEWS_GATHER_MS)
      expect(detail).toHaveBeenCalledTimes(1)
      expect(submissions).not.toHaveBeenCalled()
      expect(index).not.toHaveBeenCalled()
      ws.stopLive()
    } finally {
      vi.useRealTimers()
    }
  })

  it('are asked for now and then while the live connection is not there', async () => {
    vi.useFakeTimers()
    try {
      const api = new FakeApi()
      api.listen = () => ({ stop: () => undefined, nudge: () => undefined, say: () => undefined })
      const ws = new Workspace(api)
      await ws.start()
      const submissions = vi.spyOn(api, 'submissions')
      await vi.advanceTimersByTimeAsync(POLL_MS)
      expect(submissions).toHaveBeenCalledTimes(1)
      ws.stopLive()
      await vi.advanceTimersByTimeAsync(POLL_MS * 2)
      expect(submissions).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('saving in the background', () => {
  /** An api whose commits wait for the test to let them go (or fail), and that tells how often entries were asked for. */
  class Slow extends FakeApi {
    release: (() => void)[] = []
    failing = false
    asked: (string | undefined)[] = []
    async commit(...args: Parameters<FakeApi['commit']>) {
      await new Promise<void>((resolve) => this.release.push(resolve))
      if (this.failing) throw new ApiError('Der Server ist nicht erreichbar.', 502)
      return { ...(await super.commit(...args)), commit: 'abc' }
    }
    async index(branch?: string) {
      this.asked.push(branch)
      return super.index(branch)
    }
  }

  it('counts as saved at once: the editor is up to date while the commit is on its way', async () => {
    const api = new Slow()
    const ws = await started(api)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# note\n')
    expect(await ws.finish(undefined, { wait: false })).toBe(true)
    expect(ws.dirty).toEqual([])
    expect(ws.changes).toHaveLength(1)
    expect(ws.saving).toBe(true)
    expect((await api.read([ERIKA], ws.branch))[0].text).not.toContain('# note')
    api.release.shift()!()
    expect(await ws.sync()).toBe(true) // waits for what is on its way
    expect(ws.saving).toBe(false)
    expect((await api.read([ERIKA], ws.branch))[0].text).toContain('# note')
  })

  it('takes it back when the commit fails: the entry is unsaved again, and the error is shown', async () => {
    const api = new Slow()
    const ws = await started(api)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# note\n')
    await ws.finish(undefined, { wait: false })
    api.failing = true
    api.release.shift()!()
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(ws.error).toMatch(/nicht erreichbar/)
    expect(ws.dirty.map((e) => e.path)).toEqual([ERIKA])
    expect(ws.changes).toEqual([])
    // and saving once more works
    api.failing = false
    const again = ws.finish()
    await vi.waitFor(() => expect(api.release).toHaveLength(1))
    api.release.shift()!()
    expect(await again).toBe(true)
    expect(ws.dirty).toEqual([])
  })

  it('ignores the news about its own commits, and asks for the base only when it changed', async () => {
    const api = new Slow()
    const ws = await started(api)
    await ws.select(ERIKA)
    ws.edit(ws.selected!.text + '# note\n')
    const done = ws.finish()
    await vi.waitFor(() => expect(api.release).toHaveLength(1))
    api.release.shift()!()
    await done
    const branch = ws.branch!
    api.asked = []
    await ws.news({ type: 'pull', branch, head: 'abc' })
    expect(api.asked).toEqual([]) // its own commit
    await ws.news({ type: 'pull', branch, head: 'other' })
    expect(api.asked).toEqual([branch]) // somebody else's change to the submission: the base is as it was
    api.asked = []
    await ws.news({ type: 'push' })
    expect(api.asked.sort()).toEqual([undefined, branch].sort())
  })
})

describe('entries that are known from the index only', () => {
  const BERND = 'submission/bernd/feuerwehr-texte'
  const FEUERWEHR = PATH.feuerwehr

  /** An api that tells which entries were read, and in how many requests. */
  class Reading extends FakeApi {
    asked: string[] = []
    requests = 0
    async read(paths: string[], branch?: string) {
      this.requests++
      this.asked.push(...paths)
      return super.read(paths, branch)
    }
  }

  it('are listed with their titles, but not read until they are opened', async () => {
    const api = new Reading()
    const ws = await started(api)
    expect(ws.entries.every((e) => e.unloaded)).toBe(true)
    expect(titleOf(ws.entries.find((e) => e.path === ERIKA)!)).toBe('Erika Mustermann')
    expect(ws.dirty).toEqual([])
    expect(ws.changes).toEqual([])
    expect(api.asked).toEqual([])
    await ws.select(ERIKA)
    expect(api.asked).toEqual([ERIKA])
    expect(ws.selected?.unloaded).toBeUndefined()
    expect(ws.selected?.text).toContain('Erika Mustermann')
    expect(ws.dirty).toEqual([])
  })

  it('are read once: opening an entry again, or on another visit, asks for nothing', async () => {
    const api = new Reading()
    const ws = await started(api)
    await ws.select(ERIKA)
    await ws.select(undefined)
    await ws.select(ERIKA)
    expect(api.asked).toEqual([ERIKA])
  })

  it('show what a submission changed without being read: the version tells', async () => {
    const api = new Reading()
    const ws = await started(api)
    await ws.switchTo(BERND)
    expect(ws.changes.map((c) => [c.kind, c.entry.path])).toEqual([['changed', FEUERWEHR]])
    expect(api.asked).toEqual([])
  })

  it('are read with what the base has of them, so that a change can be taken back', async () => {
    const api = new Reading()
    const ws = await started(api)
    await ws.switchTo(BERND)
    await ws.select(FEUERWEHR)
    expect(api.asked.sort()).toEqual([FEUERWEHR, FEUERWEHR])
    await ws.discard(FEUERWEHR)
    expect(ws.changes).toEqual([])
    expect(ws.entries.find((e) => e.path === FEUERWEHR)!.text).not.toContain('e. V.')
  })

  it('deleting an entry reads the entries that refer to it, and takes the references out', async () => {
    const api = new Reading()
    const ws = await started(api)
    await ws.select(PATH.osterfeuer)
    expect(ws.referencesTo(PATH.osterfeuer)).toBeGreaterThan(0)
    expect(await ws.remove()).toBe(true)
    const read = ws.entries.filter((e) => !e.unloaded).map((e) => e.path)
    expect(read).toContain(PATH.tradition)
    expect(ws.entries.find((e) => e.path === PATH.tradition)!.data?.about).not.toContain('osterfeuer')
    expect(api.requests).toBeLessThanOrEqual(2) // the entries that refer to it are read together, not one by one
  })
})

describe('the copy of all texts on this computer', () => {
  const settle = () => new Promise((r) => setTimeout(r, 50))

  it('is filled from the bundle (one download), and what it has is not asked for again', async () => {
    class Counting extends FakeApi {
      bundles = 0
      requests = 0
      async bundle() {
        this.bundles++
        return super.bundle()
      }
      async read(paths: string[], branch?: string) {
        this.requests++
        return super.read(paths, branch)
      }
    }
    const api = new Counting()
    const texts = new MemoryTextStore()
    const ws = await started(api, true, texts)
    await vi.waitFor(async () => expect((await texts.keys()).size).toBe(ws.entries.length), 5000)
    expect(api.requests).toBe(0)
    await ws.select(ERIKA)
    expect(api.requests).toBe(0)
    expect(ws.selected?.text).toContain('Erika Mustermann')
  })

  it('forgets the versions nobody knows any more, once there are many', async () => {
    const texts = new MemoryTextStore()
    await texts.put([{ sha: 'old-1', text: 'a' }, { sha: 'old-2', text: 'b' }, { sha: 'old-3', text: 'c' }])
    const few = new Workspace(new FakeApi(), undefined, undefined, texts)
    few.bundleFrom = 0
    few.forgetFrom = 4
    await few.start()
    few.stopLive()
    await settle()
    expect((await texts.keys()).has('old-1')).toBe(true) // three are not many

    const many = new Workspace(new FakeApi(), undefined, undefined, texts)
    many.bundleFrom = 0
    many.forgetFrom = 3
    await many.start()
    many.stopLive()
    await settle()
    const keys = await texts.keys()
    expect(['old-1', 'old-2', 'old-3'].some((k) => keys.has(k))).toBe(false)
    expect(keys.size).toBe(many.entries.length)
  })

  it('reads in blocks when there is no bundle', async () => {
    class NoBundle extends FakeApi {
      async bundle() {
        return null
      }
    }
    const texts = new MemoryTextStore()
    const ws = await started(new NoBundle(), true, texts)
    await settle()
    expect((await texts.keys()).size).toBe(ws.entries.length)
  })
})

describe('somebody else changes an entry on the branch while it is being typed in', () => {
  async function setup() {
    const api = new FakeApi()
    const ws = await started(api)
    await someChanges(ws)
    expect(await ws.finish()).toBe(true)
    const branch = ws.branch!
    await ws.select(ERIKA)
    return { api, ws, branch }
  }
  const theirs = async (api: FakeApi, branch: string, change: (text: string) => string) => {
    const remote = (await api.entry(ERIKA, branch))!
    await api.save(ERIKA, change(remote.text), remote.sha, { branch, name: 'x' })
  }

  it('is merged field by field: what they changed is taken, what was typed stays', async () => {
    const { api, ws, branch } = await setup()
    ws.edit(`${ws.selected!.text.trimEnd()}\ndescription: von mir\n`)
    await theirs(api, branch, (text) => text.replace('Erika M.', 'Erika Maria'))
    await ws.load({ quiet: true })
    expect(ws.selected!.text).toContain('description: von mir')
    expect(ws.selected!.text).toContain('Erika Maria')
    expect(ws.dirty.map((e) => e.path)).toEqual([ERIKA]) // the typed part is still to be saved
    expect(ws.chat.at(-1)?.text).toContain('zusammengeführt')
  })

  it('keeps the typed value of a field that both changed, and says what the other had', async () => {
    const { api, ws, branch } = await setup()
    ws.edit(ws.selected!.text.replace('Erika M.', 'Erika Muster'))
    await theirs(api, branch, (text) => text.replace('Erika M.', 'Erika Maria'))
    await ws.load({ quiet: true })
    expect(ws.selected!.text).toContain('- value: Erika Muster')
    expect(ws.chat.at(-1)?.text).toContain('Erika Maria')
  })

  it('keeps what was typed in another entry while the merge waits for the server', async () => {
    const { api, ws, branch } = await setup()
    const other = ws.entries.find((e) => e.path !== ERIKA && !e.unloaded)!
    await ws.ensure([other.path])
    ws.edit(`${ws.selected!.text.trimEnd()}\ndescription: von mir\n`)
    await theirs(api, branch, (text) => text.replace('Erika M.', 'Erika Maria'))
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const read = api.read.bind(api)
    let waiting = false
    api.read = async (...args) => {
      waiting = true
      await gate
      return read(...args)
    }
    const loading = ws.load({ quiet: true })
    await vi.waitFor(() => expect(waiting).toBe(true))
    ws.setTextOf(other.path, `${ws.entries.find((e) => e.path === other.path)!.text.trimEnd()}\n# von mir\n`)
    release()
    await loading
    expect(ws.entries.find((e) => e.path === other.path)!.text).toContain('# von mir')
    expect(ws.dirty.map((e) => e.path)).toContain(other.path)
  })

  describe('reloading right after a save', () => {
    it('writes what was saved, and what failed, into the log', async () => {
      const api = new FakeApi()
      const ws = await started(api)
      await ws.select(ERIKA)
      ws.edit(ws.selected!.text.replace('Erika Mustermann', 'Erika M.'))
      expect(await ws.finish()).toBe(true)
      expect(ws.journal.entries.some((e) => e.source === 'Speichern' && /gespeichert/.test(e.text))).toBe(true)
      api.commit = async () => {
        throw new ApiError('GitHub: zu viele Anfragen.', 403)
      }
      ws.edit(ws.selected!.text + '# x\n')
      expect(await ws.finish()).toBe(false)
      expect(ws.journal.entries.some((e) => e.level === 'critical' && /zu viele Anfragen.*ungespeichert/.test(e.text))).toBe(true)
    })

    it('keeps the text of a save that is still on its way when the list is read again', async () => {
      const api = new FakeApi()
      const ws = await started(api)
      const older = await api.index(undefined)
      await ws.select(ERIKA)
      const text = ws.selected!.text.replace('Erika Mustermann', 'Erika M.')
      ws.edit(text)
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      const commit = api.commit.bind(api)
      api.commit = async (...args) => {
        await gate
        return commit(...args)
      }
      const saving = ws.finish()
      await vi.waitFor(() => expect(ws.saving).toBe(true))
      api.index = async () => ({ ...older, branch: ws.branch ?? null, exists: true })
      await ws.load({ quiet: true })
      expect(ws.entries.find((e) => e.path === ERIKA)!.text).toBe(text)
      release()
      expect(await saving).toBe(true)
    })

    it('keeps the saved text while the index still shows an older version, and says so in the log', async () => {
      const api = new FakeApi()
      const ws = await started(api)
      const older = await api.index(undefined)
      await ws.select(ERIKA)
      const text = ws.selected!.text.replace('Erika Mustermann', 'Erika M.')
      ws.edit(text)
      expect(await ws.finish()).toBe(true)
      api.index = async () => ({ ...older, branch: ws.branch ?? null, exists: true })
      await ws.load({ quiet: true })
      expect(ws.entries.find((e) => e.path === ERIKA)!.text).toBe(text)
      expect(ws.journal.entries.some((e) => /ältere Versionen/.test(e.text))).toBe(true)
    })
  })
})

describe('saving in the background', () => {
  async function two() {
    const api = new FakeApi()
    const ws = await started(api)
    const paths = ws.entries.slice(0, 4).map((e) => e.path)
    await ws.ensure(paths)
    return { api, ws, paths }
  }
  const change = (ws: Workspace, path: string, note: string) => ws.setTextOf(path, `${ws.entries.find((e) => e.path === path)!.text.trimEnd()}\n# ${note}\n`)

  it('puts what comes in while a save is on its way into one commit', async () => {
    const { api, ws, paths } = await two()
    const sizes: number[] = []
    const commit = api.commit.bind(api)
    api.commit = async (writes, ...rest) => {
      sizes.push(writes.length)
      await new Promise((resolve) => setTimeout(resolve, 20))
      return commit(writes, ...rest)
    }
    for (const [i, path] of paths.entries()) {
      change(ws, path, `n${i}`)
      expect(await ws.sync({ wait: false })).toBe(true)
    }
    expect(await ws.sync()).toBe(true)
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(paths.length)
    expect(sizes.length).toBeLessThan(paths.length)
    expect(ws.dirty).toHaveLength(0)
  })

  it('tries a failed save again with a pause, and takes what came in meanwhile with it', async () => {
    vi.useFakeTimers()
    try {
      const { api, ws, paths } = await two()
      const commit = api.commit.bind(api)
      let fail = 2
      const sizes: number[] = []
      api.commit = async (writes, ...rest) => {
        sizes.push(writes.length)
        if (fail-- > 0) throw new ApiError('Server Error', 502)
        return commit(writes, ...rest)
      }
      change(ws, paths[0], 'a')
      await ws.sync({ wait: false })
      await vi.advanceTimersByTimeAsync(10)
      expect(ws.saveFailed).toBe(true)
      expect(ws.dirty).toHaveLength(1)
      change(ws, paths[1], 'b')
      await ws.sync({ wait: false }) // waits for the retry, no extra save now
      expect(sizes).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(2100) // first pause: fails again
      expect(sizes).toEqual([1, 2])
      await vi.advanceTimersByTimeAsync(6100) // second pause: goes through
      expect(sizes).toEqual([1, 2, 2])
      vi.useRealTimers() // the rest needs the real clock (hashing the saved text)
      await vi.waitFor(() => expect(ws.saveFailed).toBe(false))
      expect(ws.dirty).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not try again what the server refused', async () => {
    const { api, ws, paths } = await two()
    api.commit = async () => {
      throw new ApiError('Das ist nicht gültig.', 422)
    }
    change(ws, paths[0], 'a')
    await ws.sync({ wait: false })
    await vi.waitFor(() => expect(ws.saving).toBe(false))
    expect(ws.saveFailed).toBe(true)
    expect(ws.dirty).toHaveLength(1)
  })
})

// Proposing is done at once (style/STYLE.md, "Warten"): the card shows it as proposed while the server is still told, a refusal puts it back.
describe('proposing at once', () => {
  it('shows the draft as proposed while the server is still being told', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    await someChanges(ws)
    await ws.finish()
    const number = ws.draft!.number
    let release!: () => void
    const submit = api.submit.bind(api)
    api.submit = vi.fn(async (n: number) => {
      await new Promise<void>((resolve) => (release = resolve))
      return submit(n)
    })
    const proposing = ws.submit()
    expect(ws.submissions.find((c) => c.number === number)!.state).toBe('submitted')
    await vi.waitFor(() => expect(release).toBeDefined())
    // the list is read meanwhile (news of the save): it stays proposed
    await ws.loadSubmissions()
    expect(ws.submissions.find((c) => c.number === number)!.state).toBe('submitted')
    release()
    expect(await proposing).toBe(true)
  })

  it('puts it back to a draft when the server refuses, and says so in the header with "Nochmal"', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    await someChanges(ws)
    await ws.finish()
    const number = ws.draft!.number
    api.submit = vi.fn(async () => Promise.reject(new Error('Kein Netz.')))
    expect(await ws.submit()).toBe(false)
    expect(ws.submissions.find((c) => c.number === number)!.state).toBe('draft')
    expect(ws.busy.list).toMatchObject([{ error: 'Kein Netz.' }])
    expect(ws.busy.list[0]!.retry).toBeTypeOf('function')
  })
})

describe('the card is at work from the click to the end', () => {
  /** Holds a call of the server until it is let go. */
  const held = (api: FakeApi, method: 'commit' | 'submit' | 'merge') => {
    let go!: () => void
    const gate = new Promise<void>((resolve) => (go = resolve))
    const call = (api[method] as (...args: unknown[]) => Promise<unknown>).bind(api)
    const spy = vi.fn(async (...args: unknown[]) => {
      await gate
      return call(...args)
    })
    ;(api as unknown as Record<string, unknown>)[method] = spy
    return { go, spy }
  }

  it('while a new submission is made on the server', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    await someChanges(ws)
    const commit = held(api, 'commit')
    const saving = ws.finish()
    await vi.waitFor(() => expect(commit.spy).toHaveBeenCalled())
    expect(ws.working(ws.active!.number)).toBe(true)
    commit.go()
    await saving
    expect(ws.active!.number).toBeGreaterThan(0)
    expect(ws.working(ws.active!.number)).toBe(false)
  })

  it('in both halves of accepting at once, as one work in the header', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    await someChanges(ws)
    await ws.finish()
    const number = ws.draft!.number
    const submit = held(api, 'submit')
    const merge = held(api, 'merge')
    const accepting = ws.acceptNow()
    await vi.waitFor(() => expect(submit.spy).toHaveBeenCalled())
    expect([ws.working(number), ws.accepting]).toEqual([true, number])
    const label = ws.busy.list.map((a) => a.label)
    expect(label).toHaveLength(1)
    submit.go()
    await vi.waitFor(() => expect(merge.spy).toHaveBeenCalled())
    expect([ws.working(number), ws.accepting]).toEqual([true, number])
    expect(ws.busy.list.map((a) => [a.label, a.step])).toEqual([[label[0], 2]])
    merge.go()
    expect(await accepting).toBe(true)
    expect(ws.working(number)).toBe(false)
  })

  it('while a draft is proposed, and not after a refusal', async () => {
    const api = new FakeApi()
    const ws = await started(api)
    await someChanges(ws)
    await ws.finish()
    const number = ws.draft!.number
    api.submit = vi.fn(async () => Promise.reject(new Error('Kein Netz.')))
    const accepting = ws.acceptNow()
    expect(ws.working(number)).toBe(true)
    expect(await accepting).toBe(false)
    expect(ws.working(number)).toBe(false)
    expect(ws.busy.list).toMatchObject([{ error: 'Kein Netz.' }])
  })
})
