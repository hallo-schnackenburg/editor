// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { MODEL, TEXT_ROLES } from '@editor/core'
import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
// @ts-expect-error: a plain script, no types
import { helpOf, read } from '../../core/scripts/generate.mjs'
import Help from '../src/Help.svelte'
import { HELP } from '../src/help.generated.js'

const text = (path: string) => readFileSync(`${process.cwd()}/${path}`, 'utf8')

describe('the "?" beside a field', () => {
  let shown: Record<string, unknown> | undefined
  afterEach(() => {
    vi.useRealTimers()
    if (shown) unmount(shown)
    shown = undefined
  })

  it('has words for every field of every type, up to date (run `npm run generate` if this fails)', () => {
    expect(text('src/help.generated.ts')).toBe(helpOf(read(text('../contents.yaml')), parse(text('../doc/schema/texte.yaml'))))
    for (const [type, model] of Object.entries(MODEL.types)) for (const field of Object.keys(model.fields)) expect(HELP[type]?.[field], `${type}.${field}`).toBeTruthy()
    for (const role of TEXT_ROLES) expect(HELP.content?.[role], role).toBeTruthy()
    for (const type of ['object', 'folder']) expect(HELP[type]?.subtype, type).toBeTruthy()
  })

  it('shows them while the pointer rests on it, not when it passes over', async () => {
    vi.useFakeTimers()
    shown = mount(Help, { target: document.body, props: { text: 'Wann es entstanden ist' } })
    flushSync()
    const mark = document.querySelector('.help')!
    const bubble = () => document.querySelector('.bubble')?.textContent
    const go = async (event: string, ms: number) => {
      mark.dispatchEvent(new Event(event))
      vi.advanceTimersByTime(ms)
      flushSync()
      await tick()
    }
    await go('pointerenter', 50)
    expect(bubble()).toBeUndefined()
    await go('pointerleave', 500)
    expect(bubble()).toBeUndefined()
    await go('pointerenter', 500)
    expect(bubble()).toBe('Wann es entstanden ist')
    await go('pointerleave', 0)
    expect(bubble()).toBeUndefined()
  })
})
