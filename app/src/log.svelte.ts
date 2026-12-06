// The log for the person: what happened in the editor that is worth knowing (what Auto looked up and entered, what failed), with a
// level: info (what was done), warn (something is not as it should be, the work goes on) and critical (something that needs the person).
// It is kept for this page only, newest last, and shows in the narrow column at the right.

export type Level = 'info' | 'warn' | 'critical'

export interface LogEntry {
  id: number
  at: number
  level: Level
  /** What it is about: "Auto", "Speichern". */
  source: string
  text: string
}

const MAX = 500

export class Log {
  entries = $state<LogEntry[]>([])
  #next = 1

  #key: string | undefined
  #store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined

  /** Keeps the log in the browser as well: what was written before the page was loaded again is there again. */
  persist(key: string, store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
    this.#key = key
    this.#store = store
    try {
      const saved = JSON.parse(store?.getItem(key) ?? '[]') as LogEntry[]
      const old = Array.isArray(saved) ? saved.filter((e) => e && typeof e.text === 'string' && typeof e.source === 'string' && typeof e.at === 'number' && ['info', 'warn', 'critical'].includes(e.level)) : []
      // The ids are numbered anew: the saved ones and those of this page may be the same numbers, and the list is keyed by them.
      this.entries = [...old, ...this.entries].slice(-MAX).map((e, i) => ({ ...e, id: i + 1 }))
      this.#next = this.entries.length + 1
    } catch {
      // A copy that cannot be read is as good as none.
    }
  }

  #keep(): void {
    if (!this.#key) return
    try {
      this.#store?.setItem(this.#key, JSON.stringify(this.entries))
    } catch {
      // Full or not allowed: the log stays in this page only.
    }
  }

  add(level: Level, source: string, text: string): void {
    const entry: LogEntry = { id: this.#next++, at: Date.now(), level, source, text }
    this.entries = [...this.entries, entry].slice(-MAX)
    this.#keep()
  }

  info(source: string, text: string): void {
    this.add('info', source, text)
  }

  warn(source: string, text: string): void {
    this.add('warn', source, text)
  }

  critical(source: string, text: string): void {
    this.add('critical', source, text)
  }

  clear(): void {
    this.entries = []
    this.#keep()
  }
}
