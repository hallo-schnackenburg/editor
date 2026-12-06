// What the helper costs: the model the person chose, and what was spent with it (in this browser: this session and this month).

export type ModelChoice = 'haiku' | 'sonnet' | 'opus'
export const MODEL_CHOICES: { key: ModelChoice; label: string }[] = [
  { key: 'haiku', label: 'Haiku' },
  { key: 'sonnet', label: 'Sonnet' },
  { key: 'opus', label: 'Opus' },
]

const MODEL_KEY = 'ai.model'
const LABEL_KEY = 'ai.label.model'
const monthKey = (now: Date) => `ai.spent.${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`

export class Spend {
  model = $state<ModelChoice>('sonnet')
  /** The model that names the pictures (Hübschen): it has to recognize what it sees, so it is chosen apart from the chat's. */
  labelModel = $state<ModelChoice>('sonnet')
  /** US dollars since the page was opened, and in this month (UTC, as the bills are). */
  session = $state(0)
  month = $state(0)

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage, private now: () => Date = () => new Date()) {
    const kept = this.#read(MODEL_KEY)
    if (kept === 'haiku' || kept === 'sonnet' || kept === 'opus') this.model = kept
    const keptLabel = this.#read(LABEL_KEY)
    if (keptLabel === 'haiku' || keptLabel === 'sonnet' || keptLabel === 'opus') this.labelModel = keptLabel
    const spent = Number(this.#read(monthKey(this.now())))
    this.month = Number.isFinite(spent) && spent > 0 ? spent : 0
  }

  #read(key: string): string | null {
    try {
      return this.storage?.getItem(key) ?? null
    } catch {
      return null
    }
  }

  choose(model: ModelChoice): void {
    this.model = model
    try {
      this.storage?.setItem(MODEL_KEY, model)
    } catch {
      // storage may be blocked; the choice then holds for this page only
    }
  }

  chooseLabel(model: ModelChoice): void {
    this.labelModel = model
    try {
      this.storage?.setItem(LABEL_KEY, model)
    } catch {
      // see above
    }
  }

  /** Adds what a call cost (US dollars, as the Worker computed it from the usage the model reported). */
  add(usd: unknown): void {
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return
    // A new month starts again at zero.
    const stored = Number(this.#read(monthKey(this.now())))
    this.month = (Number.isFinite(stored) && stored > 0 ? stored : 0) + usd
    this.session += usd
    try {
      this.storage?.setItem(monthKey(this.now()), String(this.month))
    } catch {
      // see above
    }
  }
}

/** One amount, in dollars, as short as it reads well ("0,42 $", "< 0,01 $"). */
export const dollars = (usd: number): string => (usd > 0 && usd < 0.01 ? '< 0,01 $' : `${usd.toFixed(2).replace('.', ',')} $`)

export const spend = new Spend()
