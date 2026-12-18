import { describe, expect, it } from 'vitest'
import { readObject, settleHandle } from '../src/index.js'

const person = (fields: string) => `id: "01m9xqdttng9a1jjwyc2tqchqk"\ntype: "person"\n${fields}`

describe('settleHandle', () => {
  it('keeps the handle that the stored version has, whatever is sent', () => {
    const before = person('name: Sven Fuchs\nhandle: sven-fuchs\nprofile: true\n')
    expect(readObject(settleHandle(person('name: Sven Fuchs\nprofile: true\n'), { before }))?.handle).toBe('sven-fuchs')
    expect(readObject(settleHandle(person('name: Sven Fuchs\nhandle: other\nprofile: true\n'), { before }))?.handle).toBe('sven-fuchs')
  })
  it('does not change the handle when the name changes', () => {
    const before = person('name: Sven Fuchs\nhandle: sven-fuchs\nprofile: true\n')
    const after = person('name: Sven Meier\nhandle: sven-fuchs\nprofile: true\n')
    expect(settleHandle(after, { before })).toBe(after)
  })
  it('makes no handle of its own, for a person with a public profile and a name or any other', () => {
    expect(readObject(settleHandle(person('name: Sven Fuchs\nprofile: true\n'), {}))?.handle).toBeUndefined()
    expect(readObject(settleHandle(person('name: Sven Fuchs\nprofile: true\n'), { before: person('name: Sven Fuchs\n') }))?.handle).toBeUndefined()
  })
  it('leaves other types and a text that is none alone', () => {
    const place = 'id: "01m9xqdttng9a1jjwyc2tqchqk"\ntype: "place"\nname: Marktplatz\nhandle: x\n'
    expect(settleHandle(place, { before: place.replace('handle: x', 'handle: y') })).toBe(place)
    expect(settleHandle(': : :', {})).toBe(': : :')
  })
})
