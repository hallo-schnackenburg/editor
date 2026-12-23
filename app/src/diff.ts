// What a change does to an entry, in a form to read: field by field (what an editor wants to see), or line by line (the YAML).

import { MODEL, functionText, leadsTo, valueFields, valuesIn, nameLabel, namesIn, periodText, readObject, relationLabel, sourcesIn, statementsIn, transcriptsIn, withoutTranscripts, type RelationData, type EntryType, type EventDate } from '@editor/core'
import { objectTypes, fieldLabel, foundParts, occurrenceText, sourceText } from './logic.js'

export interface FieldChange {
  /** The field as it is written in the entry ("text.teaser" for a role of the text). */
  field: string
  /** What the person reads. */
  label: string
  before?: string
  after?: string
  /** A list of plain values (ids, names) as lines: what stayed, what was taken out, what was put in. */
  list?: Line[]
  /** A text that was changed in parts, as one text with what was taken out and put in (not when little of it is left). */
  parts?: Part[]
}

export interface Part {
  kind: 'same' | 'add' | 'del'
  text: string
}

/** The part of the words a changed text must keep, to be shown as one text with marks (else both versions are shown as they are). */
const KEPT = 0.3
/** The most pairs of words that are compared (the table of the comparison); longer texts are shown as both versions. */
const MAX_PAIRS = 4_000_000

/** Two versions of a text as one: the words (and the spaces between them) that stay, are taken out and are put in. Undefined when little is left of the text. */
export function wordDiff(before: string, after: string): Part[] | undefined {
  const a = before.split(/(\s+)/).filter(Boolean)
  const b = after.split(/(\s+)/).filter(Boolean)
  if (a.length * b.length > MAX_PAIRS) return undefined
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const raw: Part[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) raw.push({ kind: 'same', text: a[i++] }) && j++
    else if (table[i + 1][j] >= table[i][j + 1]) raw.push({ kind: 'del', text: a[i++] })
    else raw.push({ kind: 'add', text: b[j++] })
  }
  while (i < a.length) raw.push({ kind: 'del', text: a[i++] })
  while (j < b.length) raw.push({ kind: 'add', text: b[j++] })
  const words = (parts: Part[], kind: Part['kind']) => parts.filter((p) => p.kind === kind && p.text.trim() !== '').length
  const kept = words(raw, 'same')
  const most = Math.max(words(raw, 'same') + words(raw, 'del'), words(raw, 'same') + words(raw, 'add'))
  if (most === 0 || kept / most < KEPT) return undefined
  // A space between two changes belongs to the change; what is taken out comes before what is put in.
  const parts: Part[] = []
  let out = ''
  let into = ''
  const flush = () => {
    if (out) parts.push({ kind: 'del', text: out })
    if (into) parts.push({ kind: 'add', text: into })
    out = into = ''
  }
  raw.forEach((part, at) => {
    const between = part.kind === 'same' && part.text.trim() === '' && at > 0 && at < raw.length - 1 && raw[at - 1].kind !== 'same' && raw[at + 1].kind !== 'same'
    if (between) {
      out += part.text
      into += part.text
    } else if (part.kind === 'del') out += part.text
    else if (part.kind === 'add') into += part.text
    else {
      flush()
      const last = parts.at(-1)
      if (last?.kind === 'same') last.text += part.text
      else parts.push({ ...part })
    }
  })
  flush()
  return parts
}

const scalar = (value: unknown): string => (typeof value === 'string' ? value.trimEnd() : typeof value === 'object' && value !== null ? show(value) : String(value))

/** A value as text: a list as lines, a map as `key: value`. */
function show(value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'object' && v !== null ? Object.values(v).map(scalar).join(' · ') : scalar(v))).join('\n')
  if (typeof value === 'object' && value !== null) return Object.entries(value).map(([k, v]) => `${k}: ${scalar(v)}`).join(', ')
  return scalar(value)
}

/** The fields of an entry as `field → text`; the roles of `text` are fields of their own. */
function flatten(object: Record<string, unknown> | undefined): Map<string, string> {
  const fields = new Map<string, string>()
  for (const [key, value] of Object.entries(object ?? {})) {
    if (key === 'text' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
      for (const [role, text] of Object.entries(value)) fields.set(`text.${role}`, scalar(text))
    } else fields.set(key, show(value))
  }
  return fields
}

