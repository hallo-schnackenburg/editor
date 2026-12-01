// The prompts the person sent to the chat, kept in the browser: cursor up and down go back and forth through them like in a shell, and a search
// (ctrl-r) finds an older one by a part of its words.

const KEY = 'contents-editor:prompts'

type Store = Pick<Storage, 'getItem' | 'setItem'>

export class PromptHistory {
  #items: string[] = []
  /** Where the browsing with up and down is (an index of the items), or none while the person writes something new. */
  #at: number | undefined
  /** What was typed before the browsing began: it comes back after the newest one. */
  #draft = ''

  constructor(
    private readonly store?: Store,
    private readonly max = 200,
  ) {
    try {
      const kept = JSON.parse(store?.getItem(KEY) ?? '[]') as unknown
      if (Array.isArray(kept)) this.#items = kept.filter((t): t is string => typeof t === 'string').slice(-max)
    } catch {
      this.#items = []
    }
  }

  get items(): readonly string[] {
    return this.#items
  }

  get browsing(): boolean {
    return this.#at !== undefined
  }

  /** A sent prompt: it becomes the newest (an equal older one is dropped). */
  add(text: string): void {
    const prompt = text.trim()
    this.reset()
    if (!prompt) return
    this.#items = [...this.#items.filter((t) => t !== prompt), prompt].slice(-this.max)
    try {
      this.store?.setItem(KEY, JSON.stringify(this.#items))
    } catch {
      // The browser may refuse: then the history lasts until the page is closed.
    }
  }

  /** Ends the browsing (a new prompt is written). */
  reset(): void {
    this.#at = undefined
    this.#draft = ''
  }

  /** The next older prompt, or undefined when there is none. `current` is what stands in the input (kept as the draft at the first step). */
  up(current: string): string | undefined {
    if (this.#items.length === 0) return undefined
    if (this.#at === undefined) {
      this.#draft = current
      this.#at = this.#items.length
    }
    if (this.#at === 0) return undefined
    this.#at--
    return this.#items[this.#at]
  }

  /** The next newer prompt; after the newest the draft comes back. Undefined when not browsing. */
  down(): string | undefined {
    if (this.#at === undefined) return undefined
    this.#at++
    if (this.#at >= this.#items.length) {
      const draft = this.#draft
      this.reset()
      return draft
    }
    return this.#items[this.#at]
  }

  /** The index of the newest prompt before `before` that has the words (in any case), or -1. */
  find(query: string, before = this.#items.length): number {
    const needle = query.trim().toLocaleLowerCase('de')
    if (!needle) return -1
    for (let i = Math.min(before, this.#items.length) - 1; i >= 0; i--) if (this.#items[i].toLocaleLowerCase('de').includes(needle)) return i
    return -1
  }
}
