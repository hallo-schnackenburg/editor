import { describe, expect, it } from 'vitest'
import { linkify } from '../src/linkify.js'

describe('linkify', () => {
  it('turns urls into links and keeps the text around them', () => {
    expect(linkify('Vorschau: https://a.example/x (13 Termine)')).toEqual([
      { text: 'Vorschau: ' },
      { text: 'https://a.example/x', href: 'https://a.example/x' },
      { text: ' (13 Termine)' },
    ])
  })
  it('leaves trailing punctuation out of the url', () => {
    expect(linkify('siehe https://a.example/x.')).toEqual([{ text: 'siehe ' }, { text: 'https://a.example/x', href: 'https://a.example/x' }, { text: '.' }])
  })
  it('keeps a bracket that has its partner', () => {
    expect(linkify('https://a.example/a_(b)')[0].href).toBe('https://a.example/a_(b)')
  })
  it('drops html comments and does not link anything else', () => {
    expect(linkify('<!-- calendar-preview -->\nfoo <b>x</b> javascript:alert(1)')).toEqual([{ text: 'foo <b>x</b> javascript:alert(1)' }])
  })
})
