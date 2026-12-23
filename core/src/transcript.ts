// What is written on a scan (`transcript` at a file, see contents.yaml): exactly what stands there, with a line `## Nachricht` before each
// area, `↵` where a line of running text ends (`Pa↵cket`: within a word), `[?]` after a word that is not certain (`[?Haus]`: another reading has "Haus") and `[...]` for what cannot be read.

export interface Transcript {
  text: string
  /** The model that read it; none when a person wrote it. */
  model?: string
  /** A person compared it with the picture. */
  checked?: { at: string; by?: string }
}

/** The end of a line of the original in running text; a line break is only where one means something (a paragraph, an address). */
export const LINE_END = '↵'

/** The text without the ends of the lines: a word divided there is one word. */
export const flowing = (text: string): string => text.replace(/[ \t]*↵[ \t]*/g, (found) => (found === LINE_END ? '' : ' '))

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

export function transcriptOf(file: unknown): Transcript | undefined {
  const found = isObj(file) ? file.transcript : undefined
  return isObj(found) && typeof found.text === 'string' && found.text.trim() ? (found as unknown as Transcript) : undefined
}

/** Whether something is written on a file of an entry; also told by the entry as it is stored, without the text (transcript-files.ts). */
export const isWritten = (data: Record<string, unknown> | undefined): boolean => (Array.isArray(data?.files) ? data.files : []).some((file) => !!transcriptOf(file) || (isObj(file) && isObj(file.transcript) && typeof file.transcript.digest === 'string'))

/** The transcripts of the files of an entry, in the order of the pages. */
export const transcriptsIn = (data: Record<string, unknown> | undefined): Transcript[] => (Array.isArray(data?.files) ? data.files : []).flatMap((file) => transcriptOf(file) ?? [])

/** The files without what is written on them: that is not published. */
export const withoutTranscripts = (files: unknown): unknown =>
  Array.isArray(files) ? files.map((file) => (isObj(file) ? Object.fromEntries(Object.entries(file).filter(([key]) => key !== 'transcript')) : file)) : files

/** All that is written on the files as one line for the search: a word divided at the end of a line is one word, the marks and the names of the areas are gone. */
export const writtenIn = (data: Record<string, unknown> | undefined): string =>
  transcriptsIn(data)
    .map(({ text }) =>
      flowing(text.replace(/^##.*$/gm, ' ').replace(/\s*\[(?:\?[^\]\n]*|\.\.\.)\]/g, ' '))
        .replace(/(\p{L})[-=⸗]\s*\n\s*(?=\p{Ll})/gu, '$1')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join(' ')
