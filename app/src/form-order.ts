// The form of an entry shows all its fields, in this order; there are no groups and nothing is folded.

/** The files first: what the fields below are about. Then what an object is, where it is from and whose it is, what it shows, and what is only for the team. */
const OBJECT = ['files', 'parent', 'kind', 'title', 'description', 'caption', 'alt', 'date', 'made_in', 'made_by', 'found_at', 'recipient', 'license', 'about', 'tags', 'notes', 'ai_context', 'uploaded_by']
/** What the other entries begin with; then come the fields of their own, in the order of the model. */
const START = ['parent', 'kind', 'label', 'title', 'name', 'description']
/** Lists that are mostly empty: the empty ones stand side by side on one line. */
export const LISTS: readonly string[] = ['relations', 'sources', 'links', 'other']
/** What they end with. */
const END = [...LISTS, 'tags', 'notes', 'ai_context']

/** The fields of a form that are shown (given in the order of the model), as they stand below each other. */
export function orderOf(type: string, fields: readonly string[]): string[] {
  const rank = (name: string): number => {
    if (type === 'object') return OBJECT.includes(name) ? OBJECT.indexOf(name) : OBJECT.length
    if (START.includes(name)) return START.indexOf(name)
    return START.length + (END.includes(name) ? 1 + END.indexOf(name) : 0)
  }
  return fields.slice().sort((a, b) => rank(a) - rank(b))
}
