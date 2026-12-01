// What the editor is busy with in the background (saving, reading, moving, a run of the model): the header shows it, with a
// spinner, a line of what is being done and, for a long run, how far it is. One place for all of it, so nothing has a spinner of its own.

export interface Activity {
  id: number
  label: string
  /** What is being worked on right now (the entry, the file). */
  detail?: string
  done?: number
  total?: number
  /** Present when the run can be stopped. */
  cancel?: () => void
}

export interface Handle {
  update(patch: { detail?: string; done?: number; total?: number }): void
  end(): void
}

export class Activities {
  list = $state<Activity[]>([])
  #next = 1

  /** Something starts; the handle tells how far it is and ends it. Ending twice does no harm. */
  start(label: string, options: { total?: number; cancel?: () => void } = {}): Handle {
    const id = this.#next++
    this.list.push({ id, label, total: options.total, done: options.total === undefined ? undefined : 0, cancel: options.cancel })
    return {
      update: (patch) => {
        const item = this.list.find((a) => a.id === id)
        if (item) Object.assign(item, patch)
      },
      end: () => {
        this.list = this.list.filter((a) => a.id !== id)
      },
    }
  }

  /** Runs `work` as an activity: it ends when the work does, whatever way. */
  async run<T>(label: string, work: (handle: Handle) => Promise<T>, options: { total?: number; cancel?: () => void } = {}): Promise<T> {
    const handle = this.start(label, options)
    try {
      return await work(handle)
    } finally {
      handle.end()
    }
  }
}
