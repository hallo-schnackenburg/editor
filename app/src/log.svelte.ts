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

  add(level: Level, source: string, text: string): void {
    const entry: LogEntry = { id: this.#next++, at: Date.now(), level, source, text }
    this.entries = [...this.entries, entry].slice(-MAX)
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
  }
}
