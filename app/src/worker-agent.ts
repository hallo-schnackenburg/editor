// The real assistant: sends the message to the Worker, which asks the model and returns tool calls. The Worker holds the
// Anthropic key; the browser never sees it.

import { SignedOut } from './api.js'
import type { Reading } from './transcript.js'
import { spend } from './spend.svelte.js'
import type { Agent, AgentRequest, AssistAnswer, AssistRequest, LabelAnswer, LabelRequest, ToolCall } from './agent.js'

export class WorkerAgent implements Agent {
  constructor(private base = '/api') {}

  async respond(request: AgentRequest): Promise<ToolCall[]> {
    let response: Response
    try {
      response = await fetch(`${this.base}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...request, model: spend.model }) })
    } catch {
      throw new Error('Der Server ist nicht erreichbar.')
    }
    const data = (await response.json().catch(() => ({}))) as { calls?: ToolCall[]; error?: string; cost?: { usd?: number } }
    if (response.status === 401) throw new SignedOut()
    spend.add(data.cost?.usd)
    if (!response.ok || !Array.isArray(data.calls)) throw new Error(data.error ?? `Der Server antwortete mit ${response.status}.`)
    return data.calls
  }

  /** A picture of the bucket by way of the Worker (the bucket itself allows no reading from here). */
  async picture(url: string): Promise<Blob | undefined> {
    const response = await fetch(`${this.base}/label/image?url=${encodeURIComponent(url)}`)
    return response.ok ? response.blob() : undefined
  }

  async label(request: LabelRequest, signal?: AbortSignal): Promise<LabelAnswer> {
    const send = () => fetch(`${this.base}/label`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...request, model: spend.labelModel }), signal })
    let response = await send()
    // The server spaces the calls of one person; a call that comes too soon just waits a little.
    for (let tries = 0; response.status === 429 && tries < 4; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 700))
      response = await send()
    }
    if (response.status === 401) throw new SignedOut()
    const data = (await response.json().catch(() => ({}))) as LabelAnswer & { error?: string; cost?: { usd?: number } }
    spend.add(data.cost?.usd)
    if (!response.ok) throw new Error(data.error ?? `Der Server antwortete mit ${response.status}.`)
    return { teaser: data.teaser, summary: data.summary, description: data.description, date: data.date, type: data.type, faces: data.faces, writing: data.writing, title: data.title, caption: data.caption, alt: data.alt, tags: data.tags, about: data.about }
  }

  async transcribe(image: string, signal?: AbortSignal): Promise<Reading & { model: string }> {
    // The picture alone is the body: the Worker passes it on without taking it apart.
    const response = await fetch(`${this.base}/transcribe`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: image, signal })
    if (response.status === 401) throw new SignedOut()
    const data = (await response.json().catch(() => ({}))) as Partial<Reading> & { model?: string; error?: string; cost?: { usd?: number } }
    spend.add(data.cost?.usd)
    if (!response.ok || typeof data.text !== 'string') throw new Error(data.error ?? `Der Server antwortete mit ${response.status}.`)
    return { text: data.text, turn: data.turn ?? 0, sideways: data.sideways ?? [], model: data.model ?? '' }
  }

  async unify(request: { batch: { id: string; title: string }[]; earlier: string[] }, signal?: AbortSignal): Promise<{ id: string; title: string }[]> {
    const send = () => fetch(`${this.base}/label/unify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...request, model: 'haiku' }), signal })
    let response = await send()
    for (let tries = 0; response.status === 429 && tries < 4; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 700))
      response = await send()
    }
    if (response.status === 401) throw new SignedOut()
    const data = (await response.json().catch(() => ({}))) as { titles?: { id: string; title: string }[]; error?: string; cost?: { usd?: number } }
    spend.add(data.cost?.usd)
    if (!response.ok) throw new Error(data.error ?? `Der Server antwortete mit ${response.status}.`)
    return Array.isArray(data.titles) ? data.titles : []
  }

  async rewrite(request: { field: 'title' | 'caption' | 'alt' | 'description'; instruction: string; items: { id: string; text: string }[] }, signal?: AbortSignal): Promise<{ id: string; text: string }[]> {
    const send = () => fetch(`${this.base}/label/rewrite`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...request, model: 'haiku' }), signal })
    let response = await send()
    for (let tries = 0; response.status === 429 && tries < 4; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 700))
      response = await send()
    }
    if (response.status === 401) throw new SignedOut()
    const data = (await response.json().catch(() => ({}))) as { texts?: { id: string; text: string }[]; error?: string; cost?: { usd?: number } }
    spend.add(data.cost?.usd)
    if (!response.ok) throw new Error(data.error ?? `Der Server antwortete mit ${response.status}.`)
    return Array.isArray(data.texts) ? data.texts : []
  }

  async phrase(texts: string[], signal?: AbortSignal): Promise<string[]> {
    const response = await fetch(`${this.base}/phrase`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texts }), signal })
    if (response.status === 401) throw new SignedOut()
    const data = (await response.json().catch(() => ({}))) as { texts?: unknown; error?: string; cost?: { usd?: number } }
    spend.add(data.cost?.usd)
    if (!response.ok || !Array.isArray(data.texts) || data.texts.length !== texts.length || data.texts.some((t) => typeof t !== 'string')) throw new Error(data.error ?? `Der Server antwortete mit ${response.status}.`)
    return data.texts as string[]
  }

  async assistInfo(): Promise<{ version?: number; model?: string } | undefined> {
    try {
      const response = await fetch(`${this.base}/assist`)
      if (!response.ok) return undefined
      const data = (await response.json()) as { version?: unknown; model?: unknown }
      return { ...(typeof data.version === 'number' ? { version: data.version } : {}), ...(typeof data.model === 'string' ? { model: data.model } : {}) }
    } catch {
      return undefined
    }
  }

  async assist(request: AssistRequest, signal?: AbortSignal): Promise<AssistAnswer> {
    const response = await fetch(`${this.base}/assist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...request, model: spend.model }), signal })
    if (response.status === 401) throw new SignedOut()
    const data = (await response.json().catch(() => ({}))) as Partial<AssistAnswer> & { error?: string; cost?: { usd?: number } }
    spend.add(data.cost?.usd)
    if (!response.ok || typeof data.fields !== 'object' || data.fields === null) throw Object.assign(new Error(data.error ?? `Der Server antwortete mit ${response.status}.`), { status: response.status })
    return { type: data.type, fields: data.fields, source: data.source, above: data.above, notes: data.notes }
  }
}
