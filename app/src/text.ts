/** The event a form listens to: Return was pressed in a field that takes no new line, which finishes the form ("Fertig"). */
export const ENTER_DONE = 'enter-done'

/** Enter in a text that wraps (a title, a name, a note) makes no new line: it is one paragraph that only looks as long as it is. With Return the form is finished. */
export const noNewline = (event: KeyboardEvent): void => {
  if (event.key !== 'Enter' || event.isComposing) return
  event.preventDefault()
  if (!event.shiftKey && !event.altKey) event.target?.dispatchEvent(new CustomEvent(ENTER_DONE, { bubbles: true }))
}
