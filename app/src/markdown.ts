import DOMPurify from 'dompurify'
import { marked } from 'marked'

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A Markdown text as safe HTML for the detail view: what the text brings along (scripts, event handlers, odd URLs) is removed, links open in a new tab. */
export function renderMarkdown(text: string, resolve: (id: string) => string | undefined = () => undefined): string {
  // A picture of the archive is `![text](object:<id>)`: its address is where the file lies; one that cannot be found is left as its text.
  text = text.replace(/!\[([^\]]*)\]\(object:([0-9a-z]{26})\)/g, (_all, alt: string, id: string) => {
    const url = resolve(id)
    return url ? `![${alt}](${url})` : alt
  })
  // Without a browser there is nothing to clean with: the text is shown as it is.
  if (typeof window === 'undefined') return `<p>${escape(text)}</p>`
  const html = marked.parse(text, { gfm: true, async: false }) as string
  const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, ADD_ATTR: ['target'] })
  const box = document.createElement('div')
  box.innerHTML = clean
  for (const a of box.querySelectorAll('a')) {
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noopener noreferrer')
  }
  // Images of the old site: without a referrer its protection against hotlinking lets them through.
  for (const img of box.querySelectorAll('img')) img.setAttribute('referrerpolicy', 'no-referrer')
  return box.innerHTML
}
