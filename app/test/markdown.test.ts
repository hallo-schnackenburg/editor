// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/markdown.js'

describe('renderMarkdown', () => {
  it('renders headings, paragraphs and images', () => {
    const html = renderMarkdown('## Kirchen\n\nEin Text.\n\n![Bild](https://schnackenburg.de/a.png)')
    expect(html).toContain('<h2>Kirchen</h2>')
    expect(html).toContain('<p>Ein Text.</p>')
    expect(html).toContain('<img src="https://schnackenburg.de/a.png" alt="Bild" referrerpolicy="no-referrer">')
  })
  it('removes scripts and event handlers', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n[x](javascript:alert(1))')
    expect(html).not.toMatch(/<script|onerror|javascript:/)
  })
  it('opens links in a new tab', () => {
    expect(renderMarkdown('[a](https://example.org)')).toContain('target="_blank" rel="noopener noreferrer"')
  })
  it('resolves a picture of the archive to the address of its file', () => {
    const id = '01jz0000000000000000000003'
    expect(renderMarkdown(`![Turm](object:${id})`, (x) => (x === id ? 'https://files.example/a.png' : undefined))).toContain('src="https://files.example/a.png"')
    expect(renderMarkdown(`![Turm](object:${id})`)).toBe('<p>Turm</p>\n')
  })
})
