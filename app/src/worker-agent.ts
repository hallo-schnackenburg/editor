// The real assistant: sends the message to the Worker, which asks the model and returns tool calls. The Worker holds the
// Anthropic key; the browser never sees it.

import { SignedOut } from './api.js'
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
    return { teaser: data.teaser, summary: data.summary, description: data.description, date: data.date, subtype: data.subtype, title: data.title, caption: data.caption, alt: data.alt, tags: data.tags }
  }

  async assistVersion(): Promise<number | undefined> {
    try {
      const response = await fetch(`${this.base}/assist`)
      if (!response.ok) return undefined
      const data = (await response.json()) as { version?: unknown }
      return typeof data.version === 'number' ? data.version : undefined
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
