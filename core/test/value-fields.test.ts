import { describe, expect, it } from 'vitest'
import { absorb, checkConsistency, checkRefs, currentValues, dropRefs, entryPath, indexEntry, mergeTrees, refsOf, today, validateEntryYaml, valueOf, valuesOf } from '../src/index.js'
import { uid } from './fixtures.js'
import { parse } from 'yaml'

const [hafen, kai, verein, anna, kran, nowhere] = ['hafen', 'kai', 'verein', 'anna', 'kran', 'gibts-nicht'].map(uid)
const lookup = (id: string) => ({ [hafen]: { type: 'place' }, [kai]: { type: 'place' }, [verein]: { type: 'organization' }, [anna]: { type: 'person' } } as Record<string, { type: string }>)[id]

const event = (extra: string) => `id: ${kran}\ntype: event\nname:\n  - value: Kran\n${extra}`
const found = (data: Record<string, unknown>) => checkConsistency({ id: kran, name: [{ value: 'X' }], ...data }).map((i) => `${i.path}: ${i.message}`)

describe('places and organizers, now and earlier', () => {
  it('are lists of values with an optional period, sources and a note', () => {
    expect(validateEntryYaml(event(`place:\n  - value: ${hafen}\n    period: 1950/1990\n    note: am Kai\n  - value: ${kai}\norganizer:\n  - value: ${verein}\n    period: /1980\n    sources: [chronik]\nsources:\n  chronik:\n    text: Chronik\n`))).toEqual([])
    expect(validateEntryYaml(event('place:\n  - period: 1950/1990\n'))).not.toEqual([])
    expect(validateEntryYaml(event(`place:\n  - value: ${hafen}\n    nope: 1\n`))).not.toEqual([])
    expect(validateEntryYaml(event(`place:\n  - value: ${hafen}\n    sources: [fehlt]\n`)).map((i) => i.path)).toEqual(['/place/0/sources/0'])
  })

  it('refer to entries of the right type, the former ones too', () => {
    const entry = { id: kran, type: 'event', name: [{ value: 'Kran' }], place: [{ value: hafen, period: '/1970' }], organizer: [{ value: anna }, { value: hafen }, { value: nowhere }] }
    expect(checkRefs(entry, lookup).map((i) => i.path)).toEqual(['/organizer/1/value', '/organizer/2/value'])
    expect(refsOf(entry)).toEqual(expect.arrayContaining([hafen, anna]))
    // an object is to be found with somebody, at an organization or in a place
    expect(checkRefs({ id: kran, type: 'object', found_at: [anna, verein, hafen, nowhere].map((value) => ({ value })) }, lookup).map((i) => i.path)).toEqual(['/found_at/3/value'])
    expect(indexEntry({ path: entryPath('event', kran), text: event(`place:\n  - value: ${hafen}\n    period: /1970\n`) }, 'sha')?.refs).toEqual([hafen])
  })
})

describe('the values of today', () => {
  const place = { type: 'place', kind: 'building', name: [{ value: 'Amtshaus' }], parent: [{ value: 'alt', period: '/1972' }, { value: 'neu' }], use: [{ value: 'school', period: '1900/1950' }, { value: 'museum' }, { value: 'other', label: 'Zollhaus' }] }

  it('are the ones without a period or with one that goes on; one where only one can be, else all', () => {
    expect(valueOf(place, 'parent')).toBe('neu')
    expect(valuesOf(place, 'use')).toEqual(['museum', 'Zollhaus'])
    expect(valueOf({ type: 'person', born: [{ value: '1888', sources: ['a'] }, { value: '1889', sources: ['b'] }] }, 'born')).toBe('1888')
    expect(valuesOf({ type: 'person', born: [{ value: '1888', sources: ['a'] }, { value: '1889', sources: ['b'] }] }, 'born')).toEqual(['1888'])
    expect(currentValues({ type: 'event', organizer: [{ value: 'a', period: '1923/' }, { value: 'b', period: '2014/..' }] }, 'organizer')).toEqual([{ value: 'b', period: '2014/..' }])
  })

  it('make the entry as it is today, without fields of which nothing holds any more', () => {
    expect(today(place)).toEqual({ type: 'place', kind: 'building', name: 'Amtshaus', parent: 'neu', use: ['museum', 'Zollhaus'] })
    expect(today({ type: 'event', organizer: [{ value: 'a', period: '/' }], place: [{ value: 'p' }] })).toEqual({ type: 'event', place: ['p'] })
    expect(Object.keys(today({ type: 'person', died: [{ value: '' }] }))).toEqual(['type'])
  })

  it('read plain texts too: the lines of the index, and lists of ids', () => {
    expect(valueOf({ type: 'place', parent: 'neu' }, 'parent')).toBe('neu')
    expect(valuesOf({ type: 'object', about: ['a', 'b'] }, 'about')).toEqual(['a', 'b'])
  })
})

