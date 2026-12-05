import { describe, expect, it } from 'vitest'
import { costOf, isModelChoice, modelOf, sumCosts } from '../src/usage.js'

describe('what a call costs', () => {
  it('takes the model the person chose, else the one the Worker is set to, else Haiku', () => {
    expect(modelOf('sonnet', {})).toBe('claude-sonnet-5-5')
    expect(modelOf('opus', { MODEL: 'x' })).toBe('claude-opus-5-5')
    expect(modelOf(undefined, { MODEL: 'x' })).toBe('x')
    expect(modelOf('gpt', {})).toBe('claude-haiku-5-5')
    expect(isModelChoice('haiku')).toBe(true)
    expect(isModelChoice('toString')).toBe(false)
  })

  it('computes the price from the reported usage', () => {
    const cost = costOf('claude-sonnet-5-5', { input_tokens: 4000, output_tokens: 300 })
    expect(cost?.usd).toBeCloseTo((4000 * 2 + 300 * 10) / 1e6, 8)
    expect(cost).toMatchObject({ input: 4000, output: 300, model: 'claude-sonnet-5-5' })
  })

  it('counts what is read from the cache at a tenth, and what is written to it at a quarter more', () => {
    const cost = costOf('claude-sonnet-5-5', { input_tokens: 0, cache_read_input_tokens: 10000, cache_creation_input_tokens: 1000, output_tokens: 0 })
    expect(cost?.usd).toBeCloseTo((10000 * 2 * 0.1 + 1000 * 2 * 1.25) / 1e6, 8)
  })

  it('uses the higher Haiku price for prompts over 100,000 tokens', () => {
    expect(costOf('claude-haiku-5-5', { input_tokens: 200000, output_tokens: 0 })?.usd).toBeCloseTo((200000 * 0.5) / 1e6, 8)
    expect(costOf('claude-haiku-5-5', { input_tokens: 1000, output_tokens: 0 })?.usd).toBeCloseTo((1000 * 0.1) / 1e6, 8)
  })

  it('says nothing for an answer without usage or an unknown model, and adds up the rounds', () => {
    expect(costOf('claude-sonnet-5-5', undefined)).toBeUndefined()
    expect(costOf('other', { input_tokens: 1 })).toBeUndefined()
    const a = costOf('claude-sonnet-5-5', { input_tokens: 1000, output_tokens: 100 })
    expect(sumCosts([a, undefined, a])?.usd).toBeCloseTo(a!.usd * 2, 10)
    expect(sumCosts([undefined])).toBeUndefined()
  })
})

describe('how the model is asked to call a tool', () => {
  it('forces the call, except for the models that refuse that', async () => {
    const { toolChoice } = await import('../src/usage.js')
    expect(toolChoice('claude-haiku-5-5', 'fill')).toEqual({ type: 'tool', name: 'fill' })
    expect(toolChoice('claude-haiku-5-5')).toEqual({ type: 'any' })
    expect(toolChoice('claude-sonnet-5-5', 'fill')).toEqual({ type: 'auto' })
    expect(toolChoice('claude-opus-5-5')).toEqual({ type: 'auto' })
  })
})
