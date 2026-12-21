// An account: somebody who signs in. Its name and its handle (the address of its page, `/~/<handle>/`) belong to the sign-in service (`id`), and the
// Worker of the photos writes them into the file. The editor makes no account and changes neither; it only says which person the account belongs to.

import { setField } from './yaml/patch.js'
import { readObject } from './yaml/read.js'

const OWN = ['name', 'handle'] as const

/** The text of an account as it is to be saved: name and handle stay as the stored version has them, whatever is sent (also nothing). Anything else is returned as it is. */
export function settleAccount(text: string, options: { before?: string }): string {
  const data = readObject(text)
  const stored = options.before ? readObject(options.before) : undefined
  if (data?.type !== 'account' || !stored) return text
  let settled = text
  for (const field of OWN) {
    if (typeof stored[field] !== 'string' || data[field] === stored[field]) continue
    const result = setField(settled, field, stored[field], data[field])
    if (result.ok) settled = result.text
  }
  return settled
}
