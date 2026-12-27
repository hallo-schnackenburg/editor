// Has the writing on a file read ("Abschreiben"): two readings by the model, the second with the picture turned when something is written
// sideways, put together (transcript.ts) and entered at the file. The person can go on working meanwhile, or leave the entry.
import { transcriptOf, type Transcript } from '@editor/core'
import type { Agent } from './agent.js'
import { asJpeg, bitmapOf } from './labeling.js'
import { setValue, withTranscript } from './logic.js'
import type { FileEntry } from './prepare.js'
import { combined } from './transcript.js'
import { sourceOf } from './viewer.js'
import type { Workspace } from './workspace.svelte.js'

/** The size at which the model reads best: it makes bigger pictures smaller itself. */
const SCAN = [[2400, 0.85], [2400, 0.7], [1900, 0.7]] as const
const ROOM = 2_900_000
const STEPS = ['Bild laden', 'Erstes Lesen', 'Zweites Lesen']

type Read = (file: FileEntry, turn: number) => Promise<string | undefined>

export class Transcriber {
  /** The files that are being read, by their hash. */
  running = $state<string[]>([])
  /** What went wrong with a file, or that there is nothing to read on it. */
  said = $state<Record<string, string>>({})

  constructor(
    private readonly ws: Workspace,
    private readonly agent: Agent | undefined,
    private readonly scans?: Read,
  ) {}

  get available(): boolean {
    return !!this.agent?.transcribe
  }

  /** The entries whose pages are being read one after the other: how far that is. */
  reading = $state<Record<string, { done: number; total: number; stop: boolean }>>({})

  /** Reads several pages, one after the other. It ends when a page cannot be read, or when somebody stops it (then the page being read is still finished). */
  async readAll(path: string, files: FileEntry[]): Promise<void> {
    if (this.reading[path] || files.length === 0) return
    this.reading[path] = { done: 0, total: files.length, stop: false }
    for (const file of files) {
      if (!(await this.read(path, file)) || this.reading[path].stop) break
      this.reading[path].done++
    }
    delete this.reading[path]
  }

  stop(path: string): void {
    if (this.reading[path]) this.reading[path].stop = true
  }

  /** Says whether the page is done with (also when there is nothing to read on it). */
  async read(path: string, file: FileEntry): Promise<boolean> {
    const agent = this.agent
    const sha = String(file.sha256)
    if (!agent?.transcribe || this.running.includes(sha)) return false
    this.running.push(sha)
    delete this.said[sha]
    const controller = new AbortController()
    try {
      const transcript = await this.ws.busy.run('Schreibt ab', async (handle) => {
        const scan = this.scans ?? this.#scans()
        const upright = await scan(file, 0)
        if (!upright) throw new Error('Das Bild konnte nicht geladen werden.')
        handle.step(1)
        const first = await agent.transcribe!(upright, controller.signal)
        handle.step(2)
        const second = await agent.transcribe!((first.turn !== 0 && (await scan(file, first.turn))) || upright, controller.signal)
        const text = combined(first, second)
        return text ? { text, model: first.model } : undefined
      }, { steps: STEPS, cancel: () => controller.abort(), quiet: () => controller.signal.aborted, retry: () => void this.read(path, file) })
      if (transcript) await this.#enter(path, sha, transcript)
      else this.said[sha] = 'Keine Schrift gefunden.'
      return true
    } catch (error) {
      if (!controller.signal.aborted) this.said[sha] = error instanceof Error ? error.message : String(error)
      return false
    } finally {
      this.running = this.running.filter((s) => s !== sha)
    }
  }

  /** The picture is loaded once for both readings: the original if a browser shows it, else the picture for the detail view. */
  #scans(): Read {
    let bitmap: Promise<ImageBitmap | undefined> | undefined
    return async (file, turn) => {
      bitmap ??= (async () => {
        const { original, large } = sourceOf({ name: '', entry: file }, this.ws.user?.files)
        const urls = [...new Set([file.mime === 'application/pdf' ? undefined : original, large])].filter((url): url is string => typeof url === 'string')
        for (const url of urls) {
          const found = await bitmapOf(url, this.agent?.picture?.bind(this.agent)).catch(() => undefined)
          if (found) return found
        }
        return undefined
      })()
      const loaded = await bitmap
      return loaded && (await asJpeg(loaded, SCAN, ROOM, turn))
    }
  }

  async #enter(path: string, sha: string, transcript: Transcript): Promise<void> {
    await this.ws.ensure([path])
    const entry = this.ws.entries.find((e) => e.path === path)
    const files = (Array.isArray(entry?.data?.files) ? entry.data.files : []) as FileEntry[]
    const file = files.find((f) => f.sha256 === sha)
    if (!entry || !file || !this.ws.editable) throw new Error('Die Abschrift konnte nicht eingetragen werden.')
    // What a person wrote meanwhile stays.
    if (transcriptOf(file)) return
    this.ws.setTextOf(path, setValue(entry, 'files', 'files', withTranscript(files, sha, transcript)))
    // In an open form it waits for "Speichern" like everything else there.
    if (this.ws.formPath !== path) await this.ws.sync({ wait: false })
  }
}
