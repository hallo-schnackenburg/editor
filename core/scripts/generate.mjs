// Turns contents.yaml (in the repository root) into the files the rest of the code reads:
//   schema/entry.schema.json    the JSON Schema of an entry (checked with Ajv in src/schema.ts)
//   src/model.generated.ts      the types, their folders, id rules, fields and the text roles, with the German names
// so that the app, the worker, the checks and the tests all share one model. Run it with `npm run generate`
// after changing contents.yaml.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const SOURCE = new URL('../../contents.yaml', import.meta.url)
const MODEL = new URL('../src/model.generated.ts', import.meta.url)
const SCHEMA = new URL('../schema/entry.schema.json', import.meta.url)
const WORDS = new URL('../../doc/schema/texte.yaml', import.meta.url)
const HELP = new URL('../../app/src/help.generated.ts', import.meta.url)

const NAME = /^[a-z][a-z0-9_]*$/
const isRecord = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)
const fail = (message) => {
  throw new Error(`contents.yaml: ${message}`)
}

/** The checked content of contents.yaml. */
export function read(yamlText) {
  const data = parse(yamlText)
  if (!isRecord(data)) fail('the file must be a mapping.')
  for (const key of ['schema', 'classes', 'ids', 'types', 'text_roles', 'defs', 'relation_kinds', 'name_kinds']) if (!isRecord(data[key])) fail(`${key} is missing.`)
  if (!isRecord(data.ids.ulid)) fail('ids.ulid is missing (the pattern references are checked with).')
  for (const [name, c] of Object.entries(data.classes)) if (!NAME.test(name) || typeof c.label !== 'string' || typeof c.dir !== 'string') fail(`classes.${name} needs a label and a dir.`)
  for (const [name, rule] of Object.entries(data.ids)) {
    try {
      new RegExp(rule.pattern)
    } catch {
      fail(`ids.${name} needs a pattern that is a regular expression.`)
    }
  }
  for (const [type, t] of Object.entries(data.types)) {
    if (!NAME.test(type) || typeof t.label !== 'string') fail(`types.${type} needs a lower-case name and a label.`)
    if (!(t.class in data.classes)) fail(`types.${type}.class must be one of: ${Object.keys(data.classes).join(', ')}.`)
    if (!(t.id in data.ids)) fail(`types.${type}.id must be one of: ${Object.keys(data.ids).join(', ')}.`)
    if (typeof t.dir !== 'string') fail(`types.${type} needs a dir.`)
    if (t.kinds !== undefined) {
      if (!isRecord(t.kinds) || Object.keys(t.kinds).length === 0) fail(`types.${type}.kinds must name the kinds.`)
      for (const [kind, k] of Object.entries(t.kinds)) {
        if (!NAME.test(kind) || !isRecord(k) || typeof k.label !== 'string' || !isRecord(k.subtypes) || !isRecord(k.files)) fail(`types.${type}.kinds.${kind} needs a label, subtypes and files.`)
      }
      const spec = t.fields?.kind?.schema?.enum
      if (!Array.isArray(spec) || spec.join() !== Object.keys(t.kinds).join()) fail(`types.${type}.fields.kind must be an enum of the kinds, in the same order.`)
      if (t.subtypes !== undefined) fail(`types.${type}: subtypes belong to the kinds.`)
      if (t.subtype_kinds !== undefined) fail(`types.${type}: subtype_kinds is for a type without kinds.`)
    }
    if (t.subtype_kinds !== undefined) {
      const options = t.fields?.kind?.schema?.enum
      const groups = isRecord(t.subtype_kinds) ? Object.entries(t.subtype_kinds) : []
      if (groups.length === 0 || !Array.isArray(options) || !t.subtypes || groups.some(([k, keys]) => !options.includes(k) || !Array.isArray(keys) || keys.some((s) => !(s in t.subtypes)))) fail(`types.${type}.subtype_kinds must map values of the field kind to subtypes of the type.`)
    }
    if (t.kind_roles !== undefined) {
      const kinds = t.fields?.kind?.schema?.enum
      if (!isRecord(t.kind_roles) || !Array.isArray(kinds) || Object.keys(t.kind_roles).some((k) => !kinds.includes(k))) fail(`types.${type}.kind_roles must map values of the field kind to lists of text roles.`)
      for (const [k, list] of Object.entries(t.kind_roles)) if (!Array.isArray(list) || list.length === 0 || list.some((r) => !(r in data.text_roles))) fail(`types.${type}.kind_roles.${k} must list text roles.`)
    }
    for (const [field, spec] of Object.entries(t.fields ?? {})) {
      if (!NAME.test(field) || ['id', 'type', 'subtype'].includes(field)) fail(`types.${type}.fields.${field}: not a usable field name.`)
      if (spec?.options !== undefined && !(isRecord(spec.options) && Array.isArray(spec.schema?.enum) && spec.schema.enum.every((v) => typeof spec.options[v] === 'string'))) fail(`types.${type}.fields.${field}.options must name every value of the enum.`)
      if (spec?.urls !== undefined && !(isRecord(spec.urls) && isRecord(spec.options) && Object.entries(spec.urls).every(([k, u]) => k in spec.options && /^https:\/\//.test(u)))) fail(`types.${type}.fields.${field}.urls must give https addresses of values of the options.`)
      if (!isRecord(spec) || typeof spec.label !== 'string' || [isRecord(spec.schema), Array.isArray(spec.ref), isRecord(spec.values)].filter(Boolean).length !== 1) fail(`types.${type}.fields.${field} needs a label and one of schema, ref (a list of types) and values.`)
      if (!worded(spec)) fail(`types.${type}.fields.${field}.forms: only female and male, each a text.`)
      if (spec.values) {
        const { edtf, ref, options, text, many, free, period, sources, function: fn, at, find, ...rest } = spec.values
        if (Object.keys(rest).length > 0) fail(`types.${type}.fields.${field}.values: unknown ${Object.keys(rest).join(', ')}.`)
        if ([edtf === true, Array.isArray(ref), isRecord(options), text === true].filter(Boolean).length !== 1) fail(`types.${type}.fields.${field}.values needs one of edtf, ref, options and text.`)
        for (const flag of [many, free, period, sources, fn, at, find]) if (flag !== undefined && flag !== true) fail(`types.${type}.fields.${field}.values: many, free, period, sources, function, at and find can only be true.`)
        if (free && !ref) fail(`types.${type}.fields.${field}.values: free (a text instead of an entry) goes with ref; a choice has it by itself.`)
        if (at && !(ref && free && many)) fail(`types.${type}.fields.${field}.values: at (where in the picture) goes with ref, free and many.`)
        if (find && !(ref && free && many && !sources)) fail(`types.${type}.fields.${field}.values: find (where something is to be found) goes with ref, free and many, and not with sources.`)
        for (const target of ref ?? []) if (!(target in data.types)) fail(`types.${type}.fields.${field}.values.ref: "${target}" is not a type.`)
        if (options && 'other' in options) fail(`types.${type}.fields.${field}.values.options: "other" is there by itself (with a label).`)
      }
      if (spec.hidden !== undefined && spec.hidden !== true) fail(`types.${type}.fields.${field}: hidden can only be true.`)
      if (spec.single !== undefined && !(spec.ref && spec.single === true && spec.max === undefined)) fail(`types.${type}.fields.${field}: single (true) belongs to a ref and excludes max.`)
      for (const target of spec.ref ?? []) if (!(target in data.types)) fail(`types.${type}.fields.${field}.ref: "${target}" is not a type.`)
      for (const subtype of spec.not_for ?? []) if (!(subtype in subtypesOf(t))) fail(`types.${type}.fields.${field}.not_for: "${subtype}" is not a subtype.`)
      for (const kind of spec.applies ?? []) if (!(kind in (t.kinds ?? {})) && !(t.fields?.kind?.schema?.enum ?? []).includes(kind)) fail(`types.${type}.fields.${field}.applies: "${kind}" is not a kind.`)
      for (const [part, prop] of Object.entries(spec.schema?.properties ?? {})) {
        if (prop?.ref === undefined) continue
        if (typeof prop.label !== 'string') fail(`types.${type}.fields.${field}.${part} needs a label.`)
        for (const target of prop.ref) if (!(target in data.types)) fail(`types.${type}.fields.${field}.${part}.ref: "${target}" is not a type.`)
      }
    }
  }
  for (const [name, def] of Object.entries(data.defs)) {
    for (const [part, prop] of Object.entries(def?.items?.properties ?? {})) {
      for (const target of prop?.ref ?? []) if (!(target in data.types)) fail(`defs.${name}.${part}.ref: "${target}" is not a type.`)
      if (prop?.ref !== undefined && typeof prop.label !== 'string') fail(`defs.${name}.${part} needs a label.`)
    }
  }
  if (!('other' in data.relation_kinds)) fail('relation_kinds needs other, for what fits none.')
  for (const [key, k] of Object.entries(data.relation_kinds)) {
    if (!NAME.test(key) || !isRecord(k) || typeof k.label !== 'string' || !Array.isArray(k.on) || k.on.length === 0) fail(`relation_kinds.${key} needs a lower-case key, a label and on (a list of types).`)
    const unknown = Object.keys(k).filter((part) => !['label', 'on', 'with', 'names', 'name_optional'].includes(part))
    if (unknown.length > 0) fail(`relation_kinds.${key}: unknown ${unknown.join(', ')}.`)
    for (const type of k.on) if (!(type in data.types) || !('relations' in (data.types[type].fields ?? {}))) fail(`relation_kinds.${key}.on: "${type}" is not a type with relations.`)
    if (!(isRecord(k.with) && typeof k.with.label === 'string' && Array.isArray(k.with.ref) && k.with.ref.length > 0 && k.with.ref.every((t) => t in data.types))) fail(`relation_kinds.${key}.with needs a label and ref (a list of types).`)
    for (const [name, n] of Object.entries(k.names ?? {})) {
      if (!NAME.test(name) || !worded(n)) fail(`relation_kinds.${key}.names.${name} needs a lower-case key and a label (and forms for female and male).`)
      if (n.inverse !== undefined && n.other_side !== undefined) fail(`relation_kinds.${key}.names.${name} has inverse or other_side, not both.`)
      if (n.inverse !== undefined && k.names[n.inverse]?.inverse !== name) fail(`relation_kinds.${key}.names.${name}.inverse: "${n.inverse}" has to name ${name} as its inverse.`)
      if (n.inverse !== undefined && !(k.on.every((t) => k.with.ref.includes(t)) && k.with.ref.every((t) => k.on.includes(t)))) fail(`relation_kinds.${key}.names.${name}.inverse: the kind has to stand at both sides.`)
      if (n.other_side !== undefined && !worded(n.other_side)) fail(`relation_kinds.${key}.names.${name}.other_side needs a label.`)
    }
  }
  for (const [key, k] of Object.entries(data.name_kinds)) {
    if (!NAME.test(key) || key === 'other' || !isRecord(k) || typeof k.label !== 'string' || !Array.isArray(k.on) || k.on.length === 0) fail(`name_kinds.${key} needs a lower-case key (not "other"), a label and on (a list of types).`)
    for (const type of k.on) if (data.types[type]?.fields?.name?.schema?.$ref !== '#/$defs/names') fail(`name_kinds.${key}.on: "${type}" is not a type with names.`)
  }
  for (const [role, r] of Object.entries(data.text_roles)) {
    if (!NAME.test(role) || typeof r.label !== 'string') fail(`text_roles.${role} needs a label.`)
    for (const fb of r.fallback ?? []) if (!(fb in data.text_roles) || fb === role) fail(`text_roles.${role}.fallback: "${fb}" is not another role.`)
  }
  for (const [type, t] of Object.entries(data.types)) {
    for (const [field, spec] of Object.entries(t.fields ?? {})) {
      const ref = spec.schema?.$ref
      if (ref && !(ref.replace('#/$defs/', '') in data.defs)) fail(`types.${type}.fields.${field}: ${ref} is not in defs.`)
    }
  }
  return data
}

/** The subtypes of a type; of a type with kinds, those of all its kinds (which of them goes with which kind is checked in core). */
const subtypesOf = (t) => (t.kinds ? Object.assign({}, ...Object.values(t.kinds).map((k) => k.subtypes)) : (t.subtypes ?? {}))
const subtypeKeys = (t) => Object.keys(subtypesOf(t))

/** The schema of a field with values: a list of `value` with what else is said about it. */
function valuesSchema({ edtf, ref, options, text, free, period, sources, function: fn, at, find }) {
  return {
    type: 'array',
    minItems: 1,
    items: {
      type: 'object',
      required: ['value'],
      properties: {
        value: text ? { type: 'string', minLength: 1 } : edtf ? { $ref: '#/$defs/edtf' } : ref ? { description: `Id of: ${ref.join(', ')}${free ? ', or other with a label' : ''}${at ? ', or unknown' : ''}.`, type: 'string', pattern: at ? '__SLUG_OTHER_OR_UNKNOWN__' : free ? '__SLUG_OR_OTHER__' : '__SLUG__' } : { enum: [...Object.keys(options), 'other'] },
        ...(options || free ? { label: { type: 'string', minLength: 1 } } : {}),
        ...(period ? { period: { $ref: '#/$defs/period' } } : {}),
        ...(sources ? { sources: { $ref: '#/$defs/source_keys' }, note: { type: 'string', minLength: 1 } } : {}),
        ...(fn
          ? { as: { type: 'object', minProperties: 1, properties: Object.fromEntries(['kind', 'with', 'name'].map((part) => [part, { type: 'string', minLength: 1 }])), additionalProperties: false } }
          : {}),
        ...(find
          ? {
              original: { const: true },
              uri: { type: 'string', pattern: '^https?://\\S+$' },
              note: { type: 'string', minLength: 1 },
            }
          : {}),
        ...(at ? { at: { type: 'object', required: ['x', 'y', 'w', 'h'], properties: Object.fromEntries(['x', 'y', 'w', 'h'].map((part) => [part, { type: 'number', minimum: 0, maximum: 1 }])), additionalProperties: false } } : {}),
      },
      additionalProperties: false,
    },
  }
}

const toSchema = (spec) =>
  spec.values ? valuesSchema(spec.values) : spec.ref
    ? spec.single
      ? { description: `Id of: ${spec.ref.join(', ')}.`, type: 'string', pattern: '__SLUG__' }
      : { description: `Ids of: ${spec.ref.join(', ')}.`, type: 'array', minItems: 1, ...(spec.max ? { maxItems: spec.max } : {}), uniqueItems: true, items: { type: 'string', pattern: '__SLUG__' } }
    : spec.schema

/** The JSON Schema of an entry. */
export function schemaOf(model) {
  const { types, text_roles: roles } = model
  // A reference leads to an entry of any kind: the pattern allows the ids of all (all ids are ULIDs).
  const slug = model.ids.ulid.pattern
  const patch = (node) => {
    if (Array.isArray(node)) return node.map(patch)
    if (!isRecord(node)) return node === '__SLUG__' ? slug : node === '__SLUG_OR_OTHER__' ? `^(?:other|${slug.replace(/^\^|\$$/g, '')})$` : node === '__SLUG_OTHER_OR_UNKNOWN__' ? `^(?:other|unknown|${slug.replace(/^\^|\$$/g, '')})$` : node
    // A property of an object that is a reference (`relations.with`): the same schema as a reference field.
    if (Array.isArray(node.ref)) return patch(toSchema(node))
    // The German name of a property is for the editor, not for the schema (a property that is itself called `label` has a schema as its value).
    return Object.fromEntries(Object.entries(node).filter(([k, v]) => !(k === 'label' && typeof v === 'string')).map(([k, v]) => [k, patch(v)]))
  }
  const $defs = {}
  for (const [name, def] of Object.entries(model.defs)) $defs[name] = patch(def)
  $defs.text = { ...$defs.text, propertyNames: { enum: Object.keys(roles) } }
  // The kind of a relation is one of the catalog.
  $defs.relations.items.properties.kind = { enum: Object.keys(model.relation_kinds) }
  // The kind of a name: one of the catalog, or `other`.
  $defs.names.items.properties.kind = { enum: [...Object.keys(model.name_kinds), 'other'] }
  for (const [type, t] of Object.entries(types)) {
    const fields = t.fields ?? {}
    const subtypes = subtypeKeys(t)
    $defs[`entry_${type}`] = {
      required: ['id', 'type', ...Object.entries(fields).filter(([, f]) => f.required).map(([name]) => name)],
      properties: {
        id: { type: 'string', pattern: model.ids[t.id].pattern },
        subtype: subtypes.length ? { enum: subtypes } : false,
        ...Object.fromEntries(Object.entries(fields).map(([name, spec]) => [name, patch(toSchema(spec))])),
      },
    }
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: model.schema.id,
    $comment: 'Generated from contents.yaml by `npm run generate` in core. Do not edit.',
    title: model.schema.title,
    description: `${model.schema.description} In a file the type is a path (object:image:photo, place:locality:village, folder:album, content:news): split it into type, kind and subtype before checking an entry with this schema.`,
    type: 'object',
    required: ['id', 'type'],
    properties: { id: { type: 'string' }, type: { enum: Object.keys(types) } },
    allOf: Object.keys(types).map((type) => ({ if: { properties: { type: { const: type } }, required: ['type'] }, then: { $ref: `#/$defs/entry_${type}` } })),
    unevaluatedProperties: false,
    $defs,
  }
}

/** A label, with its forms for a gender if it has some. */
function worded(x) {
  return isRecord(x) && typeof x.label === 'string' && (x.forms === undefined || (isRecord(x.forms) && Object.entries(x.forms).every(([g, form]) => ['female', 'male'].includes(g) && typeof form === 'string')))
}

/** How a field is shown in the editor: from its schema. `other` can only be changed in the YAML. */
export function kindOf(spec) {
  if (spec.values) return 'values'
  if (spec.ref) return 'ref'
  const s = spec.schema
  if (Array.isArray(s.enum)) return 'choice'
  if (s.$ref === '#/$defs/links') return 'links'
  if (s.$ref === '#/$defs/upload_links') return 'uploadlinks'
  if (s.$ref === '#/$defs/tags') return 'tags'
  if (s.$ref === '#/$defs/names') return 'names'
  if (s.$ref === '#/$defs/sources') return 'sources'
  if (s.$ref === '#/$defs/statements') return 'statements'
  if (s.$ref === '#/$defs/dates') return 'dates'
  if (s.$ref === '#/$defs/recurrence') return 'rule'
  if (s.$ref === '#/$defs/text') return 'text'
  if (s.$ref === '#/$defs/edtf') return 'edtf'
  if (s.$ref === '#/$defs/period') return 'string'
  if (s.$ref === '#/$defs/relations') return 'relations'
  if (s.$ref === '#/$defs/source_keys') return 'sourcekeys'
  if (s.type === 'array' && s.items?.$ref === '#/$defs/file') return 'files'
  if (s.type === 'boolean') return 'boolean'
  if (s.type === 'object' && s.properties?.lat && s.properties?.lon) return 'location'
  if (s.type === 'object' && s.properties && Object.values(s.properties).every((p) => typeof p.label === 'string')) return 'group'
  if (s.type === 'string' && s.format === 'date') return 'date'
  if (s.type === 'string' && s.format === 'date-time') return 'datetime'
  if (s.type === 'string') return 'string'
  return 'other'
}

/** What the code reads of a field with values: `of` (what the value is), the types or options of it, and which parts there are. */
const valuesOf = ({ edtf, ref, options, text, many, free, period, sources, function: fn, at, find }) => ({
  of: text ? 'text' : edtf ? 'edtf' : ref ? 'ref' : 'choice',
  ...(ref ? { ref } : {}),
  ...(options ? { options } : {}),
  ...(many ? { many: true } : {}),
  ...(free ? { free: true } : {}),
  ...(period ? { period: true } : {}),
  ...(sources ? { sourced: true } : {}),
  ...(fn ? { function: true } : {}),
  ...(at ? { at: true } : {}),
  ...(find ? { find: true } : {}),
})

/** The parts of an object field, described like fields. A list of objects (`relations`) has the parts of its items, a map of objects (`sources`) those of its values. */
function partsOf(spec, model) {
  const def = spec.schema.$ref ? model.defs[spec.schema.$ref.replace('#/$defs/', '')] : undefined
  const schema = def ? (def.items ?? def.additionalProperties) : spec.schema
  return Object.fromEntries(
    Object.entries(schema.properties).map(([name, prop]) => {
      const part = prop.ref ? prop : { schema: prop }
      return [name, { label: prop.label, kind: kindOf(part), ...(prop.ref ? { ref: prop.ref } : {}), ...(prop.single ? { single: true } : {}), ...(prop.description ? { description: prop.description } : {}) }]
    }),
  )
}

/** The text of the generated TypeScript file. */
export function modelOf(model) {
  const types = Object.fromEntries(
    Object.entries(model.types).map(([type, t]) => [
      type,
      {
        class: t.class,
        label: t.label,
        dir: t.dir,
        id: t.id,
        subtypes: subtypesOf(t),
        ...(t.subtype_kinds ? { subtypeKinds: t.subtype_kinds } : {}),
        ...(t.kind_roles ? { kindRoles: t.kind_roles } : {}),
        fields: Object.fromEntries(Object.entries(t.fields ?? {}).map(([name, f]) => [name, { label: f.label, ...(f.forms ? { forms: f.forms } : {}), kind: kindOf(f), required: Boolean(f.required), ...(f.values ? valuesOf(f.values) : {}), ...(f.ref ? { ref: f.ref } : {}), ...(f.max ? { max: f.max } : {}), ...(f.single ? { single: true } : {}), ...(f.options ? { options: f.options } : {}), ...(f.urls ? { urls: f.urls } : {}), ...(f.description ? { description: f.description } : {}), ...(f.multiline ? { multiline: true } : {}), ...(f.hidden ? { hidden: true } : {}), ...(f.readonly ? { readonly: true } : {}), ...(f.applies ? { applies: f.applies } : {}), ...(f.not_for ? { notFor: f.not_for } : {}), ...(['group', 'relations', 'sources'].includes(kindOf(f)) ? { parts: partsOf(f, model) } : {}) }])),
        ...(t.kinds ? { kinds: Object.fromEntries(Object.entries(t.kinds).map(([kind, k]) => [kind, { label: k.label, subtypes: k.subtypes, files: k.files, ...(k.parents ? { parents: k.parents } : {}) }])) } : {}),
      },
    ]),
  )
  const roles = Object.fromEntries(
    Object.entries(model.text_roles).map(([role, r]) => [role, { label: r.label, ...(r.max ? { max: r.max } : {}), fallback: r.fallback ?? [], ...(r.description ? { description: r.description } : {}) }]),
  )
  const body = {
    classes: Object.fromEntries(Object.entries(model.classes).map(([name, c]) => [name, { label: c.label, dir: c.dir }])),
    ids: Object.fromEntries(Object.entries(model.ids).map(([name, r]) => [name, { pattern: r.pattern }])),
    types,
    textRoles: roles,
    nameKinds: Object.fromEntries(Object.entries(model.name_kinds).map(([key, k]) => [key, { label: k.label, on: k.on }])),
    relationKinds: Object.fromEntries(
      Object.entries(model.relation_kinds).map(([key, k]) => [
        key,
        {
          label: k.label,
          on: k.on,
          with: k.with,
          ...(k.name_optional ? { nameOptional: true } : {}),
          names: Object.fromEntries(Object.entries(k.names ?? {}).map(([name, { other_side: otherSide, ...n }]) => [name, { ...n, ...(otherSide ? { otherSide } : {}) }])),
        },
      ]),
    ),
  }
  return `// Generated from contents.yaml by \`npm run generate\` in core. Do not edit.

export const MODEL = ${JSON.stringify(body, null, 2)} as const

export type EntryType = keyof typeof MODEL.types
export type EntryClass = keyof typeof MODEL.classes
export type TextRole = keyof typeof MODEL.textRoles
export type RelationKind = keyof typeof MODEL.relationKinds

export const ENTRY_TYPES = Object.keys(MODEL.types) as EntryType[]
export const TEXT_ROLES = Object.keys(MODEL.textRoles) as TextRole[]
`
}

/** What the "?" beside the fields of the form says, by type and field: the words of the readable schema (doc/schema/texte.yaml), in the form some of its own. */
export function helpOf(model, words) {
  const help = Object.fromEntries(
    Object.entries(model.types).map(([type, t]) => {
      // The page of the schema has a chapter on relations, the form has not.
      const said = Object.fromEntries(Object.keys(t.fields ?? {}).map((field) => [field, (words.typen[type]?.felder?.[field] ?? words.gemeinsam[field] ?? fail(`texte.yaml: ${type}.${field} has no words.`)).replace(field === 'relations' ? /, siehe Relationen$/ : '', '')]))
      return [type, { ...said, ...words.formular?.[type] }]
    }),
  )
  return `// Generated from doc/schema/texte.yaml by \`npm run generate\` in core. Do not edit.

export const HELP: Record<string, Record<string, string>> = ${JSON.stringify(help, null, 2)}
`
}

/** Both generated files, as text, for the text of contents.yaml. */
export function render(yamlText) {
  const model = read(yamlText)
  return { model: modelOf(model), schema: `${JSON.stringify(schemaOf(model), null, 2)}\n` }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { model, schema } = render(readFileSync(SOURCE, 'utf8'))
  writeFileSync(MODEL, model)
  writeFileSync(SCHEMA, schema)
  writeFileSync(HELP, helpOf(read(readFileSync(SOURCE, 'utf8')), parse(readFileSync(WORDS, 'utf8'))))
  console.log('Wrote core/src/model.generated.ts, core/schema/entry.schema.json and app/src/help.generated.ts')
}
