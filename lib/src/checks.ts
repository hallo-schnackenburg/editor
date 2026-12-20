import { checkPath, readObject, validateEntryYaml, type Issue } from '@editor/core'

/**
 * Checks what would be written. A submission may hold unfinished entries (a name missing, a reference to nothing): that is for the
 * person to see when handing in, and for the automatic check to hold back at the merge. What is refused here: text that is not
 * YAML (the form could not open it any more), and a file that is not where its id and type say (entities/, contents/ or objects/, by the last two characters of the id).
 */
export function checkBeforeSaving(path: string, text: string): Issue[] {
  const object = readObject(text)
  if (!object) return validateEntryYaml(text)
  return checkPath(path, object)
}
