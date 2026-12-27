// Cursor up and down in the lists (the tree, the changes, the proposals): the next or previous row is selected, as a click on it would.
// A button does not always get the focus by a click (Safari), so the list that was clicked last and its selected row count, not the focus.

export interface ListSpec {
  /** The rows that can be selected, in the order of the page; a click on one selects it. */
  selector: string
  /** The row that is selected now. */
  current: string
  /** Rows that are only focused when the cursor comes to them (a folder that a click would open or close). */
  passive?: string
  /** Selects a row in its own way when a click would do more than select it (open a folder); true when it did. */
  select?: (row: HTMLElement) => boolean
  /** Left on a row that is not open: goes to what the row lies in (closing it); true when it did. */
  back?: (row: HTMLElement) => boolean
  /** Right on a row that is open (or has just been opened): the cursor goes into what it opens. */
  enter?: (row: HTMLElement) => void
}

/**
 * Selects the next (or previous) row after the focused element in the list, or after its selected row when nothing in the list has the focus.
 * Right opens and left closes a row that is closed or open (it says so with aria-expanded); left on any other row goes to what it lies in.
 * Not in a field (a text, a select): there the keys belong to the field.
 */
/** While the cursor keys are used, what lies under a resting mouse pointer is not highlighted (`html.keys`); a movement of the mouse brings that back. */
function quiet(): void {
  if (typeof document === 'undefined') return
  document.documentElement.classList.add('keys')
  const off = (e: PointerEvent) => {
    if (!e.movementX && !e.movementY) return
    document.documentElement.classList.remove('keys')
    window.removeEventListener('pointermove', off)
  }
  window.addEventListener('pointermove', off)
}

export function stepList(event: KeyboardEvent, container: HTMLElement, spec: ListSpec): void {
  const key = event.key
  if ((key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'ArrowRight' && key !== 'ArrowLeft') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || event.isComposing) return
  const target = event.target
  if (!(target instanceof HTMLElement) || target.closest('input, textarea, [role="combobox"], [contenteditable="true"]')) return
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    if (!target.matches(spec.selector)) return
    const open = target.getAttribute('aria-expanded')
    if (open === (key === 'ArrowRight' ? 'false' : 'true')) {
      event.preventDefault()
      quiet()
      target.click()
      if (key === 'ArrowRight') spec.enter?.(target)
    } else if (key === 'ArrowRight' && open === 'true' && spec.enter) {
      event.preventDefault()
      quiet()
      spec.enter(target)
    } else if (key === 'ArrowLeft' && spec.back?.(target)) {
      event.preventDefault()
      quiet()
    }
    return
  }
  const rows = [...container.querySelectorAll<HTMLElement>(spec.selector)]
  const reference = container.contains(target) && target !== container ? target : (container.querySelector<HTMLElement>(spec.current) ?? undefined)
  const down = key === 'ArrowDown'
  const after = (row: HTMLElement) => !!reference && !!(reference.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) && !reference.contains(row)
  const before = (row: HTMLElement) => !!reference && row !== reference && !!(reference.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_PRECEDING) && !row.contains(reference)
  const next = down ? (reference ? rows.find(after) : rows[0]) : [...rows].reverse().find(before)
  if (!next) return
  event.preventDefault()
  quiet()
  next.focus({ preventScroll: true })
  // The list moves along when the row is (partly) out of sight, with the room the row's scroll-margin asks for.
  next.scrollIntoView?.({ block: 'nearest' })
  if (spec.passive && next.matches(spec.passive)) return
  if (!spec.select?.(next)) next.click()
}

const lists = new Map<HTMLElement, ListSpec>()
const handled = new WeakSet<Event>()
let last: HTMLElement | undefined

function onKey(event: KeyboardEvent): void {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  // Something modal is open (the lightbox): the keys belong to it.
  if (document.querySelector('[aria-modal="true"]')) return
  const holding = [...lists.keys()].filter((c) => c.contains(target))
  // The innermost list wins (a list inside a list: the changes inside the versions).
  const container = holding.find((c) => !holding.some((o) => o !== c && c.contains(o))) ?? (target === document.body && last?.isConnected ? last : undefined)
  if (container) stepList(event, container, lists.get(container)!)
}

/** A list that the cursor keys move through (an action): the one that was clicked last is the one that is meant when nothing has the focus. */
export function arrowList(node: HTMLElement, spec: ListSpec) {
  // Lists inside lists: the innermost one handles the event first, the outer ones leave it.
  const mark = (event: Event) => {
    if (handled.has(event)) return
    handled.add(event)
    last = node
  }
  lists.set(node, spec)
  node.addEventListener('pointerdown', mark)
  node.addEventListener('focusin', mark)
  if (lists.size === 1) window.addEventListener('keydown', onKey)
  return {
    update(next: ListSpec) {
      lists.set(node, next)
    },
    destroy() {
      node.removeEventListener('pointerdown', mark)
      node.removeEventListener('focusin', mark)
      lists.delete(node)
      if (last === node) last = undefined
      if (lists.size === 0) window.removeEventListener('keydown', onKey)
    },
  }
}
