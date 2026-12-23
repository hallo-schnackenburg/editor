import { describe, expect, it } from 'vitest'
import { duplicateGroups } from '../src/unique.js'

// Worked out for every keystroke of the editor: it must stay cheap with thousands of entries.
describe('finding the same thing twice in a big repository', () => {
  const many = Array.from({ length: 6000 }, (_, i) => ({
    path: `places/${i}.yaml`,
    data: { id: `id${i}`, type: 'place', name: [{ value: `Ort ${String(i).padStart(5, '0')}` }], address: i % 3 === 0 ? `Dorfstraße ${i % 500}` : undefined, ...(i % 7 === 0 ? { parent: `id${i - 1}` } : {}) },
  }))

  it('finds the groups in a few milliseconds', () => {
    const started = performance.now()
    const groups = duplicateGroups([...many, { path: 'places/dup.yaml', data: { id: 'dup', type: 'place', name: [{ value: 'Ort 00001' }], address: undefined } }])
    expect(performance.now() - started).toBeLessThan(300)
    expect(groups.map((g) => g.members.length)).toEqual([2])
  })

  it('compares names only between places at one address', () => {
    const same = [
      { path: 'a.yaml', data: { id: 'a', type: 'place', name: [{ value: 'Dorfgemeinschaftshaus' }], address: 'Dorfstraße 1' } },
      { path: 'b.yaml', data: { id: 'b', type: 'place', name: [{ value: 'Dorfgemeinschaftshaus Kapern' }], address: 'Dorfstr. 1', parent: 'x' } },
    ]
    expect(duplicateGroups(same)).toHaveLength(1)
  })
})
