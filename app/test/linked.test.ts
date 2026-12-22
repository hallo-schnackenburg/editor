import { describe, expect, it } from 'vitest'
import { render } from 'svelte/server'
import Linked from '../src/Linked.svelte'

const html = (text: string) => render(Linked, { props: { text } }).body.replace(/<!--.*?-->/g, '').replace(/ class="[^"]*"/g, '')

describe('a text with an address', () => {
  it('has the address as a link in a new tab, the rest as it is', () => {
    expect(html('Lexikon, https://a.example/x/. S. 3')).toBe('Lexikon, <a href="https://a.example/x/" target="_blank" rel="noopener noreferrer">https://a.example/x/</a>. S. 3')
  })
  it('is only text without one, also with markup in it', () => {
    expect(html('Kirchenbuch <b>1727</b>')).toBe('Kirchenbuch &lt;b>1727&lt;/b>')
  })
})
