// What the editor is busy with in the background (saving, reading, accepting, a run of the model): the header shows it, with a
// spinner, a line of what is being done and, for a long run, its steps or how far it is. One place for all of it (style/STYLE.md, "Warten"):
// what waits at a thing shows that at the thing (a running bar, a busy button); the header is where every such work is listed.
// A work shows in the header only once it has taken 2 s (quick ones never flicker there), and then stays at least 400 ms. A work that
// failed stays, with what went wrong and "Nochmal", until it is closed.

/** How long a work runs before the header shows it. */
export const SHOW_AFTER = 2000
/** How long a work that was shown stays at least. */
export const STAY = 400

export interface Activity {
  id: number
  label: string
  /** When it started (ms, `Date.now`). */
  started: number
  /** What is being worked on right now (the entry, the file). */
  detail?: string
  done?: number
  total?: number
  /** The steps of the work, in order, and the one it is at. */
  steps?: string[]
  step?: number
  /** It failed: what went wrong. */
  error?: string
  /** Present when the work can be done again (after it failed). */
  retry?: () => void
  /** Present when the run can be stopped. */
  cancel?: () => void
}

export interface Options {
  total?: number
  steps?: string[]
  cancel?: () => void
  /** Does the work again: offered as "Nochmal" when it failed. */
  retry?: () => void
}

export interface Handle {
  update(patch: { detail?: string; done?: number; total?: number }): void
  /** The work is at this step now (its name or its place in `steps`). */
  step(step: string | number): void
  /** The work failed: it stays in the list with the message, and with "Nochmal" if it can be done again. */
  fail(message: string, retry?: () => void): void
  end(): void
}

export class Activities {
  list = $state<Activity[]>([])
  #next = 1
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  /** Something starts; the handle tells how far it is and ends it. Ending twice does no harm. */
  start(label: string, options: Options = {}): Handle {
    const id = this.#next++
    const started = this.#now()
    this.list.push({ id, label, started, total: options.total, done: options.total === undefined ? undefined : 0, steps: options.steps, step: options.steps ? 0 : undefined, cancel: options.cancel })
    const item = () => this.list.find((a) => a.id === id)
    let ended = false
    return {
      update: (patch) => {
        const found = item()
        if (found) Object.assign(found, patch)
      },
      step: (step) => {
        const found = item()
        if (!found) return
        const index = typeof step === 'number' ? step : (found.steps?.indexOf(step) ?? -1)
        if (index >= 0) found.step = index
        else found.detail = String(step)
      },
      fail: (message, retry) => {
        ended = true
        const found = item()
        if (!found) return
        found.error = message
        found.retry = retry
        found.cancel = undefined
      },
      end: () => {
        if (ended) return
        ended = true
        // Shown not long ago: it stays a moment, so that it can be read and does not flicker.
        const shown = started + SHOW_AFTER
        const now = this.#now()
        if (now >= shown && now - shown < STAY) setTimeout(() => this.#drop(id), STAY - (now - shown))
        else this.#drop(id)
      },
    }
  }

  #drop(id: number) {
    this.list = this.list.filter((a) => a.id !== id)
  }

  /** Closes a failed work (or does it again). */
  dismiss(id: number): void {
    this.#drop(id)
  }

  again(id: number): void {
    const found = this.list.find((a) => a.id === id)
    this.#drop(id)
    found?.retry?.()
  }

  /** What the header shows at `now`: what failed, and what has run long enough. */
  visible(now: number = this.#now()): Activity[] {
    return this.list.filter((a) => a.error !== undefined || now - a.started >= SHOW_AFTER)
  }

  /**
   * Runs `work` as an activity: it ends when the work does. When the work throws, it stays listed as failed (with "Nochmal" if
   * `retry` is given) and the error goes on to the caller; `quiet` errors (signing out, say) end it without a trace.
   */
  async run<T>(label: string, work: (handle: Handle) => Promise<T>, options: Options & { quiet?: (error: unknown) => boolean } = {}): Promise<T> {
    const handle = this.start(label, options)
    try {
      const result = await work(handle)
      handle.end()
      return result
    } catch (error) {
      if (options.quiet?.(error)) handle.end()
      else handle.fail(error instanceof Error ? error.message : String(error), options.retry)
      throw error
    }
  }
}
