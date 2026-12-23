import { describe, expect, it } from 'vitest'
import { adviseObject, checkFiles, checkObject, checkRefs } from '../src/consistency.js'
import { checkParents } from '../src/groups.js'
import { examples, example, EX, uid } from './fixtures.js'

const all = new Map(examples().map((e) => [e.data.id as string, e.data as { type: string }]))
const lookup = (id: string) => all.get(id)

describe('the files of an object', () => {
  it('are in order for the example', () => expect(checkFiles(example('01kb4z8m3q7xv2n5r6t9c0d1ae'))).toEqual([]))

  it('must have a path that belongs to the hash, and the same for variants', () => {
    const object = structuredClone(example('01kb4z8m3q7xv2n5r6t9c0d1ae'))
    object.files[0].path = `files/00/00/${'0'.repeat(64)}/original.jpg`
    object.files[0].variants[0].path = object.files[0].variants[0].path.replace(/\.[0-9a-f]{12}\./, '.000000000000.')
    expect(checkFiles(object).map((i) => i.path)).toEqual(['/files/0/path', '/files/0/variants/0/path'])
  })

  it('may lie in the folder of the owner of the object, and in no other one', () => {
    const owner = '01m9' + 'a'.repeat(22)
    const object = structuredClone(example('01kb4z8m3q7xv2n5r6t9c0d1ae'))
    const shared = object.files[0].path.replace(/\/original\..*$/, '')
    const own = shared.replace(/^files\/..\/..\//, `files/${owner}/`)
    const move = (to: string) => {
      object.files[0].path = object.files[0].path.replace(/^files\/[^/]+(\/[^/]+)?\/(?=[0-9a-f]{64}\/)/, `${to}/`)
      object.files[0].variants[0].path = object.files[0].variants[0].path.replace(/^files\/[^/]+(\/[^/]+)?\/(?=[0-9a-f]{64}\/)/, `${to}/`)
    }
    object.owner = owner
    move(`files/${owner}`)
    expect(object.files[0].path.startsWith(`${own}/`)).toBe(true)
    expect(checkFiles(object)).toEqual([])
    move(`files/${'01m9' + 'b'.repeat(22)}`)
    expect(checkFiles(object).map((i) => i.path)).toEqual(['/files/0/path', '/files/0/variants/0/path'])
    // the original in the owner's folder, the variant in the shared one: not together
    move(`files/${owner}`)
    object.files[0].variants[0].path = object.files[0].variants[0].path.replace(`files/${owner}/`, shared.replace(/[0-9a-f]{64}$/, ''))
    expect(checkFiles(object).map((i) => i.path)).toEqual(['/files/0/variants/0/path'])
    delete object.owner
    move(`files/${owner}`)
    expect(checkFiles(object).length).toBeGreaterThan(0)
    // an owner that is no account id is no folder: the check says so and does not fail
    object.owner = 'Anna'
    expect(checkFiles(object).map((i) => i.path)).toEqual(['/files/0/path', '/files/0/variants/0/path'])
  })

  it('must have unique numbers', () => {
    const object = structuredClone(example('01kb4z8m3q7xv2n5r6t9c0d1ae'))
    object.files = [{ ...object.files[0], num: 1 }, { ...object.files[0], num: 1 }]
    expect(checkFiles(object)[0].message).toMatch(/unique/)
  })
})

describe('references', () => {
  it('lead to entries that exist', () => {
    for (const e of examples()) expect(checkRefs(e.data, lookup), e.path).toEqual([])
    const content = { ...example('osterfeuer-tradition'), about: [{ value: EX['osterfeuer'] }, { value: 'gibts-nicht' }] }
    expect(checkRefs(content, lookup)).toEqual([{ path: '/about/1/value', message: '"gibts-nicht" does not exist' }])
  })

  it('may lead from a content to another content', () => {
    const content = { ...example('osterfeuer-tradition'), about: [{ value: EX['osterfeuer'] }, { value: EX['osterfeuer-tradition'] }] }
    expect(checkRefs(content, lookup)).toEqual([])
  })

  it('lead to entries of an allowed type', () => {
    const content = { ...example('osterfeuer-tradition'), author: [{ value: EX['elbdeich-festplatz'] }], about: [{ value: '01kb4z8m3q7xv2n5r6t9c0d1ae' }] }
    const messages = checkRefs(content, lookup).map((i) => `${i.path}: ${i.message}`)
    expect(messages).toEqual([
      `/author/0/value: "${EX['elbdeich-festplatz']}" is a place; allowed here: person, organization`,
      '/about/0/value: "01kb4z8m3q7xv2n5r6t9c0d1ae" is a object; allowed here: person, organization, place, event, thing, content',
    ])
  })
})

describe('the kind of an object', () => {
  const photo = () => structuredClone(example('01kb4z8m3q7xv2n5r6t9c0d1ae'))

  it('is in order for the example', () => expect(checkObject(photo())).toEqual([]))

  it('decides the subtype', () => {
    expect(checkObject({ ...photo(), subtype: 'letter' })).toEqual([{ path: '/subtype', message: 'not a subtype of Bild' }])
  })

  it('decides which fields apply', () => {
    expect(checkObject({ ...photo(), language: 'de' })).toEqual([{ path: '/language', message: 'does not apply to Bild' }])
    expect(checkObject({ type: 'object', kind: 'document', parent: 'g', language: 'de', alt: 'x', depicted: [], recognizable: { faces: false, buildings: false } }).map((i) => i.path)).toEqual(['/recognizable', '/depicted'])
  })

  it('decides the roles, the numbers and the count of the files', () => {
    const file = photo().files[0]
    expect(checkObject({ ...photo(), files: [{ ...file, role: 'page' }] })[0].path).toBe('/files/0/role')
    expect(checkObject({ ...photo(), files: [file, file] })).toEqual([{ path: '/files', message: 'Bild has at most 1 file' }])
    const page = { type: 'object', kind: 'document', parent: 'g', files: [{ ...file, role: 'page' }] }
    expect(checkObject(page)).toEqual([])
    expect(adviseObject(page)).toEqual([{ path: '/files/0/num', message: 'the pages are numbered (num)', warning: true }])
  })

  it('needs no folder: an object without one lies at the top level', () => {
    const { parent: _, ...loose } = photo()
    expect(checkObject(loose)).toEqual([])
    expect(adviseObject(loose)).toEqual([])
  })

  it('wants the place when the content is kept elsewhere, and only then', () => {
    const where = { type: 'object', kind: 'image', parent: 'g', storage: 'external' }
    expect(checkObject(where)).toEqual([])
    expect(adviseObject(where)).toEqual([{ path: '/external', message: 'storage is external: say where (external)', warning: true }])
    expect(checkObject({ type: 'object', kind: 'image', parent: 'g', external: [{ site: 'Arcinsys' }] })[0].path).toBe('/external')
    const file = photo().files[0]
    expect(checkObject({ type: 'object', kind: 'image', parent: 'g', storage: 'external', external: [{ site: 'Arcinsys' }], files: [{ ...file, role: 'thumbnail' }] })).toEqual([])
    expect(checkObject({ type: 'object', kind: 'image', parent: 'g', storage: 'external', external: [{ site: 'Arcinsys' }], files: [file] })[0].path).toBe('/files/0/role')
  })
})

describe('the references inside an object', () => {
  it('are checked in values and in original too', () => {
    const photo = { ...example('01kb4z8m3q7xv2n5r6t9c0d1ae'), made_by: [{ value: EX['erika-mustermann'] }, { value: 'gibts-nicht' }], made_in: [{ value: EX['erika-mustermann'] }], original: { holder: EX['osterfeuer'] } }
    expect(checkRefs(photo, lookup).map((i) => `${i.path}: ${i.message}`)).toEqual([
      '/made_by/1/value: "gibts-nicht" does not exist',
      `/made_in/0/value: "${EX['erika-mustermann']}" is a person; allowed here: place`,
      `/original/holder: "${EX.osterfeuer}" is a event; allowed here: person, organization`,
    ])
  })
})

describe('folders', () => {
  const entries: Record<string, { type: string; data: Record<string, unknown> }> = {
    album: { type: 'folder', data: { id: 'album', type: 'folder', of: 'object', parent: 'sammlung' } },
    sammlung: { type: 'folder', data: { id: 'sammlung', type: 'folder', of: 'object' } },
    texte: { type: 'folder', data: { id: 'texte', type: 'folder', of: 'content' } },
    foto: { type: 'object', data: { id: 'foto', type: 'object', kind: 'image' } },
  }
  const find = (id: string) => entries[id]

  it('hold what they say they hold', () => {
    expect(checkParents({ id: 'x', type: 'object', parent: 'album' }, find)).toEqual([])
    expect(checkParents({ id: 'x', type: 'content', parent: 'texte' }, find)).toEqual([])
    expect(checkParents({ id: 'x', type: 'content', parent: 'album' }, find)).toEqual([{ path: '/parent', message: '"album" holds Objekte, not Inhalte' }])
    expect(checkParents({ id: 'x', type: 'person', parent: 'texte' }, find)[0].message).toMatch(/holds Inhalte, not Personen/)
    expect(checkParents({ id: 'x', type: 'object', parent: 'foto' }, find)).toEqual([{ path: '/parent', message: '"foto" is not a folder' }])
  })

  it('let an event lie in an event, once', () => {
    const events: Record<string, { type: string; data: Record<string, unknown> }> = {
      fest: { type: 'event', data: { id: 'fest', type: 'event', parent: 'termine' } },
      teil: { type: 'event', data: { id: 'teil', type: 'event', parent: 'fest' } },
      termine: { type: 'folder', data: { id: 'termine', type: 'folder', of: 'event' } },
    }
    const look = (id: string) => events[id]
    expect(checkParents({ id: 'x', type: 'event', parent: 'fest' }, look)).toEqual([])
    expect(checkParents({ id: 'x', type: 'event', parent: 'termine' }, look)).toEqual([])
    expect(checkParents({ id: 'x', type: 'event', parent: 'teil' }, look)).toEqual([{ path: '/parent', message: 'a part of an event has no parts of its own' }])
  })

  it('warn about a date of a part outside of the event', () => {
    const rule = { rrule: 'FREQ=YEARLY;BYMONTH=7;BYDAY=3FR', start: '2026-07-17', days: 3 }
    const events: Record<string, { type: string; data: Record<string, unknown> }> = {
      fest: { type: 'event', data: { id: 'fest', type: 'event', recurring: true, rule } },
      lose: { type: 'event', data: { id: 'lose', type: 'event', recurring: true, schedule: 'im Sommer' } },
    }
    const paths = (parent: string, ...starts: string[]) => checkParents({ id: 'x', type: 'event', parent, dates: starts.map((start) => ({ start })) }, (id) => events[id]).map((i) => [i.path, i.warning])
    expect(paths('fest', '2026-07-18T20:00', '2027-07-19T20:00', '2027-07-18')).toEqual([['/dates/1/start', true]])
    expect(paths('fest', '2019-07-20T20:00')).toEqual([])
    expect(checkParents({ id: 'x', type: 'event', parent: 'fest', dates: [{ start: '2027-08-01', cancelled: true }] }, (id) => events[id])).toEqual([])
    // An inexact date says nothing about the day; an event that has only such dates has no days to be outside of.
    expect(paths('fest', '2027', '2027-08', '2027-08-01?')).toEqual([])
    events.alt = { type: 'event', data: { id: 'alt', type: 'event', dates: [{ start: '1950~' }] } }
    expect(paths('alt', '1950-05-01')).toEqual([])
    expect(paths('lose', '2026-01-01')).toEqual([])
  })

  it('lie in a folder of the same kind', () => {
    expect(checkParents({ id: 'x', type: 'folder', of: 'object', parent: 'sammlung' }, find)).toEqual([])
    expect(checkParents({ id: 'x', type: 'folder', of: 'object', parent: 'texte' }, find)[0].message).toMatch(/holds Inhalte, not Objekte/)
  })

  it('are no places: a place is checked against places, here only that nothing lies in itself', () => {
    expect(checkParents({ id: 'p', type: 'place', parent: 'p' }, find)[0].message).toMatch(/in itself/)
    expect(checkParents({ id: 'p', type: 'place', parent: 'texte' }, find)).toEqual([])
  })

  it('do not lie in themselves, not through others either', () => {
    expect(checkParents({ id: 'sammlung', type: 'folder', of: 'object', parent: 'album' }, find)[0].message).toMatch(/in itself/)
    expect(checkParents({ id: 'album', type: 'folder', of: 'object', parent: 'album' }, find)[0].message).toMatch(/in itself/)
    expect(checkParents({ id: 'sammlung', type: 'folder', of: 'object' }, find)).toEqual([])
  })
})
