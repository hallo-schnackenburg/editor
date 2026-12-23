// The models a person may choose, what they cost, and what a call to the model cost (computed from the usage that its answer reports).

export type ModelChoice = 'haiku' | 'sonnet' | 'opus'

/** USD per million tokens. Haiku costs more for prompts over 100,000 tokens. */
const MODELS: Record<ModelChoice, { id: string; input: number; output: number; longInput?: number; longOutput?: number }> = {
  haiku: { id: 'claude-haiku-5-5', input: 0.1, output: 0.5, longInput: 0.5, longOutput: 2.5 },
  sonnet: { id: 'claude-sonnet-5-5', input: 2, output: 10 },
  opus: { id: 'claude-opus-5-5', input: 4, output: 20 },
}

/** Old handwriting is read by this one only, whatever the person chose: smaller ones invent plausible sentences (tried on 2026-12-23). */
export const READING_MODEL = 'claude-opus-5-6'
const PRICES = [...Object.values(MODELS), { id: READING_MODEL, input: 4, output: 20 } as (typeof MODELS)[ModelChoice]]

export const isModelChoice = (x: unknown): x is ModelChoice => typeof x === 'string' && Object.hasOwn(MODELS, x)

/** The model of a call: the one the person chose, else the one the Worker is set to, else Haiku. */
export const modelOf = (choice: unknown, env: { MODEL?: string }): string => (isModelChoice(choice) ? MODELS[choice].id : (env.MODEL ?? MODELS.haiku.id))

export interface Cost {
  /** US dollars. */
  usd: number
  model: string
  input: number
  output: number
}

interface Reported {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

const count = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0)

/** What one answer of the model cost, from its `usage` (nothing when the answer reports none). */
export function costOf(model: string, usage: unknown): Cost | undefined {
  if (typeof usage !== 'object' || usage === null) return undefined
  const u = usage as Reported
  const entry = PRICES.find((m) => m.id === model)
  if (!entry) return undefined
  const fresh = count(u.input_tokens)
  const read = count(u.cache_read_input_tokens)
  const written = count(u.cache_creation_input_tokens)
  const output = count(u.output_tokens)
  const long = fresh + read + written > 100_000
  const inputPrice = (long && entry.longInput) || entry.input
  const outputPrice = (long && entry.longOutput) || entry.output
  const usd = (fresh * inputPrice + read * inputPrice * 0.1 + written * inputPrice * 1.25 + output * outputPrice) / 1_000_000
  return { usd, model, input: fresh + read + written, output }
}

/** Adds up the costs of the calls of one request. */
export function sumCosts(costs: (Cost | undefined)[]): Cost | undefined {
  const some = costs.filter((c): c is Cost => !!c)
  if (some.length === 0) return undefined
  return { usd: some.reduce((n, c) => n + c.usd, 0), model: some[0].model, input: some.reduce((n, c) => n + c.input, 0), output: some.reduce((n, c) => n + c.output, 0) }
}

/** The models that answer a forced tool choice with a 400 error. */
const NO_FORCING = /sonnet-5-5|opus-5-5|fable|mythos/

/**
 * How a call asks the model to answer with a tool. Haiku can be forced to call a tool (`name`: that one, else any); Sonnet 5.5 and Opus 5.5
 * answer a forced choice with an error, so there the model is only asked to (`auto`), and its prompt says so.
 */
export function toolChoice(model: string, name?: string): { type: 'tool'; name: string } | { type: 'any' } | { type: 'auto' } {
  if (NO_FORCING.test(model)) return { type: 'auto' }
  return name ? { type: 'tool', name } : { type: 'any' }
}
