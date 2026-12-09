export type Segment = { text: string; href?: string }

const URL = /https?:\/\/[^\s<>"]+/g
const TRAILING = /[.,;:!?)\]]+$/

/** Splits a comment into plain text and links. HTML comments (markers of the CI) are dropped. */
export function linkify(body: string): Segment[] {
  const text = body.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\n/, '').trim()
  const out: Segment[] = []
  let at = 0
  for (const match of text.matchAll(URL)) {
    let url = match[0]
    const tail = url.match(TRAILING)?.[0] ?? ''
    // a closing bracket belongs to the url when it has its opening partner
    const keep = tail.startsWith(')') && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0) ? 1 : 0
    const cut = tail.length - keep
    if (cut > 0) url = url.slice(0, url.length - cut)
    const start = match.index!
    if (start > at) out.push({ text: text.slice(at, start) })
    out.push({ text: url, href: url })
    at = start + url.length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}
