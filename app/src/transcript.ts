// Two readings of the same scan are put together to one transcription. A model does not know when it is wrong, but two readings are seldom
// wrong in the same way: where they differ the word gets a `[?]`. What was written sideways is taken from the reading of the turned
// picture, everything else from the first one.

export interface Reading {
  text: string
  /** How far the picture has to be turned clockwise to read the areas in `sideways`. */
  turn: 0 | 90 | 180 | 270
  sideways: string[]
}

interface Word {
  /** The white space before it (a line break tells where a line ends). */
  space: string
  text: string
  /** What is compared: without case and punctuation. Empty for a mere dash. */
  key: string
  doubt: boolean
  /** `[...]`: something stands there that could not be read. */
  gap: boolean
}
interface Area {
  name: string
  words: Word[]
}

const keyOf = (text: string): string => text.normalize('NFC').toLowerCase().replaceAll('ſ', 's').replace(/[^\p{L}\p{N}]/gu, '')

function wordsOf(text: string): Word[] {
  const words: Word[] = []
  let marked = false
  // The marks may stand right at the word ("Lauban[?],"): they are taken off it first.
  for (const [, space, word] of text.replace(/\[…\]/g, '[...]').replace(/(\[(?:\?|\.\.\.)\])/g, ' $1 ').matchAll(/(\s*)(\S+)/g)) {
    const last = words.at(-1)
    if (word === '[?]') {
      if (last) last.doubt = true
      marked = true
      continue
    }
    // The comma that stood behind the mark belongs to the word before it.
    if (last && marked && !last.gap && !space.includes('\n') && /^[.,;:!?]+$/.test(word)) last.text += word
    else {
      const gap = word === '[...]'
      words.push({ space: words.length === 0 ? '' : space.includes('\n') ? space.replace(/[^\n]/g, '') : ' ', text: word, key: gap ? '' : keyOf(word), doubt: false, gap })
    }
    marked = false
  }
  return words
}

export function areasOf(text: string): Area[] {
  const areas: Area[] = []
  for (const part of text.split(/^(?=##)/m)) {
    const [, name = '', rest] = part.match(/^(?:##+[ \t]*(.*)\n?)?([\s\S]*)$/)!
    const words = wordsOf(rest)
    if (words.length > 0) areas.push({ name: name.trim(), words })
  }
  return areas
}

/** The pairs of places at which both lists have the same word, in the same order (the longest such list). */
function align(a: Word[], b: Word[]): [number, number][] {
  const [x, y] = [a, b].map((words) => words.flatMap((word, at) => (word.key ? [{ key: word.key, at }] : [])))
  const best = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1))
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i][j] = x[i].key === y[j].key ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < x.length && j < y.length; ) {
    if (x[i].key === y[j].key) pairs.push([x[i++].at, y[j++].at])
    else if (best[i + 1][j] >= best[i][j + 1]) i++
    else j++
  }
  return pairs
}

const size = (area: Area) => area.words.filter((word) => word.key).length

/** The areas of the other reading that say the same as this one: one reading may divide what the other keeps together. */
function partnersOf(area: Area, others: Area[]): Area[] {
  const found = others.map((other) => ({ other, pairs: align(area.words, other.words) })).filter(({ other, pairs }) => pairs.length > 0 && pairs.length >= 0.4 * Math.min(size(area), size(other)))
  return found.sort((a, b) => a.pairs[0][0] - b.pairs[0][0]).map(({ other }) => other)
}

/** The words of `base`, with a doubt at each one that the other reading does not have, and with what only the other one has. `edges`: also before its first and after its last word. */
function compared(base: Word[], other: Word[], edges: boolean): Word[] {
  const out: Word[] = []
  let [i, j] = [0, 0]
  const pairs: [number, number][] = [...align(base, other), [base.length, other.length]]
  pairs.forEach(([p, q], n) => {
    const mine = base.slice(i, p)
    const theirs = other.slice(j, q).filter((word) => word.key)
    const edge = n === 0 || n === pairs.length - 1
    if (theirs.length > 0 && !mine.some((word) => word.key) && (edges || !edge)) {
      // Only the other reading has something here: it fills a gap, or it was left out.
      const space = mine[0]?.space ?? (out.length === 0 ? '' : ' ')
      out.push(...theirs.map((word, at) => ({ ...word, doubt: true, space: at === 0 ? space : word.space })), ...mine.filter((word) => !word.gap))
    } else out.push(...mine.map((word) => ({ ...word, doubt: word.doubt || !!word.key })))
    if (p < base.length) out.push({ ...base[p], doubt: base[p].doubt || other[q].doubt })
    i = p + 1
    j = q + 1
  })
  return out
}

/** Only one of the readings has it at all: one doubt at the end of each line says enough. */
const lone = (words: Word[]): Word[] => words.map((word, at) => ({ ...word, doubt: word.doubt || (!!word.key && (at === words.length - 1 || words[at + 1].space.includes('\n'))) }))

const write = ({ name, words }: Area): string => `${name ? `## ${name}\n` : ''}${words.map((word) => `${word.space}${word.text}${word.doubt && !word.gap ? ' [?]' : ''}`).join('')}`

const join = (areas: Area[]): Word[] => areas.flatMap(({ words }) => words.map((word, at) => (at === 0 ? { ...word, space: '\n' } : word)))

export function combined(first: Reading, second: Reading): string {
  const [one, two] = [areasOf(first.text), areasOf(second.text)]
  const sideways = new Set(first.sideways.map(keyOf))
  const used = new Set<Area>()
  const out: Area[] = []
  const partners = new Map(one.map((area) => [area, partnersOf(area, two)]))
  const of = (other: Area) => one.filter((area) => partners.get(area)!.includes(other))
  for (const area of one) {
    const others = partners.get(area)!
    if (others.length === 0) out.push({ ...area, words: lone(area.words) })
    else if (first.turn !== 0 && sideways.has(keyOf(area.name))) {
      for (const other of others) {
        if (used.has(other)) continue
        used.add(other)
        out.push({ ...other, words: compared(other.words, join(of(other)), of(other).length === 1 && others.length === 1) })
      }
    } else {
      out.push({ ...area, words: compared(area.words, join(others), others.every((other) => of(other).length === 1)) })
      others.forEach((other) => used.add(other))
    }
  }
  for (const area of two) if (!used.has(area)) out.push({ ...area, words: lone(area.words) })
  return out.map(write).join('\n\n')
}
