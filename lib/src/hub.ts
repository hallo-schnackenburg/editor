// How a Worker reaches the hub (server/src/hub.ts): the one Durable Object of the editor's Worker that tells every open editor what changed. The editor's
// Worker has it itself; the api Worker is bound to it (`script_name` in api/wrangler.toml), to tell that it changed the data.

/** What a Worker needs of the namespace the hub is bound to. */
export interface HubNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

/** There is one hub; every request goes to the same object. */
export const hubOf = (namespace: HubNamespace) => namespace.get(namespace.idFromName('hub'))
