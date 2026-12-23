// A transcript as it is worked on: the plain text, and beside it which words are not certain and which lines name an area. The stored text
// has marks for that (see core/src/transcript.ts); nobody has to type or delete them.

export interface Mark {
  from: number
  to: number
  /** `doubt`: a word that is not certain; `area`: a line that names what follows. */
  kind: 'doubt' | 'area'
  /** What the other reading has instead of the word. */
  other?: string
}
export interface Marked {
  text: string
  marks: Mark[]
}
/** A place that is looked at: a word that is not certain, or `[...]`. */
export interface Stop {
  from: number
  to: number
  gap: boolean
  other?: string
}
export interface Piece {
  text: string
  kind?: 'doubt' | 'area' | 'gap'
  /** Where it starts in the text. */
  at: number
}

const DOUBT = /[ \t]*\[\?([^\]\n]*)\]/g
const EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu

/** The word without the punctuation around it ("Lauban," is about "Lauban"). */
function core(token: string): [number, number] {
  const from = token.match(/^[^\p{L}\p{N}]+/u)?.[0].length ?? 0
  if (from >= token.length) return [0, token.length]
  return [from, token.length - (token.match(/[^\p{L}\p{N}]+$/u)?.[0].length ?? 0)]
}

export function parseMarked(raw: string): Marked {
  const marks: Mark[] = []
  let text = ''
  raw.split('\n').forEach((line, n) => {
    if (n > 0) text += '\n'
    const heading = line.match(/^##+[ \t]*(.*)$/)
    if (heading) {
      const name = heading[1].trimEnd()
      if (name) marks.push({ from: text.length, to: text.length + name.length, kind: 'area' })
      text += name
      return
    }
    const start = text.length
    let last = 0
    for (const found of line.matchAll(DOUBT)) {
      text += line.slice(last, found.index)
      last = found.index + found[0].length
      const token = text.slice(start).match(/\S+$/)?.[0]
      if (!token || token === '[...]') continue
      const at = text.length - token.length
      const [a, b] = core(token)
      if (marks.some((mark) => mark.kind === 'doubt' && mark.from === at + a)) continue
      const other = found[1].trim()
      marks.push({ from: at + a, to: at + b, kind: 'doubt', ...(other ? { other } : {}) })
    }
    text += line.slice(last)
  })
  return { text, marks }
}

/** The text with its marks, as it is stored. */
export function writeMarked({ text, marks }: Marked): string {
  const put: { at: number; mark: string }[] = marks.map((mark) => {
    if (mark.kind === 'area') return { at: mark.from, mark: '## ' }
    // Behind the punctuation that belongs to the word.
    const end = mark.to + text.slice(mark.to).match(/^\S*/)![0].length
    return { at: end, mark: ` [?${mark.other ?? ''}]` }
  })
  let [out, last] = ['', 0]
  for (const { at, mark } of put.sort((a, b) => a.at - b.at)) {
    out += text.slice(last, at) + mark
    last = at
  }
  return out + text.slice(last)
}

/** The marks after the text was changed by hand: a word that was changed is certain, the name of an area may be changed. */
export function edited(before: Marked, text: string): Marked {
  const was = before.text
  if (text === was) return before
  let from = 0
  while (from < was.length && from < text.length && was[from] === text[from]) from++
  let tail = 0
  while (tail < was.length - from && tail < text.length - from && was[was.length - 1 - tail] === text[text.length - 1 - tail]) tail++
  const to = was.length - tail
  const added = text.slice(from, text.length - tail)
  const shift = added.length - (to - from)
  const letter = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char)
  const marks: Mark[] = []
  for (const mark of before.marks) {
    if (mark.kind === 'area') {
      // The line it stands on: from its start to its end, whatever is in it now.
      if (from <= mark.from && to > mark.to) continue
      const start = mark.from >= to && !(from === to && from === mark.from && !added.endsWith('\n')) ? mark.from + shift : Math.min(mark.from, from)
      if (start > 0 && text[start - 1] !== '\n') continue
      const end = text.indexOf('\n', start)
      const line = text.slice(start, end < 0 ? undefined : end)
      if (line.trim() && !marks.some((other) => other.kind === 'area' && other.from === start)) marks.push({ ...mark, from: start, to: start + line.trimEnd().length })
    } else if (to < mark.from || (to === mark.from && !letter(added.at(-1)))) {
      // Something before the word: it stays, unless it now grows together with what stands before it.
      if (to === mark.from && added === '' && letter(text[from - 1])) continue
      marks.push({ ...mark, from: mark.from + shift, to: mark.to + shift })
    } else if (from > mark.to || (from === mark.to && !letter(added[0]))) {
      if (from === mark.to && added === '' && letter(text[from])) continue
      marks.push(mark)
    }
  }
  return { text, marks }
}

/** The text with the places from `from` to `to` replaced, whatever was marked there. */
export function replaced(before: Marked, from: number, to: number, word: string): Marked {
  const shift = word.length - (to - from)
  return {
    text: before.text.slice(0, from) + word + before.text.slice(to),
    marks: before.marks.flatMap((mark) => (mark.to <= from ? [mark] : mark.from >= to ? [{ ...mark, from: mark.from + shift, to: mark.to + shift }] : mark.kind === 'area' ? [{ ...mark, to: mark.to + shift }] : [])),
  }
}

/** The words from `from` to `to` are right. */
export const confirmed = (before: Marked, from: number, to: number): Marked => ({ text: before.text, marks: before.marks.filter((mark) => mark.kind !== 'doubt' || mark.to <= from || mark.from >= to) })

export function stopsOf({ text, marks }: Marked): Stop[] {
  const gaps = [...text.matchAll(/\[\.\.\.\]/g)].map((found) => ({ from: found.index, to: found.index + 5, gap: true }))
  const doubts = marks.filter((mark) => mark.kind === 'doubt').map(({ from, to, other }) => ({ from, to, gap: false, ...(other ? { other } : {}) }))
  return [...gaps, ...doubts].sort((a, b) => a.from - b.from)
}

/** The text in pieces, each with what it is, to show it. */
export function piecesOf(marked: Marked): Piece[] {
  const { text, marks } = marked
  const pieces: Piece[] = []
  let at = 0
  const upTo = (end: number, kind?: Piece['kind']) => {
    if (end > at) pieces.push({ text: text.slice(at, end), at, ...(kind ? { kind } : {}) })
    at = Math.max(at, end)
  }
  const spans = [...stopsOf(marked).map(({ from, to, gap }) => ({ from, to, kind: gap ? ('gap' as const) : ('doubt' as const) })), ...marks.filter((mark) => mark.kind === 'area')]
  for (const { from, to, kind } of spans.sort((a, b) => a.from - b.from)) {
    upTo(from)
    upTo(to, kind)
  }
  upTo(text.length)
  return pieces
}

/** What another reading has instead of a word, as it is kept in the mark: without punctuation around it. */
export const otherOf = (text: string): string => text.replace(EDGE, '').replace(/[[\]\n]/g, ' ').trim()
