import { describe, expect, it } from 'vitest'
import { PromptHistory } from '../src/history.js'

const memory = () => {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
}

describe('PromptHistory', () => {
  it('goes back through the prompts and returns to what was typed', () => {
    const h = new PromptHistory(memory())
    h.add('eins')
    h.add('zwei')
    expect(h.up('Entwurf')).toBe('zwei')
    expect(h.up('zwei')).toBe('eins')
    expect(h.up('eins')).toBeUndefined()
    expect(h.down()).toBe('zwei')
    expect(h.down()).toBe('Entwurf')
    expect(h.browsing).toBe(false)
    expect(h.down()).toBeUndefined()
  })

  it('keeps an equal prompt once, as the newest, and ignores empty ones', () => {
    const h = new PromptHistory(memory())
    h.add('a')
    h.add('b')
    h.add(' a ')
    h.add('  ')
    expect(h.items).toEqual(['b', 'a'])
  })

  it('is kept in the store, and limited', () => {
    const store = memory()
    const h = new PromptHistory(store, 3)
    for (const t of ['1', '2', '3', '4']) h.add(t)
    expect([...new PromptHistory(store, 3).items]).toEqual(['2', '3', '4'])
  })

  it('finds older prompts by a part of the words, from the newest, step by step', () => {
    const h = new PromptHistory(memory())
    for (const t of ['Verschiebe Ostern', 'Benenne die Bilder', 'Verschiebe Weihnachten']) h.add(t)
    const first = h.find('verschiebe')
    expect(h.items[first]).toBe('Verschiebe Weihnachten')
    expect(h.items[h.find('verschiebe', first)]).toBe('Verschiebe Ostern')
    expect(h.find('verschiebe', 0)).toBe(-1)
    expect(h.find('')).toBe(-1)
    expect(h.find('gibtsnicht')).toBe(-1)
  })

  it('survives a broken store', () => {
    expect([...new PromptHistory({ getItem: () => '{', setItem: () => undefined }).items]).toEqual([])
  })
})
