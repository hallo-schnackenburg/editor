// The handle of a person: the name in the address of their page (`/~/<handle>/`). It is made only by the sign-in service (`id`), of the name of the
// person, and the Worker of the photos writes it into the person's file. The editor never makes one: it only keeps what is stored.

import { setField } from './yaml/patch.js'
import { readObject } from './yaml/read.js'

/** The text of a person as it is to be saved: the handle that the stored version has stays, whatever the form sends (also nothing). Anything else is returned as it is. */
export function settleHandle(text: string, options: { before?: string }): string {
  const data = readObject(text)
  if (!data || data.type !== 'person') return text
  const had = options.before ? readObject(options.before)?.handle : undefined
  if (typeof had !== 'string' || had === '') return text
  const current = typeof data.handle === 'string' && data.handle !== '' ? data.handle : undefined
  if (current === had) return text
  const result = setField(text, 'handle', had, current)
  return result.ok ? result.text : text
}
