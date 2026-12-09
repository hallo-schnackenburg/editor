// The texts of a content: one Markdown text per role. A client asks for a role; if it is missing, the first fallback
// that exists and is not longer than the role allows is used (a text that is too long is skipped, never cut).

import { MODEL, TEXT_ROLES, type TextRole } from './model.generated.js'
import type { Issue } from './types.js'

export type Texts = Partial<Record<TextRole, string>>

const length = (s: string) => s.trim().length

/** The role whose text serves `role`: the role itself if written, else the first fallback that exists and fits. */
export function servingRole(texts: Texts, role: TextRole): TextRole | undefined {
  if (texts[role] !== undefined) return role
  const max = (MODEL.textRoles[role] as { max?: number }).max ?? Infinity
  return (MODEL.textRoles[role].fallback as readonly TextRole[]).find((fb) => texts[fb] !== undefined && length(texts[fb]!) <= max)
}

/** The text for a role, with the role it came from, or nothing if neither it nor a fallback can serve. */
export function resolveText(texts: Texts, role: TextRole): { role: TextRole; text: string } | undefined {
  const from = servingRole(texts, role)
  return from ? { role: from, text: texts[from]! } : undefined
}

/** The text roles a content of this kind has: news and pages one, an article three. Without a kind (or one that lists none) all of them. */
export function rolesOf(kind: unknown): readonly TextRole[] {
  const listed = (MODEL.types.content as unknown as { kindRoles?: Record<string, readonly TextRole[]> }).kindRoles?.[String(kind)]
  return listed ?? TEXT_ROLES
}

/** Roles written too long for their limit, and roles the kind of the content does not have. */
export function checkText(texts: unknown, kind?: unknown): Issue[] {
  if (typeof texts !== 'object' || texts === null) return []
  const issues: Issue[] = []
  const allowed = rolesOf(kind)
  for (const role of TEXT_ROLES) {
    if (!allowed.includes(role) && (texts as Record<string, unknown>)[role] !== undefined) issues.push({ path: `/text/${role}`, message: 'this kind of content has no such text' })
    const text = (texts as Record<string, unknown>)[role]
    const max = (MODEL.textRoles[role] as { max?: number }).max
    if (typeof text === 'string' && max !== undefined && length(text) > max) issues.push({ path: `/text/${role}`, message: `${length(text)} characters; at most ${max}` })
  }
  return issues
}

/** The roles that nothing can serve: neither written nor reachable through a fallback. For the editor to point out. */
export function unserved(texts: Texts, kind?: unknown): TextRole[] {
  return rolesOf(kind).filter((role) => !servingRole(texts, role))
}
