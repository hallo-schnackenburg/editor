// The form of an entry shows all its fields, in this order; there are no groups and nothing is folded.

/** The files first: what the fields below are about. Then what an object is, where it is from and whose it is, what it shows, and what is only for the team. */
const OBJECT = ['files', 'parent', 'kind', 'title', 'description', 'caption', 'alt', 'date', 'made_in', 'made_by', 'found_at', 'recipient', 'license', 'about', 'tags', 'notes', 'ai_context', 'uploaded_by']
/** What the other entries end with, after the fields of their own; these come in the order of the model. */
const END = ['description', 'sources', 'links', 'other', 'tags', 'notes', 'ai_context']

/** The fields of a form that are shown (given in the order of the model), as they stand below each other. */
export function orderOf(type: string, fields: readonly string[]): string[] {
  const rank = (name: string): number => {
    if (type === 'object') return OBJECT.includes(name) ? OBJECT.indexOf(name) : OBJECT.length
    return name === 'parent' ? 0 : END.includes(name) ? 2 + END.indexOf(name) : 1
  }
  return fields.slice().sort((a, b) => rank(a) - rank(b))
}
