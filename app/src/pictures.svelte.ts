// One lightbox for the whole app: whatever shows a picture can open it bigger for a moment, without changing anything else (no selection, no open entry).
import { bucketPreview, type Viewable } from './viewer.js'
import type { Entry } from './logic.js'

export type Tile = Viewable & { sha256: string }

export const pictures = $state<{ open?: { files: Tile[]; start: number; base?: string } }>({})

/** Opens the lightbox on the picture `start` of `files`. */
export function look(files: Tile[], start: number, base?: string): void {
  if (files.length > 0) pictures.open = { files, start: Math.max(0, Math.min(start, files.length - 1)), base }
}

export function unlook(): void {
  pictures.open = undefined
}

/** The pictures among the files of an entry that are in the bucket (the small one is what is shown at once). */
export function tilesOf(entry: Entry | undefined, base: string | undefined): Tile[] {
  const files = Array.isArray(entry?.data?.files) ? (entry!.data!.files as Record<string, unknown>[]) : []
  if (!base) return []
  return files.flatMap((file): Tile[] => {
    const preview = bucketPreview(file, base)
    return preview && typeof file.sha256 === 'string' ? [{ sha256: file.sha256, name: String(file.original_name ?? file.path ?? ''), entry: file, preview }] : []
  })
}
