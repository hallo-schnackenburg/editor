// The questions the archive browser asks of the database: pure functions from the filter to SQL, so that tests can run them against a real file.

export interface Filter {
  q: string
  /** A folder: its objects and those in the folders below. */
  collection: string
  from: string
  to: string
  place: string
  person: string
  page: number
}

export const PAGE_SIZE = 48

export const EMPTY: Filter = { q: '', collection: '', from: '', to: '', place: '', person: '', page: 0 }

export type Param = string | number
export type Run = (sql: string, params?: Record<string, Param>) => Record<string, any>[]

/** The words of a search as an FTS5 expression: every word a prefix, all of them required. */
export function matchOf(q: string): string {
  return q
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => `"${word}"*`)
    .join(' ')
}

const year = (text: string): number | undefined => (/^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : undefined)

export function resultsQuery(filter: Filter): { sql: string; params: Record<string, Param> } {
  const where = ["e.type = 'object'"]
  const params: Record<string, Param> = {}
  const match = matchOf(filter.q)
  if (match) {
    where.push('e.id IN (SELECT id FROM search WHERE search MATCH :match)')
    params.match = match
  }
  if (filter.collection) {
    where.push(`e.id IN (WITH RECURSIVE tree(id) AS (SELECT id FROM entries WHERE parent = :collection UNION ALL SELECT c.id FROM entries c JOIN tree t ON c.parent = t.id) SELECT id FROM tree)`)
    params.collection = filter.collection
  }
  const from = year(filter.from)
  const to = year(filter.to)
  if (from !== undefined) (where.push('e.year_to >= :from'), (params.from = from))
  if (to !== undefined) (where.push('e.year_from <= :to'), (params.to = to))
  for (const [key, value] of [['place', filter.place], ['person', filter.person]] as const) {
    if (!value) continue
    where.push(`e.id IN (SELECT from_id FROM refs WHERE to_id = :${key})`)
    params[key] = value
  }
  params.limit = PAGE_SIZE + 1
  params.offset = filter.page * PAGE_SIZE
  const sql = `SELECT e.id, e.title, e.kind, e.date,
      (SELECT COALESCE(preview, CASE WHEN e.kind = 'image' THEN path END) FROM files WHERE entry = e.id AND (preview IS NOT NULL OR e.kind = 'image') ORDER BY num, rowid LIMIT 1) AS preview
    FROM entries e WHERE ${where.join(' AND ')}
    ORDER BY e.year_from IS NULL, e.year_from, e.title LIMIT :limit OFFSET :offset`
  return { sql, params }
}

export interface Hit {
  id: string
  title: string
  kind: string | null
  date: string | null
  preview: string | null
}

/** One page of the results, and whether there is a next one. */
export function search(run: Run, filter: Filter): { hits: Hit[]; more: boolean } {
  const { sql, params } = resultsQuery(filter)
  const rows = run(sql, params) as Hit[]
  return { hits: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE }
}

export interface Facets {
  collections: { id: string; title: string }[]
  places: { id: string; title: string }[]
  persons: { id: string; title: string }[]
}

export function facets(run: Run): Facets {
  const referenced = (type: string) =>
    run(`SELECT e.id, e.title FROM entries e WHERE e.type = :type AND e.id IN (SELECT r.to_id FROM refs r JOIN entries o ON o.id = r.from_id WHERE o.type = 'object') ORDER BY e.title COLLATE NOCASE`, { type }) as { id: string; title: string }[]
  return {
    collections: run(`SELECT id, title FROM entries WHERE type = 'folder' AND parent IS NULL ORDER BY title COLLATE NOCASE`) as { id: string; title: string }[],
    places: referenced('place'),
    persons: referenced('person'),
  }
}

export interface Detail {
  id: string
  title: string
  kind: string | null
  date: string | null
  data: Record<string, unknown>
  texts: { role: string; markdown: string }[]
  files: { role: string; num: number | null; path: string; preview: string | null }[]
  /** From the top folder down to the entry's parent. */
  trail: { id: string; title: string }[]
  /** What the entry is about, per field. */
  refs: { field: string; id: string; title: string; type: string }[]
  /** What refers to it (the objects about a person, place, event). */
  incoming: { id: string; title: string; preview: string | null }[]
}

export function detail(run: Run, id: string): Detail | undefined {
  const row = run('SELECT id, title, kind, date, data FROM entries WHERE id = :id', { id })[0]
  if (!row) return undefined
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    date: row.date,
    data: JSON.parse(row.data),
    texts: run('SELECT role, markdown FROM texts WHERE entry = :id ORDER BY rowid', { id }) as Detail['texts'],
    files: run('SELECT role, num, path, preview FROM files WHERE entry = :id ORDER BY num, rowid', { id }) as Detail['files'],
    trail: run(
      `WITH RECURSIVE up(id, title, parent, depth) AS (
         SELECT p.id, p.title, p.parent, 1 FROM entries p WHERE p.id = (SELECT parent FROM entries WHERE id = :id)
         UNION ALL SELECT p.id, p.title, p.parent, u.depth + 1 FROM entries p JOIN up u ON p.id = u.parent)
       SELECT id, title FROM up ORDER BY depth DESC`,
      { id },
    ) as Detail['trail'],
    refs: run(`SELECT r.field, e.id, e.title, e.type FROM refs r JOIN entries e ON e.id = r.to_id WHERE r.from_id = :id AND r.field <> 'parent' ORDER BY r.rowid`, { id }) as Detail['refs'],
    incoming: run(
      `SELECT e.id, e.title, (SELECT COALESCE(preview, CASE WHEN e.kind = 'image' THEN path END) FROM files WHERE entry = e.id AND (preview IS NOT NULL OR e.kind = 'image') ORDER BY num, rowid LIMIT 1) AS preview
       FROM entries e WHERE e.id IN (SELECT from_id FROM refs WHERE to_id = :id) ORDER BY e.year_from IS NULL, e.year_from, e.title LIMIT 200`,
      { id },
    ) as Detail['incoming'],
  }
}
