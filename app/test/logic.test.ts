import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ID, uid } from './ids.js'
import { nameOf, entryPath, readObject, validateEntry } from '@editor/core'
import { isPhotoAlbum, programmeOf, activeLinkVersion, renewedLinks, sortedTags, autoAddress, inheritedPostalCode, kindFromName, similarEntries, findHolder, fullName, holderOf, parseAddress, streetKey, describeIssue, issueText, nextDates, occurrenceText, whenText, fieldOfIssue, groups, idOf, namesOf, isDirty, issuesOf, makeEntry, makeStub, newEntry, usedTexts, withTitle, setRole, setValue, titleOf, typeOf, withText, shortName, newContextFor, newContextIn, newContextBelow, excludedTargets, migrated, moveOf, movedFile, renumbered, folderIndex, isFolder, type Entry } from '../src/logic.js'

const ROOT = new URL('../../core/test/fixtures/examples/', import.meta.url).pathname
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]))
const examples = () => walk(ROOT).map((f) => makeEntry(f.slice(ROOT.length), readFileSync(f, 'utf8'), 'sha'))
const find = (id: string) => examples().find((e) => idOf(e) === id)!
const ULID = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/

describe('an entry', () => {
  it('knows its id, type and what people call it', () => {
    const e = find(ID.erika)
    expect([idOf(e), typeOf(e), titleOf(e)]).toEqual([ID.erika, 'person', 'Erika Mustermann'])
    expect(titleOf(find(ID.tradition))).toBe('Das Osterfeuer am Elbdeich')
    expect(titleOf(makeEntry(`entities/x/y/${ID.erika}.yaml`, 'nonsense: ['))).toBe(ID.erika)
  })

  it('is dirty once its text differs from the saved one', () => {
    const e = find(ID.erika)
    expect(isDirty(e)).toBe(false)
    expect(isDirty(withText(e, e.text + '# note\n'))).toBe(true)
  })
})

describe('issues', () => {
  const all = examples()
  it('are none for the examples', () => {
    for (const e of all) expect(issuesOf(e, all), e.path).toEqual([])
  })

  it('include the shape, the path and the references', () => {
    const content = find(ID.tradition)
    const broken = withText(content, content.text.replace(`value: ${ID.feuerwehr}`, `value: ${uid('gibts-nicht')}`))
    expect(issuesOf(broken, all).map((i) => i.message)).toEqual([`"${uid('gibts-nicht')}" does not exist`])
    expect(issuesOf(withText(content, 'id: ['), all)[0].message).toMatch(/syntax error/)
    expect(issuesOf({ ...content, path: 'contents/anders.yaml' }, all)[0].message).toMatch(/file name/)
  })

  it('belong to the field of their path', () => {
    expect(fieldOfIssue({ path: '/about/1', message: '' })).toBe('about')
    expect(fieldOfIssue({ path: '/text/teaser', message: '' })).toBe('text')
    expect(fieldOfIssue({ path: '/', message: '' })).toBeUndefined()
  })
})

describe('groups', () => {
  it('sort the entries by type and name, and filter', () => {
    const all = examples()
    expect(groups(all).map((g) => [g.label, g.entries.map(titleOf)])).toEqual([
      ['Person', ['Erika Mustermann']],
      ['Organisation', ['Freiwillige Feuerwehr Schnackenburg']],
      ['Ort', ['Festplatz am Elbdeich', 'Feuerwehrhaus Schnackenburg']],
      ['Ereignis', ['Osterfeuer in Schnackenburg']],
      ['Ordner', ['Osterfeuer', 'Traditionen']],
      ['Inhalt', ['Das Osterfeuer am Elbdeich']],
      ['Objekt', ['Osterfeuer am Deich']],
    ])
    expect(groups(all, 'feuerwehr').map((g) => g.label)).toEqual(['Organisation', 'Ort'])
  })
})

describe('setValue', () => {
  const person = find(ID.erika)

  it('changes a text field and keeps the rest', () => {
    const text = setValue(person, 'name', 'string', 'Erika M.')
    expect(text).toContain('name: Erika M.')
    expect(text).toContain('links:')
  })

  it('takes a field out when it is emptied', () => {
    expect(setValue(person, 'links', 'links', [{ label: '', url: '' }])).not.toContain('links')
    expect(setValue(person, 'links', 'links', [{ label: 'Homepage', url: '' }])).not.toContain('links')
    expect(setValue(find(ID.tradition), 'authors', 'ref', [])).not.toContain('authors')
  })

  it('writes references as a list, a location only when both numbers are there, and a flag only when set', () => {
    const place = newEntry('place', 'Fähre')
    expect(setValue(place, 'location', 'location', { lat: 53, lon: null })).not.toContain('location')
    expect(setValue(place, 'location', 'location', { lat: 53.01, lon: 11.5 })).toMatch(/location:\n {2}lat: 53.01\n {2}lon: 11.5/)
    const event = newEntry('event', 'Fest')
    expect(setValue(event, 'recurring', 'boolean', true)).toContain('recurring: true')
    expect(setValue(withText(event, setValue(event, 'recurring', 'boolean', true)), 'recurring', 'boolean', false)).not.toContain('recurring')
    expect(setValue(event, 'organizers', 'ref', ['a', 'b'])).toMatch(/organizers:\n {2}- a\n {2}- b/)
  })

  it('writes a text role as a block', () => {
    const content = newEntry('content', 'Fest')
    expect(setRole(content, 'teaser', 'Ein Satz.')).toContain('text:\n  teaser: |\n    Ein Satz.\n')
  })
})

describe('the folder of news', () => {
  it('lists the latest news first, those without a moment last', () => {
    const folder = makeEntry('folders/a/n.yaml', 'id: n\ntype: folder:news\nof: content\ntitle: Neuigkeiten\n', 'sha')
    const item = (id: string, at?: string) => makeEntry(`contents/${id}.yaml`, `id: ${id}\ntype: content:news\ntitle: ${id.toUpperCase()}\nparent: n\n${at ? `published_at: ${at}\n` : ''}`, 'sha')
    const news = [item('a', '2026-12-01T10:00:00+01:00'), item('b', '2026-12-09T20:15:00+01:00'), item('c'), item('d', '2026-12-09T19:00:00+01:00')]
    expect(folderIndex([folder, ...news], 'content').members.get('n')!.map((e) => idOf(e))).toEqual(['b', 'd', 'a', 'c'])
  })
})

