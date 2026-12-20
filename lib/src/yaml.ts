// A small YAML writer: strings are written as JSON strings (which YAML reads), nothing else is needed here.

export type Value = string | number | boolean | undefined | Value[] | { [key: string]: Value }
const scalar = (v: string | number | boolean) => (typeof v === 'string' ? JSON.stringify(v) : String(v))
const isMap = (v: Value): v is { [key: string]: Value } => typeof v === 'object' && v !== null && !Array.isArray(v)

function mapLines(data: { [key: string]: Value }, indent: number): string[] {
  const pad = ' '.repeat(indent)
  const out: string[] = []
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      if (value.length === 0) continue
      out.push(`${pad}${key}:`)
      for (const item of value) {
        if (isMap(item)) {
          const inner = mapLines(item, indent + 4)
          out.push(`${pad}  - ${inner[0].trimStart()}`, ...inner.slice(1))
        } else if (item !== undefined) out.push(`${pad}  - ${scalar(item as string | number | boolean)}`)
      }
    } else if (isMap(value)) {
      out.push(`${pad}${key}:`, ...mapLines(value, indent + 2))
    } else out.push(`${pad}${key}: ${scalar(value)}`)
  }
  return out
}

export const toYaml = (data: { [key: string]: Value }): string => `${mapLines(data, 0).join('\n')}\n`

