import { MODEL } from './model.generated.js'

/** A short name of the model as it is built (FNV-1a of its JSON): the app and the Worker compare it to see that both come from the same contents.yaml. */
function idOf(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

export const MODEL_ID = idOf(JSON.stringify(MODEL))