describe('newEntry', () => {
  it('sets the moment of publication of a news item and an article, in Berlin time', () => {
    const now = new Date('2026-12-09T19:15:42Z')
    expect(newEntry('content', 'Fest', { kind: 'news', now }).text).toContain('published_at: 2026-12-09T20:15:00+01:00')
    expect(newEntry('content', 'Fest', { kind: 'article', now }).data?.published_at).toBe('2026-12-09T20:15:00+01:00')
    expect(newEntry('content', 'Fest', { kind: 'page', now }).data?.published_at).toBeUndefined()
    expect(newEntry('content', 'Fest', { now }).data?.published_at).toBeUndefined()
    expect(newEntry('person', 'Anna', { now }).data?.published_at).toBeUndefined()
  })

  it('makes a new id and files it by the id, where its class says', () => {
    const e = newEntry('person', 'Erika Müller')
    expect([e.sha, isDirty(e)]).toEqual([undefined, true])
    expect(e.path).toBe(entryPath('person', idOf(e)))
    expect(e.path).toMatch(/^entities\/[0-9a-z]\/[0-9a-z]\/[0-7][0-9a-hjkmnp-tv-z]{25}\.yaml$/)
    expect(e.text).toMatch(/^id: [0-7][0-9a-hjkmnp-tv-z]{25}\ntype: person\nname:\n  - value: "Erika Müller"\n$/)
    expect(idOf(e)).toMatch(ULID)
    expect(idOf(newEntry('person', 'Erika Müller'))).not.toBe(idOf(e))
  })

  it('files a content by its id too, as a title, in the folder it is made in (parent)', () => {
    const e = newEntry('content', 'Das Osterfeuer', { parent: ID.traditionen })
    expect(e.path).toMatch(/^contents\/[0-9a-z]\/[0-9a-z]\//)
    expect(e.text).toContain('title: "Das Osterfeuer"')
    expect(e.data?.parent).toBe(ID.traditionen)
    expect(idOf(e)).toMatch(ULID)
  })

  it('gives every new entry at least its top-level type, a content too', () => {
    for (const type of ['content', 'object', 'person', 'organization', 'place', 'event', 'thing', 'folder'] as const) {
      const e = newEntry(type, 'Neu', type === 'folder' ? { of: 'content' } : {})
      expect(e.text).toMatch(new RegExp(`^id: \\S+\ntype: ${type}\n`))
      expect(e.data?.type).toBe(type)
    }
  })

  it('writes the kind and the parent of a place, and the parent of an entry in a folder', () => {
    const e = newEntry('place', 'Haus 4', { parent: 'gummern', kind: 'building' })
    expect(e.text).toMatch(/^id: [0-7][0-9a-hjkmnp-tv-z]{25}\ntype: place:building\nname:\n  - value: "Haus 4"\nparent:\n  - value: gummern\n$/)
    expect(newEntry('person', 'Erika', { parent: 'x' }).data?.parent).toBe('x')
    const folder = newEntry('folder', 'Alben', { of: 'object' })
    expect(folder.text).toMatch(/^id: [0-7][0-9a-hjkmnp-tv-z]{25}\ntype: folder\nof: object\nname: "Alben"\n$/)
  })

  it('makes ids from the random bytes it is given, and refuses a name that has no letter', () => {
    const photo = newEntry('object', 'Kirchturm', { kind: 'image' }, (b) => b.fill(0))
    expect(idOf(photo)).toMatch(ULID)
    expect(photo.path).toBe(entryPath('object', idOf(photo)))
    expect(photo.text).toContain('type: object:image\ntitle: "Kirchturm"\n')
    expect(() => newEntry('person', '')).toThrow(/Name fehlt/)
  })
})

describe('where a new entry is made (the plus in the tree)', () => {
  const at = (id: string, name: string, kind: string, parent?: string) => makeEntry(`entities/places/${id}.yaml`, `id: ${id}\ntype: place\nname:\n  - value: ${name}\nkind: ${kind}\n${parent ? `parent: ${parent}\n` : ''}`)
  const gummern = at('gummern', 'Gummern', 'locality', 'schnackenburg')
  const markt = at('am-markt', 'Am Markt', 'street', 'schnackenburg')
  const topic = makeEntry(`folders/9/a/${ID.traditionen}.yaml`, `id: ${ID.traditionen}\ntype: folder\nof: content\nname: Traditionen\n`)
  const group = makeEntry('folders/a/a/aa.yaml', 'id: aa\ntype: folder\nof: object\nname: Fotos\n')

  it('takes the type from the node of the tree', () => {
    expect(newContextFor('entities')).toBeUndefined()
    expect(newContextFor('entities/places')).toEqual({ type: 'place', kind: 'locality' }) // the first places are localities
    expect(newContextFor('contents')).toBeUndefined()
  })

  it('makes an entry or a folder at the top of a tree of folders, or in a folder', () => {
    expect(newContextIn('person')).toEqual({ type: 'person' })
    expect(newContextIn('content', undefined, true)).toEqual({ type: 'folder', of: 'content' })
    expect(newContextIn('object', group)).toEqual({ type: 'object', parent: 'aa' })
    expect(newContextIn('object', group, true)).toEqual({ type: 'folder', of: 'object', parent: 'aa' })
  })

  it('makes the entry a node stands for the parent of a new one: a place in a place, a content in a folder of contents, an object in a folder of objects', () => {
    expect(newContextFor('', gummern)).toEqual({ type: 'place', parent: 'gummern', kind: undefined })
    expect(newContextFor('', markt)).toEqual({ type: 'place', parent: 'am-markt', kind: 'building' })
    expect(newContextFor('', topic)).toEqual({ type: 'content', parent: ID.traditionen })
    expect(newContextFor('', group)).toEqual({ type: 'object', parent: 'aa' })
  })

  it('does not offer an entry itself or what is in it as what it is in', () => {
    const ort = at('a', 'A', 'locality')
    const strasse = at('b', 'B', 'street', 'a')
    const haus = at('c', 'Haus', 'building', 'b')
    const andere = at('d', 'C', 'locality')
    expect(excludedTargets(ort, 'parent', [ort, strasse, haus, andere]).sort()).toEqual(['a', 'b', 'c'])
    expect(excludedTargets(strasse, 'parent', [ort, strasse, haus, andere]).sort()).toEqual(['b', 'c'])
    expect(excludedTargets(ort, 'about', [ort, strasse])).toEqual(['a'])
  })

  it('offers a plus at a street, but not at a building', () => {
    expect(newContextBelow(markt)).toEqual({ type: 'place', parent: 'am-markt', kind: 'building' })
    expect(newContextBelow(at('h', 'Am Markt 3', 'building', 'am-markt'))).toBeUndefined()
  })
})

const mk = (type: Parameters<typeof entryPath>[0], text: string) => makeEntry(entryPath(type, /^id: (\S+)/m.exec(text)![1]), text, 'sha')

describe('places', () => {
  it('shortens a house under the entry its folder is named after (with Nr.)', () => {
    expect([shortName('Am Markt 3', 'Am Markt'), shortName('Am Markt 3a', 'Am Markt'), shortName('Am Markt Passage', 'Am Markt'), shortName('Kirche Gartow', 'Am Markt'), shortName('Am Markt', 'Am Markt'), shortName('Schnackenburg (Kern)', 'Schnackenburg')]).toEqual(['Nr. 3', 'Nr. 3a', 'Passage', 'Kirche Gartow', 'Am Markt', 'Schnackenburg (Kern)'])
  })

  it('takes the id from the file name when the entry does not say', () => {
    expect(idOf(makeEntry(`entities/3/k/${ID.erika}.yaml`, ''))).toBe(ID.erika)
    expect(idOf(makeEntry('entities/x/y/z.yaml', 'id: x\n'))).toBe('x')
  })

  it('writes the parent of a place as what holds now, and takes it out when emptied', () => {
    const place = newEntry('place', 'Gummern')
    const set = setValue(place, 'parent', 'ref', 'schnackenburg')
    expect(set).toContain('parent:\n  - value: schnackenburg\n')
    expect(setValue(withText(place, set), 'parent', 'ref', undefined)).not.toContain('parent')
  })

  it('checks the kind of a place against the kind of its parent', () => {
    const [S, H, T] = [uid('s'), uid('h'), uid('st')]
    const town = mk('place', `id: ${S}\ntype: place\nname:\n  - value: S\nkind: locality\n`)
    const house = mk('place', `id: ${H}\ntype: place\nname:\n  - value: H\nkind: building\nparent:\n  - value: ${S}\n`)
    const street = mk('place', `id: ${T}\ntype: place\nname:\n  - value: St\nkind: street\nparent:\n  - value: ${H}\n`)
    expect(issuesOf(house, [town, house, street])).toEqual([])
    expect(issuesOf(street, [town, house, street]).map((i) => i.message)).toEqual(['a street lies in a locality, not in a building'])
  })
})

describe('events', () => {
  const event = (extra: string) => mk('event', `id: ${uid('lichterfest')}\ntype: event\nname:\n  - value: Lichterfest\n${extra}`)

  it('writes dates, and a rule only when it has text and a start', () => {
    const e = event('')
    expect(setValue(e, 'dates', 'dates', [{ start: '2026-11-28', note: 'Markt' }, { start: '' }])).toMatch(/dates:\n {2}- start: "?2026-11-28"?\n {4}note: Markt\n/)
    expect(setValue(e, 'rule', 'rule', { rrule: ' FREQ=YEARLY;BYADVENT=-1 ', start: '2024-01-01' })).toMatch(/rule:\n {2}rrule: FREQ=YEARLY;BYADVENT=-1\n {2}start: "?2024-01-01"?/)
    expect(setValue(e, 'rule', 'rule', { rrule: '', start: '2024-01-01' })).not.toContain('rule')
  })

  it('finds what an event lacks: a one-off event needs a date, a recurring one a rule that is right', () => {
    expect(issuesOf(event(''), []).map((i) => i.path)).toEqual(['/dates'])
    expect(issuesOf(event('dates:\n  - start: 2026-11-28\n'), [])).toEqual([])
    expect(issuesOf(event('recurring: true\n'), [])).toEqual([])
    expect(issuesOf(event('recurring: true\nrule:\n  rrule: FREQ=MONTHLY;BYADVENT=-1\n  start: 2024-01-01\n'), []).map((i) => i.path)).toEqual(['/rule'])
  })

  it('says it in German', () => {
    const e = event('')
    expect(describeIssue(e, { path: '/dates', message: 'a one-off event needs a date' })).toBe('Termine: Ein einmaliges Ereignis braucht mindestens einen Termin')
    expect(issueText('the end is before the start')).toBe('Das Ende liegt vor dem Beginn')
    expect(issueText('something else')).toBe('something else')
  })
})


describe('showing dates', () => {
  it('reads dates, and does not break on what is not one', () => {
    expect(whenText('2026-04-04')).toMatch(/04\.04\.2026/)
    expect(whenText('2026-04-04T20:00')).toContain('20:00 Uhr')
    expect(whenText(undefined)).toBe('')
    expect(whenText('bald')).toBe('bald')
    expect(whenText('1888~')).toBe('um 1888')
    expect(occurrenceText({ start: '2026-07-18T20:00', end: '2026-07-18T23:00' })).toMatch(/18\.07\.2026, 20:00–23:00 Uhr$/)
    expect(occurrenceText({ start: '2026-07-17T15:30', end: '2026-07-19T23:00' })).toMatch(/15:30 Uhr – .*19\.07\.2026, 23:00 Uhr$/)
    expect(occurrenceText({ start: '1939', end: '1945' })).toBe('1939–1945')
    expect(whenText('1963-07')).toBe('Juli 1963')
  })

  it('has no upcoming dates for a rule that is not right, instead of an error', () => {
    expect(nextDates({ rrule: 'FREQ=YEARLY;BYEASTER=-1', start: '2020-01-01' })).toHaveLength(3)
    expect(nextDates({ rrule: undefined, start: '2020-01-01' } as never)).toEqual([])
    expect(nextDates({ rrule: 'FREQ=YEARLY', start: undefined } as never)).toEqual([])
    expect(nextDates({} as never)).toEqual([])
  })

  it('gives the span of a rule with days', () => {
    const [first] = nextDates({ rrule: 'FREQ=YEARLY;BYMONTH=7;BYDAY=3FR', start: '2020-01-01', days: 3 })
    expect(first.end).toBeDefined()
    expect(occurrenceText({ start: '2026-07-17', end: '2026-07-19', source: 'rule' })).toMatch(/17\.07\.2026 – .*19\.07\.2026/)
  })

  it('keeps days of a rule only from two on', () => {
    const event = makeEntry('entities/e/p/01m9az1veqdq45az92kk4rd68p.yaml', 'id: 01m9az1veqdq45az92kk4rd68p\ntype: event\nname:\n  - value: Fest\n')
    expect(setValue(event, 'rule', 'rule', { rrule: 'FREQ=YEARLY', start: '2026-07-17', days: 3 })).toContain('days: 3')
    expect(setValue(event, 'rule', 'rule', { rrule: 'FREQ=YEARLY', start: '2026-07-17', days: 1 })).not.toContain('days')
    expect(setValue(event, 'rule', 'rule', { rrule: 'FREQ=YEARLY', start: '2026-07-17', days: null })).not.toContain('days')
  })

  it('lists the programme of an event: the latest year first, by day and time, parts without a date at the end', () => {
    const fest = makeEntry('entities/e/p/01m9az1veqdq45az92kk4rd68p.yaml', 'id: 01m9az1veqdq45az92kk4rd68p\ntype: event\nname:\n  - value: Schützenfest\nrecurring: true\nrule:\n  rrule: FREQ=YEARLY;BYMONTH=7;BYDAY=3FR\n  start: "2020-01-01"\n  days: 3\n')
    const part = (n: string, name: string, dates: string) => makeEntry(`entities/e/${n}/01m9az1veqdq45az92kk4rd68${n}.yaml`, `id: 01m9az1veqdq45az92kk4rd68${n}\ntype: event\nname:\n  - value: ${name}\nparent: 01m9az1veqdq45az92kk4rd68p\n${dates}`)
    const tanz = part('q', 'Tanz', 'dates:\n  - start: "2026-07-18T20:00"\n  - start: "2027-07-17T19:00"\n')
    const antreten = part('r', 'Antreten', 'dates:\n  - start: "2027-07-16T16:00"\n  - start: "2026-07-17T16:00"\n    cancelled: true\n')
    const offen = part('s', 'Offen', '')
    expect(programmeOf(fest, [offen, tanz, fest, antreten]).map((p) => [titleOf(p.part), p.start, p.feast, p.day])).toEqual([
      ['Antreten', '2027-07-16T16:00', '2027-07-16', 1],
      ['Tanz', '2027-07-17T19:00', '2027-07-16', 2],
      ['Tanz', '2026-07-18T20:00', '2026-07-17', 2],
      ['Offen', undefined, undefined, undefined],
    ])
  })
})

describe('objects in the form', () => {
  const photo = () => makeEntry('objects/a/e/01kb4z8m3q7xv2n5r6t9c0d1ae.yaml', 'id: 01kb4z8m3q7xv2n5r6t9c0d1ae\ntype: object\nkind: image\ntitle: Foto\n', 'sha')

  it('sets a group field from its parts, and takes empty parts and the whole field out', () => {
    const entry = photo()
    const text = setValue(entry, 'original', 'group', { holder: ['erika-mustermann'], number: '' })
    expect(text).toContain('original:\n  holder:\n    - erika-mustermann\n')
    expect(text).not.toContain('number')
    expect(setValue(withText(entry, text), 'original', 'group', { holder: [], number: '' })).not.toContain('original')
  })

  it('offers as parent only folders that do not lie in the entry itself, and only of what it is filed as', () => {
    const folder = (id: string, of: string, parent?: string) => makeEntry(`folders/x/x/${id}.yaml`, `id: ${id}\ntype: folder\nof: ${of}\nname: ${id}\n${parent ? `parent: ${parent}\n` : ''}`, 'sha')
    const outer = folder('outer', 'object')
    const inner = folder('inner', 'object', 'outer')
    const other = folder('other', 'object')
    const strange = folder('strange', 'content')
    const single = makeEntry('objects/x/x/single.yaml', 'id: single\ntype: object\nkind: image\ntitle: Foto\n', 'sha')
    expect(excludedTargets(outer, 'parent', [outer, inner, other, strange, single]).sort()).toEqual(['inner', 'outer', 'strange'])
  })

  it('finds a folder that lies in itself, a parent that is no folder, and one that holds something else', () => {
    const [A, B, C, E, F] = ['01kb4z8m3q7xv2n5r6t9c0d1aa', '01kb4z8m3q7xv2n5r6t9c0d1ab', '01kb4z8m3q7xv2n5r6t9c0d1ac', '01kb4z8m3q7xv2n5r6t9c0d1ae', '01kb4z8m3q7xv2n5r6t9c0d1af']
    const a = mk('folder', `id: ${A}\ntype: folder\nof: object\nname: A\nparent: ${B}\n`)
    const b = mk('folder', `id: ${B}\ntype: folder\nof: object\nname: B\nparent: ${A}\n`)
    expect(issuesOf(a, [a, b]).map((i) => i.message)).toContain('an entry cannot lie in itself or in an entry that lies in it')
    const photo = mk('object', `id: ${E}\ntype: object\nkind: image\ntitle: F\nparent: ${C}\n`)
    const notFolder = mk('object', `id: ${C}\ntype: object\nkind: image\ntitle: G\n`)
    expect(issuesOf(photo, [photo, notFolder]).map((i) => i.message)).toContain(`"${C}" is not a folder`)
    const contents = mk('folder', `id: ${F}\ntype: folder\nof: content\nname: Inhalte\n`)
    const wrong = mk('object', `id: ${uid('w')}\ntype: object\nkind: image\ntitle: W\nparent: ${F}\n`)
    expect(issuesOf(wrong, [wrong, contents]).map((i) => i.message)).toContain(`"${F}" holds Inhalte, not Objekte`)
  })
})

describe('the order of files', () => {
  const page = (sha: string, num: number) => ({ sha256: sha, role: 'page', num })
  const shas = (files: { sha256?: unknown }[]) => files.map((f) => f.sha256)

  it('moves a page and numbers the pages anew', () => {
    const moved = movedFile([page('a', 1), page('b', 2), page('c', 3)], 'c', -1, true)
    expect(moved.map((f) => [f.sha256, f.num])).toEqual([['a', 1], ['c', 2], ['b', 3]])
  })

  it('leaves the list as it is at the ends and for unknown files', () => {
    const files = [page('a', 1), page('b', 2)]
    expect(movedFile(files, 'a', -1, true)).toBe(files)
    expect(movedFile(files, 'b', 1, true)).toBe(files)
    expect(movedFile(files, 'x', 1, true)).toBe(files)
  })

  it('does not number what is not numbered', () => {
    expect(movedFile([{ sha256: 'a' }, { sha256: 'b' }], 'a', 1, false).map((f) => f.num)).toEqual([undefined, undefined])
  })

  it('closes the gap of a removed page', () => {
    expect(shas(renumbered([page('a', 1), page('c', 3)]))).toEqual(['a', 'c'])
    expect(renumbered([page('a', 1), page('c', 3)]).map((f) => f.num)).toEqual([1, 2])
  })
})

describe('the folders of the objects', () => {
  const folder = (id: string, name: string, parent?: string) => makeEntry(`folders/${id.slice(-2, -1)}/${id.slice(-1)}/${id}.yaml`, `id: ${id}\ntype: folder\nof: object\nname: ${name}\n${parent ? `parent: ${parent}\n` : ''}`, 'sha')
  const object = (id: string, kind: string, title: string, parent?: string) =>
    makeEntry(`objects/${id.slice(-2, -1)}/${id.slice(-1)}/${id}.yaml`, `id: ${id}\ntype: object\nkind: ${kind}\ntitle: ${title}\n${parent ? `parent: ${parent}\n` : ''}`, 'sha')
  const A = '01kb4z8m3q7xv2n5r6t9c0d1aa'
  const B = '01kb4z8m3q7xv2n5r6t9c0d1bb'
  const C = '01kb4z8m3q7xv2n5r6t9c0d1cc'
  const D = '01kb4z8m3q7xv2n5r6t9c0d1dd'
  const E = '01kb4z8m3q7xv2n5r6t9c0d1ee'
  const titles = (list: ReturnType<typeof makeEntry>[] | undefined) => (list ?? []).map(titleOf)

  it('is a tree: what lies in no folder is a root, folders come before the other members', () => {
    const all = [folder(A, 'Fotos'), folder(B, 'Alben', A), object(C, 'image', 'Brücke', A), object(D, 'image', 'Deich', B), object(E, 'image', 'Lose')]
    const tree = folderIndex(all, 'object')
    expect(titles(tree.roots)).toEqual(['Fotos', 'Lose'])
    expect(titles(tree.members.get(A))).toEqual(['Alben', 'Brücke'])
    expect(titles(tree.members.get(B))).toEqual(['Deich'])
    expect(tree.up.get(D)).toBe(B)
    expect(tree.up.get(E)).toBeUndefined()
  })

  it('keeps the kinds apart: folders and entries of other kinds are not in the tree', () => {
    const tree = folderIndex([folder(A, 'Fotos'), object(C, 'image', 'Brücke', A), ...examples().filter((e) => typeOf(e) !== 'object' && !(isFolder(e) && e.data?.of === 'object'))], 'object')
    expect(titles([...tree.byId.values()]).sort()).toEqual(['Brücke', 'Fotos'])
    expect(isFolder(tree.byId.get(A)!)).toBe(true)
    expect(isFolder(tree.byId.get(C)!)).toBe(false)
  })

  it('puts what lies in something that is no folder, or in a folder that is not there, at the top', () => {
    const tree = folderIndex([folder(A, 'Fotos'), object(C, 'image', 'Bild', E), object(E, 'image', 'Kein Ordner', A), object(D, 'image', 'Verwaist', B)], 'object')
    expect(titles(tree.roots)).toEqual(['Fotos', 'Bild', 'Verwaist'])
  })

  it('is not led in circles by folders that lie in each other', () => {
    const tree = folderIndex([folder(A, 'A', B), folder(B, 'B', A), folder(C, 'C', C)], 'object')
    expect(titles(tree.roots)).toEqual(['C'])
    expect(titles(tree.members.get(A))).toEqual(['B'])
    expect(tree.up.get(C)).toBeUndefined()
  })

  it('is in a new object when it is made in a folder', () => {
    const photo = newEntry('object', 'Kirchturm', { kind: 'image', parent: A }, (b) => b.fill(0))
    expect(photo.data?.parent).toBe(A)
  })
})

describe('the address of a building', () => {
  const place = (id: string, extra: string) => makeEntry(`entities/places/${id}.yaml`, `id: ${id}\ntype: place\n${extra}`, 'sha')
  const world = [
    place('schnackenburg', 'name:\n  - value: Schnackenburg\nkind: locality\npostal_code: "29493"\n'),
    place('gummern', 'name:\n  - value: Gummern\nkind: locality\nparent: schnackenburg\n'),
    place('aulosen', 'name:\n  - value: Aulosen\nkind: locality\npostal_code: "39615"\n'),
    place('aulosen/haus', 'name:\n  - value: Aulosen 4\nkind: building\nparent: aulosen\n'),
  ]
  const building = (name: string, parent = 'gummern') => place('gummern/x', `name:\n  - value: ${name}\nkind: building\nparent: ${parent}\n`)

  it('is the name, the postal code of the nearest place above that has one, and its name', () => {
    expect(autoAddress(building('Gummern 3'), world)).toBe('Gummern 3, 29493 Schnackenburg')
    expect(autoAddress(building('Nr. 3'), world)).toBe('Gummern 3, 29493 Schnackenburg')
    expect(autoAddress(world[3], world)).toBe('Aulosen 4, 39615 Aulosen')
  })

  it('is nothing for a name that is not a place and a house number, for another kind, or without a postal code above', () => {
    expect(autoAddress(building('Gasthaus Gummern'), world)).toBeUndefined()
    expect(autoAddress(building('Gummern'), world)).toBeUndefined()
    expect(autoAddress(place('gummern/y', 'name:\n  - value: Gummern 3\nkind: other\nparent: gummern\n'), world)).toBeUndefined()
    expect(autoAddress(building('Gummern 3'), world.filter((e) => idOf(e) !== 'schnackenburg'))).toBeUndefined()
    expect(autoAddress(building('Gummern 3', 'nowhere'), world)).toBeUndefined()
  })

  it('does not run in circles when places lie in each other', () => {
    const loop = [place('a', 'name:\n  - value: A\nkind: locality\nparent: b\n'), place('b', 'name:\n  - value: B\nkind: locality\nparent: a\n')]
    expect(autoAddress(place('a/1', 'name:\n  - value: A 1\nkind: building\nparent: a\n'), loop)).toBeUndefined()
  })
})

describe('finding where a house belongs', () => {
  const place = (id: string, extra: string) => makeEntry(`entities/places/${id}.yaml`, `id: ${id}\ntype: place\n${extra}`, 'sha')
  const world = [
    place('schnackenburg', 'name:\n  - value: Schnackenburg\nkind: locality\npostal_code: "29493"\n'),
    place('schnackenburg/niedernstrasse', 'name:\n  - value: Niedernstraße\nkind: street\nparent: schnackenburg\n'),
    place('gummern', 'name:\n  - value: Gummern\nkind: locality\nparent: schnackenburg\n'),
    place('schnackenburg/dorfstrasse', 'name:\n  - value: Dorfstraße\nkind: street\nparent: schnackenburg\n'),
    place('kapern', 'name:\n  - value: Kapern\nkind: locality\n'),
    place('kapern/dorfstrasse', 'name:\n  - value: Dorfstraße\nkind: street\nparent: kapern\n'),
  ]

  it('compares street names however they are written', () => {
    for (const s of ['Niedernstraße', 'niedernstrasse', 'Niedernstr.', 'Niedernstr', 'NIEDERN-STRASSE']) expect(streetKey(s), s).toBe('niedernstrasse')
  })

  it('splits an address into street, number, postal code and town', () => {
    expect(parseAddress('Niedernstr. 3a, 29493 Schnackenburg')).toEqual({ street: 'Niedernstr.', number: '3a', postal: '29493', town: 'Schnackenburg' })
    expect(parseAddress('Gummern 10')).toEqual({ street: 'Gummern', number: '10' })
    expect(parseAddress('Alter Postweg 25, Schnackenburg')).toEqual({ street: 'Alter Postweg', number: '25', town: 'Schnackenburg' })
    expect(parseAddress('Gasthaus Holtorf')).toBeUndefined()
  })

  it('finds the one street or place of that name, and none when it is not clear', () => {
    expect(findHolder('Niedernstr.', undefined, world)).toBe(world[1])
    expect(findHolder('Gummern', undefined, world)).toBe(world[2])
    expect(findHolder('Dorfstraße', undefined, world)).toBeUndefined()
    expect(findHolder('Dorfstraße', 'Kapern', world)).toBe(world[5])
    expect(findHolder('Dorfstraße', 'Schnackenburg', world)).toBe(world[3])
    expect(findHolder('Nirgends', undefined, world)).toBeUndefined()
  })

  it('says where a house without a parent belongs, by its address or else its name', () => {
    const house = (extra: string) => place('schnackenburg/x', `kind: building\n${extra}`)
    expect(holderOf(house('name:\n  - value: Niedernstraße 3\n'), world)?.parent).toBe(world[1])
    expect(holderOf(house('name:\n  - value: Haus\naddress: Gummern 10, 29493 Schnackenburg\n'), world)).toMatchObject({ number: '10' })
    expect(holderOf(house('name:\n  - value: Niedernstraße 3\nparent: gummern\n'), world)).toBeUndefined()
    expect(holderOf(place('x', 'name:\n  - value: Niedernstraße 3\nkind: street\n'), world)).toBeUndefined()
  })

  it('names a building that is only a number after its street, and makes its address from that', () => {
    const house = place('schnackenburg/niedernstrasse/3', 'name:\n  - value: "3"\nkind: building\nparent: schnackenburg/niedernstrasse\n')
    expect(fullName(house, world)).toBe('Niedernstraße 3')
    expect(autoAddress(house, world)).toBe('Niedernstraße 3, 29493 Schnackenburg')
    expect(fullName(place('x', 'name:\n  - value: Feuerwehr\nkind: building\nparent: gummern\n'), world)).toBe('Feuerwehr')
  })
})

describe('entries a new one may be a second of', () => {
  const place = (id: string, name: string) => makeEntry(`entities/places/${id}.yaml`, `id: ${id}\ntype: place\nname:\n  - value: ${name}\nkind: other\n`, 'sha')
  const org = (id: string, name: string) => makeEntry(`entities/organizations/${id}.yaml`, `id: ${id}\ntype: organization\nname:\n  - value: ${name}\n`, 'sha')
  const all = [place('aussichtspunkt', 'Aussichtspunkt'), place('marktplatz', 'Marktplatz'), place('fischerhaus', 'Fischerhaus'), org('aussichtsturm', 'Aussichtsturm')]
  const names = (found: Entry[]) => found.map((e) => nameOf(e.data))

  it('finds the same name written differently, one inside the other, and the same stem', () => {
    expect(names(similarEntries(place('neu', 'Aussichtsturm'), all))).toEqual(['Aussichtspunkt'])
    expect(names(similarEntries(place('neu', 'Markt-Platz'), all))).toEqual(['Marktplatz'])
    expect(names(similarEntries(place('neu', 'Fischerhaus am Hafen'), all))).toEqual(['Fischerhaus'])
    expect(names(similarEntries(place('neu', 'Fischerhauss'), all))).toEqual(['Fischerhaus'])
  })

  it('looks only at entries of the same type, never at itself, and not at names that are too short or not alike', () => {
    expect(similarEntries(place('x', 'Hafen'), all)).toEqual([])
    expect(similarEntries(place('x', 'Ab'), all)).toEqual([])
    expect(similarEntries(all[1], all)).toEqual([])
  })
})

describe('other names', () => {
  const entry = makeEntry('entities/places/bruecke.yaml', 'id: b\ntype: place\nname:\n  - value: Alandbrücke\n  - value: Hermann-Ahrens-Brücke\n    period: 1950/1990\n')
  it('lists the names an entry goes by', () => {
    expect(namesOf(entry)).toEqual(['Alandbrücke', 'Hermann-Ahrens-Brücke'])
  })
  it('finds an entry by an old name', () => {
    expect(groups([entry], 'ahrens')[0]?.entries).toHaveLength(1)
  })
  it('takes a new name in the place of the one it is called by', () => {
    expect(readObject(withTitle(entry, 'Alandbrücke Mitte'))?.name).toEqual([{ value: 'Alandbrücke Mitte' }, { value: 'Hermann-Ahrens-Brücke', period: '1950/1990' }])
  })
  it('stand in the index line, so that an entry that is not read is found by them too', () => {
    const stub = makeStub({ path: entry.path, sha: 'x', id: 'b', type: 'place', title: 'Alandbrücke', names: ['Hermann-Ahrens-Brücke'], name_labels: ['Kurzname'] })
    expect([titleOf(stub), namesOf(stub)]).toEqual(['Alandbrücke', ['Alandbrücke', 'Hermann-Ahrens-Brücke']])
    const other = makeEntry('entities/places/x.yaml', 'id: x\ntype: place\nname:\n  - value: X\n  - value: Y\n    kind: other\n    label: Flurname\n')
    expect(usedTexts([stub, other], 'name_labels')).toEqual(['Flurname', 'Kurzname'])
  })
  it('drops rows and parts without a content', () => {
    expect(readObject(setValue(entry, 'name', 'names', [{ value: 'Alandbrücke', kind: 'other', label: ' ', sources: [] }, { value: ' ', kind: 'nickname' }]))?.name).toEqual([{ value: 'Alandbrücke' }])
  })
})

describe('the postal code from above', () => {
  const town = mk('place', `id: ${uid('ort')}\ntype: place\nname:\n  - value: Ort\nkind: locality\npostal_code: "29493"\n`)
  const district = mk('place', `id: ${uid('teil')}\ntype: place\nname:\n  - value: Teil\nkind: locality\nsubtype: district\nparent:\n  - value: ${uid('ort')}\n`)
  const sub = mk('place', `id: ${uid('unter')}\ntype: place\nname:\n  - value: Unter\nkind: locality\nsubtype: district\nparent:\n  - value: ${uid('teil')}\n`)
  it('is the one of the nearest place above that has one', () => {
    expect(inheritedPostalCode(district, [town, district, sub])).toEqual({ code: '29493', from: 'Ort' })
    expect(inheritedPostalCode(sub, [town, district, sub])).toEqual({ code: '29493', from: 'Ort' })
    expect(inheritedPostalCode(town, [town, district, sub])).toBeUndefined()
  })
})

describe('the kind of a place from its name', () => {
  it('is read from how the name ends, and only where that is clear', () => {
    expect(['Elbstraße', 'Am Markt', 'Marktplatz', 'Hermann-Ahrens-Brücke', 'Elbfähre', 'Elbe', 'Dorfbach', 'Elberadweg', 'Elbstraße 9'].map(kindFromName)).toEqual(['street', undefined, 'square', 'crossing', 'crossing', 'water', 'water', undefined, undefined])
  })
})

describe('sortedTags', () => {
  it('sorts alphabetically, without regard to case', () => {
    expect(sortedTags(['Schnackenburg', 'elbe', 'Natur', 'Äcker', 'Leben im Grünen'])).toEqual(['Äcker', 'elbe', 'Leben im Grünen', 'Natur', 'Schnackenburg'])
  })
})

describe('a new event below an event', () => {
  it('is a part of it (it lies in it); a part has no parts', () => {
    const fest = makeEntry('entities/e/p/01m9az1veqdq45az92kk4rd68p.yaml', 'id: 01m9az1veqdq45az92kk4rd68p\ntype: event\nname:\n  - value: Fest\nparent: 01m9az1veqdq45az92kk4rd68r\n')
    const part = makeEntry('entities/e/q/01m9az1veqdq45az92kk4rd68q.yaml', 'id: 01m9az1veqdq45az92kk4rd68q\ntype: event\nname:\n  - value: Tanz\nparent: 01m9az1veqdq45az92kk4rd68p\n')
    const find = (id: string) => [fest, part].find((e) => idOf(e) === id)
    expect(newContextBelow(fest, find)).toEqual({ type: 'event', parent: '01m9az1veqdq45az92kk4rd68p' })
    expect(newContextBelow(part, find)).toBeUndefined()
    const made = newEntry('event', 'Neu', { parent: '01m9az1veqdq45az92kk4rd68p' })
    expect(made.data).toMatchObject({ parent: '01m9az1veqdq45az92kk4rd68p' })
  })
})

describe('the tree of events with parts', () => {
  const ev = (id: string, extra = '') => makeEntry(`entities/e/${id}.yaml`, `id: ${id}\ntype: event\nname:\n  - value: ${id}\n${extra}`)
  const fest = ev('01m9az1veqdq45az92kk4rd68p', 'recurring: true\nrule:\n  rrule: FREQ=YEARLY;BYMONTH=7;BYDAY=3FR\n  start: "2020-01-01"\n  days: 3\n')
  const late = ev('01m9az1veqdq45az92kk4rd68q', 'parent: 01m9az1veqdq45az92kk4rd68p\ndates:\n  - start: "2027-07-17T10:00"\n')
  const early = ev('01m9az1veqdq45az92kk4rd68r', 'parent: 01m9az1veqdq45az92kk4rd68p\ndates:\n  - start: "2028-07-21T15:00"\n')
  const other = ev('01m9az1veqdq45az92kk4rd68s')

  it('puts a part under the event it is part of, in the order of the programme, and not at the top', () => {
    const tree = folderIndex([late, other, early, fest], 'event')
    expect(tree.roots.map(idOf)).toEqual([idOf(fest), idOf(other)].sort())
    expect(tree.members.get(idOf(fest))?.map(idOf)).toEqual([idOf(early), idOf(late)])
    expect(tree.up.get(idOf(late))).toBe(idOf(fest))
  })

  it('leaves a part at the top when its event is missing, and takes no part of a part', () => {
    expect(folderIndex([late], 'event').roots.map(idOf)).toEqual([idOf(late)])
    const grand = ev('01m9az1veqdq45az92kk4rd68t', `parent: ${idOf(late)}\n`)
    const tree = folderIndex([fest, late, grand], 'event')
    expect(tree.roots.map(idOf)).toContain(idOf(grand))
  })
})

describe('moveOf for parts of events', () => {
  const ev = (id: string, extra = '') => mk('event', `id: ${id}\ntype: event\nname:\n  - value: ${id}\n${extra}`)
  const fest = ev('fest', 'parent: f1\n')
  const part = ev('part', 'parent: fest\n')
  const other = ev('other', 'parent: f2\n')
  const folder = mk('folder', 'id: f1\ntype: folder\nof: event\nname: A\n')
  const all = [fest, part, other, folder]
  it('makes an event a part of another: it lies in it', () => {
    expect(moveOf(other, { event: fest }, all)).toEqual({ parent: 'fest' })
  })
  it('refuses parts of parts, events with parts, itself and the same event again', () => {
    expect(moveOf(other, { event: part }, all)).toBeUndefined()
    expect(moveOf(fest, { event: other }, all)).toBeUndefined()
    expect(moveOf(fest, { event: fest }, all)).toBeUndefined()
    expect(moveOf(part, { event: fest }, all)).toBeUndefined()
  })
  it('lets a part go to a folder or the top as an event of its own', () => {
    expect(moveOf(part, { folder }, all)).toEqual({ parent: 'f1' })
    expect(moveOf(part, { root: 'event' }, all)).toEqual({ parent: undefined })
  })
  it('moves an event that is no part as before', () => {
    expect(moveOf(other, { folder }, all)).toEqual({ parent: 'f1' })
  })
})

describe('folderIndex order', () => {
  it('sorts by the name, whatever comes before its first letter', () => {
    const org = (id: string, name: string) => mk('organization', `id: ${id}\ntype: organization\nname:\n  - value: ${JSON.stringify(name)}\n`)
    const list = [org('a', 'Posaunenchor'), org('b', ' Schützengilde'), org('c', 'Förderverein'), org('d', '„Stadt“')]
    expect(folderIndex(list, 'organization').roots.map(titleOf)).toEqual(['Förderverein', 'Posaunenchor', ' Schützengilde', '„Stadt“'])
  })
})

describe('migrated', () => {
  it('turns part_of into the parent of the event and drops its folder', () => {
    const text = 'id: a\ntype: event\nname:\n  - value: Tanz\nparent: folder1\npart_of: fest1\ndates:\n  - start: "2027-07-16T16:00"\n'
    expect(migrated(text)).toBe('id: a\ntype: event\nname:\n  - value: Tanz\nparent: fest1\ndates:\n  - start: "2027-07-16T16:00"\n')
    expect(migrated('id: a\ntype: event\nname:\n  - value: Fest\nparent: folder1\n')).toBeUndefined()
    expect(migrated('id: a\ntype: place\nname:\n  - value: Ort\npart_of: x\n')).toBeUndefined()
  })
})

describe('the folder of news', () => {
  const folder = (id: string, subtype?: string) => makeEntry(`folders/${id}.yaml`, `id: ${id}\ntype: folder${subtype ? `:${subtype}` : ''}\nof: content\nname: ${id}\n`)
  const content = (id: string, kind?: string) => makeEntry(`contents/${id}.yaml`, `id: ${id}\ntype: content${kind ? `:${kind}` : ''}\ntitle: ${id}\n`)
  const news = folder('n', 'news')
  const plain = folder('p')

  it('only takes news, and news go nowhere else', () => {
    const all = [news, plain, content('a', 'news'), content('b'), content('c', 'article')]
    expect(moveOf(all[2]!, { folder: news }, all)).toEqual({ parent: 'n' })
    expect(moveOf(all[3]!, { folder: news }, all)).toBeUndefined()
    expect(moveOf(all[4]!, { folder: news }, all)).toBeUndefined()
    expect(moveOf(all[2]!, { folder: plain }, all)).toBeUndefined()
    expect(moveOf(all[2]!, { root: 'content' }, all)).toBeUndefined()
    expect(moveOf(all[3]!, { folder: plain }, all)).toEqual({ parent: 'p' })
    // A folder does not go into it either.
    expect(moveOf(folder('q'), { folder: news }, [...all, folder('q')])).toBeUndefined()
  })

  it('makes news with the plus in it', () => {
    expect(newContextIn('content', news)).toEqual({ type: 'content', parent: 'n', kind: 'news' })
    expect(newContextIn('content', plain)).toEqual({ type: 'content', parent: 'p' })
    expect(newContextIn('content', news, true)).toEqual({ type: 'folder', of: 'content', parent: 'n' })
  })
})

describe('the links of an album', () => {
  it('has the version 1 until a link was renewed, then the one of the last entry', () => {
    expect(activeLinkVersion([])).toBe('1')
    expect(activeLinkVersion([{ version: '1' }, { version: 'k3x9' }])).toBe('k3x9')
  })

  it('adds the first renewal after the link that was there before anything was recorded', () => {
    expect(renewedLinks([], 'k3x9', '2026-12-15', 'sven')).toEqual([{ version: '1', ended: '2026-12-15' }, { version: 'k3x9', from: '2026-12-15', by: 'sven' }])
  })

  it('ends the last link and adds the new one, and leaves the earlier ones as they are', () => {
    const before = [{ version: '1', ended: '2026-12-10' }, { version: 'a1', from: '2026-12-10', by: 'anna' }]
    expect(renewedLinks(before, 'b2', '2026-12-15')).toEqual([{ version: '1', ended: '2026-12-10' }, { version: 'a1', from: '2026-12-10', by: 'anna', ended: '2026-12-15' }, { version: 'b2', from: '2026-12-15' }])
    expect(before).toHaveLength(2)
  })
})

describe('an upload link', () => {
  const folder = (head: string) => makeEntry(`folders/x/y/${ID.erika}.yaml`, `id: ${ID.erika}\n${head}\nname: Test\n`).data
  it('is only for albums of pictures', () => {
    expect(isPhotoAlbum(folder('type: folder:album\nof: object'))).toBe(true)
    for (const head of ['type: folder\nof: object', 'type: folder:collection\nof: object', 'type: folder\nof: organization', 'type: folder:album\nof: organization']) expect(isPhotoAlbum(folder(head)), head).toBe(false)
    expect(isPhotoAlbum(undefined)).toBe(false)
  })

  it('is not for the album of a person’s own stream (in Alben › Personen)', () => {
    expect(isPhotoAlbum(folder('type: folder:album\nof: object\nparent: 0000000000000000000000pers'))).toBe(false)
  })
})

it('says in German that a date is none, whichever check found it', () => {
  const person = (born: string) => validateEntry({ id: '01kb4z8m3q7xv2n5r6t9c0ep3k', type: 'person', name: [{ value: 'X' }], born: [{ value: born }] }).map((i) => issueText(i.message))
  expect(person('irgendwann')).toEqual(['Kein gültiges Datum'])
  expect(issueText('not a date')).toBe('Kein gültiges Datum')
})
