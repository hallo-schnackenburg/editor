// The type of an entry in a YAML file is a path: `object:image:photo`, `place:locality:village`, `folder:album`, `content:news`, or only
// `event`. A path may stop early (`object`, `content`): it then means "any". In the code the path is split into `type`, `kind` and
// `subtype`; this module is the only place that knows both forms. A file with the old form (`type: object`, `kind: image`, `subtype:
// photo` as separate keys) is read as well; what the editor writes is the path.

import { parseDocument } from 'yaml'
import { isMap } from 'yaml'
import { MODEL } from './model.generated.js'

export type TypeParts = { type: string; kind?: string; subtype?: string }

type TypeSpec = { fields: Record<string, unknown>; subtypes: Record<string, string> }
const specOf = (type: string): TypeSpec | undefined => (MODEL.types as unknown as Record<string, TypeSpec>)[type]

/** A type with the field `kind` has a kind as the second part of its path and the subtype as the third; one without has the subtype second. */
const hasKind = (type: string): boolean => 'kind' in (specOf(type)?.fields ?? {})
const hasSubtype = (type: string): boolean => Object.keys(specOf(type)?.subtypes ?? {}).length > 0

/** `object:image:photo` as its parts. The parts that are missing are left out. */
export function splitType(path: string): TypeParts {
  const [type = '', second, third] = path.split(':')
  if (hasKind(type)) return { type, ...(second ? { kind: second } : {}), ...(third ? { subtype: third } : {}) }
  return { type, ...(second ? { subtype: second } : {}) }
}

/** The parts as a path. A subtype after a missing kind cannot be written and goes. */
export function joinType({ type, kind, subtype }: TypeParts): string {
  if (hasKind(type)) return [type, ...(kind ? [kind, ...(subtype ? [subtype] : [])] : [])].join(':')
  return subtype ? `${type}:${subtype}` : type
}

/** The data of a file in the form the code works with: the path split into `type`, `kind` and `subtype`. The old form stays as it is. */
export function splitData(data: Record<string, unknown>): Record<string, unknown> {
  if (typeof data.type !== 'string' || !data.type.includes(':')) return data
  const { type, kind, subtype } = splitType(data.type)
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    result[key] = key === 'type' ? type : value
    if (key === 'type') {
      if (kind !== undefined) result.kind = kind
      if (subtype !== undefined) result.subtype = subtype
    }
  }
  return result
}

/** The text of a file with the old form (`kind` and `subtype` as keys of their own) turned into the path. Anything else comes back unchanged. */
export function foldText(text: string): string {
  const doc = parseDocument(text)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return text
  const data = doc.toJS() as Record<string, unknown>
  if (typeof data.type !== 'string' || !(hasKind(data.type.split(':')[0]!) || hasSubtype(data.type.split(':')[0]!))) return text
  if (!('kind' in data) && !('subtype' in data)) return text
  const base = splitType(data.type)
  const type = base.type
  const kind = hasKind(type) ? (typeof data.kind === 'string' ? data.kind : base.kind) : undefined
  const subtype = typeof data.subtype === 'string' ? data.subtype : base.subtype
  const path = joinType({ type, kind, subtype })
  // The lines are edited as they are, so that nothing else in the file changes (the yaml library would fold long lines).
  const line = (key: string) => new RegExp(`^${key}:[ \\t]*[^\\n#]*(?:#[^\\n]*)?\\r?\\n`, 'm')
  let edited = text.replace(line('type'), `type: ${path}\n`)
  if (hasKind(type)) edited = edited.replace(line('kind'), '')
  edited = edited.replace(line('subtype'), '')
  if (!edited.includes(`type: ${path}\n`) || !isFolded(edited, path)) {
    doc.set('type', path)
    if (hasKind(type)) doc.delete('kind')
    doc.delete('subtype')
    return doc.toString()
  }
  return edited
}

const isFolded = (text: string, path: string): boolean => {
  const data = parseDocument(text).toJS() as Record<string, unknown>
  return data.type === path && !('subtype' in data) && !(hasKind(path.split(':')[0]!) && 'kind' in data)
}

/** Sets `kind` or `subtype` of the entry in the text: the part of the path changes. An empty value takes the part out (and the subtype after a kind that goes). */
export function setTypePart(text: string, part: 'kind' | 'subtype', value: string | undefined): string {
  const doc = parseDocument(text)
  if (doc.errors.length > 0 || !isMap(doc.contents)) throw new Error('The YAML has a syntax error; fix it first.')
  const data = doc.toJS() as Record<string, unknown>
  const now = splitData(foldData(data))
  const parts: TypeParts = { type: String(now.type), ...(typeof now.kind === 'string' ? { kind: now.kind } : {}), ...(typeof now.subtype === 'string' ? { subtype: now.subtype } : {}) }
  if (value) parts[part] = value
  else delete parts[part]
  if (part === 'kind' && !value) delete parts.subtype
  doc.set('type', joinType(parts))
  doc.delete('kind')
  doc.delete('subtype')
  return doc.toString()
}

/** The data with the parts of the old form folded into `type`: the form in the file. */
export function foldData(data: Record<string, unknown>): Record<string, unknown> {
  const split = splitData(data)
  if (typeof split.type !== 'string') return split
  const type = split.type
  if (!(hasKind(type) || hasSubtype(type))) return split
  const result: Record<string, unknown> = {}
  const path = joinType({ type, kind: hasKind(type) && typeof split.kind === 'string' ? split.kind : undefined, subtype: typeof split.subtype === 'string' ? split.subtype : undefined })
  for (const [key, value] of Object.entries(split)) {
    if (key === 'type') result.type = path
    else if (!((key === 'kind' && hasKind(type)) || key === 'subtype')) result[key] = value
  }
  return result
}
