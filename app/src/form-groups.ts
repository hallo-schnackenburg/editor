// The form shows what is needed almost always; the rest lies in groups that are folded, each with a line that says what is in it.

import type { Data } from './logic.js'

export interface FormGroup {
  key: string
  label: string
  fields: readonly string[]
}

const ORIGIN: FormGroup = { key: 'origin', label: 'Herkunft und Rechte', fields: ['made_by', 'made_in', 'found_at', 'owner', 'recipient', 'language', 'license'] }
const SOURCES: FormGroup = { key: 'sources', label: 'Quellen und Links', fields: ['sources', 'links'] }
const OTHER: FormGroup = { key: 'other', label: 'Weitere Angaben', fields: ['other'] }
const INTERNAL: FormGroup = { key: 'internal', label: 'Intern', fields: ['notes', 'ai_context'] }

/** The groups of a type, in their order. */
export const groupsOf = (type: string): readonly FormGroup[] => (type === 'object' ? [ORIGIN, INTERNAL] : [SOURCES, OTHER, INTERNAL])

/** Where the open fields of an object come, first what it is and shows; the files end the open part. */
const OBJECT_ORDER = ['parent', 'kind', 'title', 'description', 'caption', 'alt', 'date', 'about', 'tags', 'files']

export interface FormPlan {
  open: string[]
  groups: { group: FormGroup; fields: string[] }[]
}

/** The fields of a form that are shown (in the order of the model), as the open ones and the groups that have any. */
export function planOf(type: string, fields: readonly string[]): FormPlan {
  const groups = groupsOf(type)
    .map((group) => ({ group, fields: group.fields.filter((f) => fields.includes(f)) }))
    .filter((g) => g.fields.length > 0)
  const inGroup = new Set(groups.flatMap((g) => g.fields))
  const rank = (name: string) => (type === 'object' ? (OBJECT_ORDER.includes(name) ? OBJECT_ORDER.indexOf(name) : OBJECT_ORDER.length) : name === 'parent' ? 0 : 1)
  return { open: fields.filter((f) => !inGroup.has(f)).sort((a, b) => rank(a) - rank(b)), groups }
}

/** The line of a folded group: what its fields say (`say`), one after the other; a field that is empty is left out. */
export const groupLine = (fields: readonly string[], data: Data | undefined, say: (field: string) => string): string =>
  fields.flatMap((f) => (data?.[f] === undefined ? [] : [say(f)])).filter(Boolean).join(' · ')