function labelOf(type: string | undefined, field: string): string {
  const fields = type && type in MODEL.types ? (MODEL.types[type as EntryType].fields as Record<string, { label: string }>) : {}
  if (field.startsWith('text.')) {
    const role = field.slice(5)
    const roles = MODEL.textRoles as Record<string, { label: string }>
    return `${fields.text?.label ?? 'Text'}: ${roles[role]?.label ?? role}`
  }
  return fields[field]?.label ?? (field === 'transcript' ? 'Abschrift' : field)
}

const isPlainList = (value: unknown): value is unknown[] => Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null)

/** The difference of two lists of plain values (one of them may be missing), or nothing if a field is not such a list. */
function listDiff(before: unknown, after: unknown): Line[] | undefined {
  if (!(Array.isArray(before) || Array.isArray(after))) return undefined
  if ((before !== undefined && !isPlainList(before)) || (after !== undefined && !isPlainList(after))) return undefined
  return lineDiff(before === undefined ? undefined : (before as unknown[]).map(String).join('\n'), after === undefined ? undefined : (after as unknown[]).map(String).join('\n'))
}

/** The fields that differ between the two versions of an entry (either may be missing: added, removed), in the order of the entry. */
export function fieldChanges(before: string | undefined, after: string | undefined, nameOf?: (id: string) => string | undefined, dataOf?: (id: string) => Record<string, unknown> | undefined): FieldChange[] {
  const read = (text: string | undefined, type?: string): Record<string, unknown> | undefined => {
    const object = text === undefined ? undefined : readObject(text)
    if (!object) return object
    const kindOf = object.kind
    const title = nameOf ?? (() => undefined)
    // The names, the values and the sources as people read them; one name or value that says nothing more is a plain text.
    const sources = sourcesIn(object)
    const known = (keys: string[] | undefined) => (keys ?? []).map((key) => (sources[key] ? sourceText(sources[key], title) : key))
    const names = namesIn(object).map((n) => [n.value, nameLabel(n), periodText(n.period), ...known(n.sources), n.note].filter(Boolean).join(' · '))
    if (Array.isArray(object.name)) object.name = names.length === 1 ? names[0] : names
    for (const [field, spec] of valueFields(type ?? object.type)) {
      if (!Array.isArray(object[field])) continue
      const values = valuesIn(object, field).map((v) => {
        const said = spec.of === 'ref' && leadsTo(spec, v.value) ? (title(v.value) ?? v.value) : spec.of === 'edtf' ? periodText(v.value) : (v.label ?? spec.options?.[v.value] ?? (spec.at && v.value === 'unknown' ? 'Unbekannt' : v.value))
        return [said, v.as && functionText(v.as, undefined).label, periodText(v.period), ...known(v.sources), ...foundParts(v), v.note].filter(Boolean).join(' · ')
      })
      object[field] = values.length === 1 && !spec.many ? values[0] : values
    }
    if (Array.isArray(object.other)) object.other = statementsIn(object).map((s) => [`${s.label}: ${s.value}`, periodText(s.period), ...known(s.sources), s.note].filter(Boolean).join(' · '))
    if (Array.isArray(object.relations)) object.relations = object.relations.map((r: RelationData) => (r && typeof r === 'object' ? [[relationLabel(r, object), r.with && (title(r.with) ?? r.with)].filter(Boolean).join(' '), periodText(r.period), ...known(r.sources), r.note].filter(Boolean).join(' · ') : r))
    if (Array.isArray(object.dates)) object.dates = object.dates.map((d: EventDate) => (typeof d?.start === 'string' ? [occurrenceText(d), d.note, ...known(d.sources), d.cancelled && 'ausgefallen'].filter(Boolean).join(' · ') : d))
    // What is written on the files is a text of its own: the files around it are technical data.
    const written = transcriptsIn(object).map((said) => `${said.text}${said.checked ? '\n(geprüft)' : ''}`).join('\n\n')
    if (written) Object.assign(object, { files: withoutTranscripts(object.files), transcript: written })
    if (object.sources) object.sources = Object.values(sources).map((s) => sourceText(s, title))
    for (const [field, spec] of Object.entries((MODEL.types as unknown as Record<string, { fields: Record<string, { kind: string; options?: Record<string, string> }> }>)[String(type ?? object.type)]?.fields ?? {})) {
      if (spec.kind === 'choice' && typeof object[field] === 'string') object[field] = spec.options?.[object[field] as string] ?? object[field]
    }
    if ((type ?? object.type) === 'object') {
      // What it is stands in one line (Dokument · Postkarte), and what is to be recognized in words.
      const said = objectTypes()[[kindOf, object.subtype].filter(Boolean).join(':')]
      if (said) Object.assign(object, { kind: said, subtype: undefined })
      const seen = object.recognizable as Record<string, unknown> | undefined
      if (seen && typeof seen === 'object') object.recognizable = Object.entries(MODEL.types.object.fields.recognizable.parts).flatMap(([part, spec]) => (seen[part] === true ? [spec.label] : [])).join(', ') || 'Nichts'
    }
    if (!nameOf) return object
    // A reference is an id: what the person reads is the name of the entry it leads to.
    const kind = String(type ?? object.type)
    const fields = (kind in MODEL.types ? MODEL.types[kind as EntryType].fields : {}) as Record<string, { ref?: unknown }>
    const named = (id: unknown) => (typeof id === 'string' ? (nameOf(id) ?? id) : id)
    return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, fields[key]?.ref ? (Array.isArray(value) ? value.map(named) : named(value)) : value]))
  }
  const was = read(before)
  const is = read(after, was?.type as string | undefined)
  const type = (is?.type ?? was?.type) as string | undefined
  // Who stands in a field before and after decides the form of its label (Eigentümerin).
  const [old, now] = [before, after].map((text) => (text === undefined ? undefined : readObject(text)))
  const wordFor = (field: string): string => {
    const labels = new Set([old, now].flatMap((data) => (data?.[field] === undefined ? [] : [fieldLabel({ ...data, type }, field, dataOf ?? (() => undefined))])))
    return labels.size === 1 && !field.startsWith('text.') && type !== undefined && type in MODEL.types ? [...labels][0] : labelOf(type, field)
  }
  const a = flatten(was)
  const b = flatten(is)
  const changes: FieldChange[] = []
  for (const field of new Set([...b.keys(), ...a.keys()])) {
    if (a.get(field) === b.get(field)) continue
    // One value on one side and several on the other: both are lists.
    const [had, has] = [was?.[field], is?.[field]]
    const list = had !== undefined && has !== undefined && Array.isArray(had) !== Array.isArray(has) ? listDiff([had].flat(), [has].flat()) : listDiff(had, has)
    const parts = !list && a.has(field) && b.has(field) ? wordDiff(a.get(field)!, b.get(field)!) : undefined
    changes.push({ field, label: wordFor(field), ...(list ? { list } : { ...(a.has(field) ? { before: a.get(field) } : {}), ...(b.has(field) ? { after: b.get(field) } : {}), ...(parts ? { parts } : {}) }) })
  }
  return changes
}

export interface Line {
  kind: 'same' | 'add' | 'del'
  text: string
}

/** The lines of two versions of a text, with what was taken out and put in (the longest common sequence; entries are small). */
export function lineDiff(before: string | undefined, after: string | undefined): Line[] {
  const a = before === undefined ? [] : before.replace(/\n$/, '').split('\n')
  const b = after === undefined ? [] : after.replace(/\n$/, '').split('\n')
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const lines: Line[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) lines.push({ kind: 'same', text: a[i++] }) && j++
    else if (table[i + 1][j] >= table[i][j + 1]) lines.push({ kind: 'del', text: a[i++] })
    else lines.push({ kind: 'add', text: b[j++] })
  }
  while (i < a.length) lines.push({ kind: 'del', text: a[i++] })
  while (j < b.length) lines.push({ kind: 'add', text: b[j++] })
  return lines
}