describe('the check of values', () => {
  it('lets two hold at the same time where several can, else only if both have a source', () => {
    expect(found({ type: 'event', organizer: [{ value: anna }, { value: verein }] })).toEqual([])
    expect(found({ type: 'person', born: [{ value: '1888' }, { value: '1889' }] })).toEqual(['/born/0: two values: give both a source', '/born/1: two values: give both a source'])
    expect(found({ type: 'person', born: [{ value: '1888', sources: ['a'] }, { value: '1889', sources: ['b'] }], sources: { a: { text: 'A' }, b: { text: 'B' } } })).toEqual([])
    expect(found({ type: 'place', parent: [{ value: hafen }, { value: kai }] })[0]).toBe('/parent/0: two values at the same time: give one a period, or both a source')
    expect(found({ type: 'place', parent: [{ value: hafen, period: '/1972' }, { value: kai }] })).toEqual([])
  })

  it('wants a label for a free value, and none for the others; not the same one twice; a period that is right', () => {
    expect(found({ type: 'place', use: [{ value: 'other' }, { value: 'museum', label: 'x' }] })).toEqual(['/use/0/label: another value needs a label', '/use/1/label: a label only goes with the value other'])
    expect(found({ type: 'event', organizer: [{ value: anna }, { value: anna }] })).toEqual(['/organizer/1: the same value twice'])
    // the same archive may have it under two call numbers
    const at = (...notes: string[]) => found({ type: 'object', found_at: notes.map((note) => ({ value: verein, note })) })
    expect([at('Nr. 1', 'Nr. 2'), at('Nr. 1', 'Nr. 1')]).toEqual([[], ['/found_at/1: the same value twice']])
    expect(found({ type: 'event', organizer: [{ value: anna, period: '1910/1900' }] })).toEqual(['/organizer/0/period: the period ends before it begins'])
  })
})

describe('values when entries or branches are brought together', () => {
  it('adds what the other has, and of one at a time only what was earlier', () => {
    const keep = `id: a\ntype: event\nname:\n  - value: Kran\norganizer:\n  - value: x\n`
    const gone = `id: b\ntype: event\nname:\n  - value: Kran\norganizer:\n  - value: x\n    note: Kauf\n  - value: y\n    period: /1970\n`
    expect(parse(absorb(keep, gone)).organizer).toEqual([{ value: 'x' }, { value: 'y', period: '/1970' }])
    const [one, two] = [`id: a\ntype: person\nname:\n  - value: A\nborn:\n  - value: "1888"\n`, `id: b\ntype: person\nname:\n  - value: A\nborn:\n  - value: "1889"\ndied:\n  - value: "1950"\n`]
    expect(parse(absorb(one, two))).toMatchObject({ born: [{ value: '1888' }], died: [{ value: '1950' }] })
  })

  it('merges what both sides added; the same one written differently is a conflict', () => {
    const id = uid('kran')
    const path = entryPath('event', id)
    const text = (organizer: string) => `id: ${id}\ntype: event\nname:\n  - value: Kran\norganizer:\n  - value: a\n${organizer}`
    const merge = (mine: string, theirs: string) => mergeTrees({ base: { [path]: text('') }, mine: { [path]: text(mine) }, theirs: { [path]: text(theirs) } })
    const merged = merge('  - value: b\n', '  - value: c\n    period: /1970\n')
    expect(merged.conflicts).toEqual([])
    expect(parse(merged.writes[0]!.text).organizer).toEqual([{ value: 'a' }, { value: 'b' }, { value: 'c', period: '/1970' }])
    expect(merge('  - value: b\n    period: /1960\n', '  - value: b\n    period: /1970\n').conflicts.map((c) => c.field)).toEqual(['organizer'])
  })

  it('go with the entry they lead to', () => {
    expect(parse(dropRefs(event(`organizer:\n  - value: ${anna}\n  - value: ${verein}\nplace:\n  - value: ${hafen}\n`), new Set([anna, hafen])))).toEqual({ id: kran, type: 'event', name: [{ value: 'Kran' }], organizer: [{ value: verein }] })
  })
})
