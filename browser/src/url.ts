import { EMPTY, type Filter } from './query.js'

const KEYS = { q: 'q', collection: 'sammlung', from: 'von', to: 'bis', place: 'ort', person: 'person' } as const

/** The state of the page lives in the address: the filter, the page of results and the open entry. */
export interface State {
  filter: Filter
  open: string
}

export function parse(search: string): State {
  const params = new URLSearchParams(search)
  const filter: Filter = { ...EMPTY, page: Math.max(0, Number(params.get('seite') ?? 1) - 1) || 0 }
  for (const [field, key] of Object.entries(KEYS)) (filter as any)[field] = params.get(key) ?? ''
  return { filter, open: params.get('eintrag') ?? '' }
}

export function format(state: State): string {
  const params = new URLSearchParams()
  for (const [field, key] of Object.entries(KEYS)) {
    const value = (state.filter as any)[field] as string
    if (value) params.set(key, value)
  }
  if (state.filter.page > 0) params.set('seite', String(state.filter.page + 1))
  if (state.open) params.set('eintrag', state.open)
  const text = params.toString()
  return text ? `?${text}` : location.pathname
}
