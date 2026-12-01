import type { EntryType } from '@editor/core'

/** What a reference field needs to make an entry that is not there yet: given by the form of the entry through the context. */
export interface RefCreate {
  allowed: () => boolean
  make: (type: EntryType, label: string) => string
}

export const REF_CREATE = Symbol('ref-create')
